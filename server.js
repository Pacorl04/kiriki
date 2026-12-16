'use strict';
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { Room } = require('./game');

const PORT = process.env.PORT || 3000;
// Contraseña para subir emoticonos. Se comprueba SOLO en el servidor.
// En Render conviene definirla como variable de entorno UPLOAD_PASSWORD.
const UPLOAD_PASSWORD = process.env.UPLOAD_PASSWORD || 'Pi3,1416';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const EMOTE_DIR = path.join(DATA_DIR, 'emotes');
const MAX_EMOTE_BYTES = 1.5 * 1024 * 1024;
const MAX_EMOTES = 300;
fs.mkdirSync(EMOTE_DIR, { recursive: true });

const app = express();
app.set('trust proxy', 1);
app.use((req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); next(); });
app.use(express.json({ limit: '3mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/emotes', express.static(EMOTE_DIR, { maxAge: '7d' }));
app.get('/join/:code', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/healthz', (req, res) => res.send('ok'));

// ---------- emoticonos ----------
const EXT = { png: 'png', jpeg: 'jpg', gif: 'gif', webp: 'webp' };
function listEmotes() {
  return fs.readdirSync(EMOTE_DIR)
    .filter((f) => /^[a-f0-9-]+\.(png|jpg|gif|webp)$/.test(f))
    .map((f) => ({ id: f, url: '/emotes/' + f, t: fs.statSync(path.join(EMOTE_DIR, f)).mtimeMs }))
    .sort((a, b) => a.t - b.t)
    .map(({ id, url }) => ({ id, url }));
}
function emoteExists(id) {
  return /^[a-f0-9-]+\.(png|jpg|gif|webp)$/.test(id) && fs.existsSync(path.join(EMOTE_DIR, id));
}
function passwordOk(given) {
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(UPLOAD_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}
// freno sencillo contra adivinar la contraseña: 8 fallos cada 10 min por IP
const fails = new Map();
function tooManyFails(ip) {
  const f = fails.get(ip);
  if (!f || Date.now() - f.t > 10 * 60000) return false;
  return f.n >= 8;
}
function addFail(ip) {
  const f = fails.get(ip);
  if (!f || Date.now() - f.t > 10 * 60000) fails.set(ip, { n: 1, t: Date.now() });
  else f.n++;
}
const MAGIC = {
  png: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  jpeg: (b) => b[0] === 0xff && b[1] === 0xd8,
  gif: (b) => b.slice(0, 3).toString() === 'GIF',
  webp: (b) => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP',
};

app.get('/api/emotes', (req, res) => res.json(listEmotes()));
app.post('/api/emotes/check', (req, res) => {
  if (tooManyFails(req.ip)) return res.status(429).json({ error: 'Demasiados intentos. Prueba en unos minutos.' });
  if (!passwordOk(req.body && req.body.password)) { addFail(req.ip); return res.status(403).json({ error: 'Contraseña incorrecta.' }); }
  res.json({ ok: true });
});
app.post('/api/emotes', (req, res) => {
  if (tooManyFails(req.ip)) return res.status(429).json({ error: 'Demasiados intentos. Prueba en unos minutos.' });
  const { password, dataUrl } = req.body || {};
  if (!passwordOk(password)) { addFail(req.ip); return res.status(403).json({ error: 'Contraseña incorrecta.' }); }
  const m = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return res.status(400).json({ error: 'Solo imágenes PNG, JPG, GIF o WEBP.' });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_EMOTE_BYTES) return res.status(400).json({ error: 'La imagen pesa demasiado (máx. 1,5 MB).' });
  if (!MAGIC[m[1]](buf)) return res.status(400).json({ error: 'El archivo no parece una imagen válida.' });
  if (listEmotes().length >= MAX_EMOTES) return res.status(400).json({ error: 'Se ha llegado al máximo de emoticonos.' });
  const id = crypto.randomUUID() + '.' + EXT[m[1]];
  fs.writeFileSync(path.join(EMOTE_DIR, id), buf);
  io.emit('emotes', listEmotes());
  res.json({ ok: true, id, url: '/emotes/' + id });
});
app.delete('/api/emotes/:id', (req, res) => {
  if (!passwordOk(req.body && req.body.password)) { addFail(req.ip); return res.status(403).json({ error: 'Contraseña incorrecta.' }); }
  if (!emoteExists(req.params.id)) return res.status(404).json({ error: 'No existe.' });
  fs.unlinkSync(path.join(EMOTE_DIR, req.params.id));
  io.emit('emotes', listEmotes());
  res.json({ ok: true });
});

// ---------- fotos de perfil (en memoria, se borran al cerrar la sala) ----------
const avatars = new Map(); // id -> { buf, code }
function saveAvatar(dataUrl, code) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 250 * 1024 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  const id = crypto.randomUUID();
  avatars.set(id, { buf, code });
  return '/avatar/' + id + '.jpg';
}
app.get('/avatar/:id.jpg', (req, res) => {
  const a = avatars.get(req.params.id);
  if (!a) return res.status(404).end();
  res.set('Content-Type', 'image/jpeg').set('Cache-Control', 'public, max-age=86400').send(a.buf);
});

// ---------- salas ----------
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 5e5 });
const rooms = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  let c;
  do { c = ''; for (let i = 0; i < 6; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]; } while (rooms.has(c));
  return c;
}
function createRoom() {
  const code = newCode();
  const room = new Room(code, {
    emit: (sid, ev, data) => io.to(sid).emit(ev, data),
    emitRoom: (ev, data) => io.to('room:' + code).emit(ev, data),
    emoteExists,
    onEmpty: () => {
      rooms.delete(code);
      for (const [id, a] of avatars) if (a.code === code) avatars.delete(id);
    },
  });
  rooms.set(code, room);
  return room;
}
const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9-]{8,64}$/.test(id);

io.on('connection', (socket) => {
  let room = null, pid = null;
  socket.emit('emotes', listEmotes());

  function enter(r, playerId, name, cb, avatarData) {
    const avatar = avatarData === undefined ? undefined : saveAvatar(avatarData, r.code);
    const res = r.addPlayer(playerId, name, socket.id, avatar);
    if (res.error) return cb && cb(res);
    if (room && room !== r) room.leave(pid);
    room = r; pid = playerId;
    socket.join('room:' + r.code);
    socket.emit('history', r.messages);
    r.broadcast();
    cb && cb({ ok: true, code: r.code });
  }

  socket.on('create', (d, cb) => {
    d = d || {};
    if (!validId(d.playerId)) return cb && cb({ error: 'Identificador no válido.' });
    if (!String(d.name || '').trim()) return cb && cb({ error: 'Escribe tu nombre.' });
    enter(createRoom(), d.playerId, d.name, cb, d.avatar);
  });

  socket.on('join', (d, cb) => {
    d = d || {};
    const r = rooms.get(String(d.code || '').toUpperCase().trim());
    if (!r) return cb && cb({ error: 'No existe ninguna sala con ese código.' });
    if (!validId(d.playerId)) return cb && cb({ error: 'Identificador no válido.' });
    if (!r.get(d.playerId) && !String(d.name || '').trim()) return cb && cb({ error: 'Escribe tu nombre.' });
    enter(r, d.playerId, d.name, cb, d.avatar);
  });

  socket.on('action', (a) => {
    if (!room) return;
    try { room.handle(pid, a); } catch (e) { console.error(e); }
    if (a && a.type === 'leave') { socket.leave('room:' + room.code); room = null; pid = null; }
  });

  socket.on('disconnect', () => { if (room) room.disconnect(pid, socket.id); });
});

server.listen(PORT, () => console.log('Kiriki escuchando en el puerto ' + PORT));
