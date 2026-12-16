'use strict';
// Lógica de la partida de Kiriki. Todo se decide en el servidor.
const crypto = require('crypto');

const TURN_MS = Number(process.env.TURN_MS) || 20000;   // 20 s para tirar/levantar y para anunciar
const REVEAL_MS = Number(process.env.REVEAL_MS) || 4000; // pausa para ver el resultado
const MAX_PLAYERS = 20;
const MAX_MESSAGES = 300;

const FACE = { 1: 'negra', 2: 'roja', 3: 'jota', 4: 'dama', 5: 'rey', 6: 'as' };
const PAIR = { 1: 'negras', 2: 'rojas', 3: 'jotas', 4: 'damas', 5: 'reyes', 6: 'ases' };

// Jugadas de menor a mayor: sumas 4..10, parejas (negras < rojas < ... < ases), Ladrillazo, Kiriki
const VALUES = [];
for (let s = 4; s <= 10; s++) VALUES.push({ rank: VALUES.length + 1, label: 'Suma ' + s });
for (let f = 1; f <= 6; f++) VALUES.push({ rank: VALUES.length + 1, label: 'Pareja de ' + PAIR[f] });
VALUES.push({ rank: 14, label: 'Ladrillazo' });
VALUES.push({ rank: 15, label: 'Kiriki' });
const KIRIKI = 15;
const MAX_ANNOUNCE = 14;

function evaluate(a, b) {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  if (lo === 1 && hi === 2) return KIRIKI;   // negra + roja
  if (lo === hi) return 7 + lo;              // parejas 8..13
  if (lo === 5 && hi === 6) return 14;       // rey + as = Ladrillazo
  return lo + hi - 3;                        // suma 4..10 -> 1..7
}
const label = (r) => (VALUES[r - 1] ? VALUES[r - 1].label : '?');
const faces = (d) => d.map((f) => FACE[f]).join(' + ');

// Probabilidad de sacar una jugada >= r (para los bots)
const PROB_GE = {};
for (let r = 1; r <= 15; r++) {
  let n = 0;
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) if (evaluate(a, b) >= r) n++;
  PROB_GE[r] = n / 36;
}

const die = () => crypto.randomInt(1, 7);
const round2 = (x) => Math.round(x * 100) / 100;
const euro = (x) => round2(x).toFixed(2).replace('.', ',') + ' €';

class Room {
  constructor(code, hooks) {
    this.code = code;
    this.hooks = hooks; // { emit(socketId, ev, data), emitRoom(ev, data), emoteExists(id), onEmpty() }
    this.players = [];
    this.hostId = null;
    this.settings = { lives: 3, mode: 'normal', interval: 0.1 };
    this.phase = 'lobby';
    this.messages = [];
    this.g = null;
    this.results = null;
    this.timer = null;
    this.botTimer = null;
    this.token = 0;
    this.botN = 0;
    this.msgN = 0;
  }

  get(id) { return this.players.find((p) => p.id === id); }
  alive() { return this.players.filter((p) => !p.out); }
  humansConnected() { return this.players.filter((p) => !p.isBot && p.connected && !p.left); }

  uniqueName(name, selfId) {
    let base = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Jugador';
    let n = base, i = 2;
    while (this.players.some((p) => p.id !== selfId && !p.left && p.name.toLowerCase() === n.toLowerCase())) n = base.slice(0, 13) + ' ' + i++;
    return n;
  }

  // ---------- mensajes ----------
  msg(kind, who, text, extra) {
    const m = Object.assign({ id: ++this.msgN, kind, who: who || null, text: text || '', ts: Date.now() }, extra || {});
    this.messages.push(m);
    if (this.messages.length > MAX_MESSAGES) this.messages.shift();
    this.hooks.emitRoom('msg', m);
  }
  err(pid, text) { const p = this.get(pid); if (p && p.socketId) this.hooks.emit(p.socketId, 'toast', text); }

  // ---------- jugadores ----------
  addPlayer(id, name, socketId, avatar) {
    const ex = this.get(id);
    if (ex && !ex.left) {
      if (ex.socketId && ex.socketId !== socketId) this.hooks.emit(ex.socketId, 'kicked', 'Has abierto la sala en otra pestaña.');
      ex.socketId = socketId; ex.connected = true;
      if (avatar !== undefined) ex.avatar = avatar;
      this.broadcast();
      return { ok: true };
    }
    if (this.phase !== 'lobby') return { error: 'La partida ya ha empezado. Espera a la siguiente.' };
    if (this.players.length >= MAX_PLAYERS) return { error: 'La sala está llena (máximo 20 jugadores).' };
    const p = { id, name: this.uniqueName(name, id), isBot: false, socketId, connected: true, lives: 0, out: false, left: false, avatar: avatar || null };
    this.players.push(p);
    if (!this.hostId) this.hostId = id;
    this.msg('sys', p.name, this.players.length === 1 ? 'ha creado la sala.' : 'se sienta a la mesa.', { icon: 'join' });
    this.broadcast();
    return { ok: true };
  }

  disconnect(pid, socketId) {
    const p = this.get(pid);
    if (!p || p.socketId !== socketId) return;
    p.connected = false; p.socketId = null;
    this.broadcast();
    setTimeout(() => {
      if (p.connected || p.left) return;
      if (this.phase === 'lobby') this.leave(pid, true);
      if (this.humansConnected().length === 0) this.destroy();
    }, this.phase === 'lobby' ? 60000 : 5 * 60000);
  }

  leave(pid, silent) {
    const p = this.get(pid);
    if (!p || p.left) return;
    if (this.phase === 'playing') {
      p.left = true; p.connected = false;
      this.msg('sys', p.name, 'abandona la partida.', { icon: 'leave' });
      this.transferHost(pid);
      if (!p.out) {
        p.out = true; p.lives = 0;
        this.eliminate(p);
        if (this.alive().length <= 1) return this.finish();
        if (this.g.step !== 'reveal' && (this.g.turnId === pid || this.g.announcerId === pid)) {
          this.startRound(this.nextAlive(pid).id);
        }
      }
    } else {
      this.players = this.players.filter((q) => q.id !== pid);
      this.msg('sys', p.name, silent ? 'se ha desconectado.' : 'se ha ido.', { icon: 'leave' });
    }
    this.transferHost(pid);
    if (!this.players.some((q) => !q.isBot && !q.left)) return this.destroy();
    this.broadcast();
  }

  transferHost(pid) {
    if (this.hostId !== pid) return;
    const h = this.players.find((q) => !q.isBot && !q.left && q.id !== pid);
    this.hostId = h ? h.id : null;
    if (h) this.msg('sys', h.name, 'pasa a ser quien organiza la sala.', { icon: 'host' });
  }

  destroy() {
    this.clearTimers();
    this.hooks.onEmpty();
  }

  // ---------- acciones ----------
  handle(pid, a) {
    if (!a || typeof a.type !== 'string') return;
    const p = this.get(pid);
    if (!p || p.left) return;
    const isHost = pid === this.hostId;
    switch (a.type) {
      case 'chat': {
        const t = String(a.text || '').trim().slice(0, 300);
        if (t) this.msg('chat', p.name, t, { avatar: p.avatar || null });
        return;
      }
      case 'sticker': {
        if (typeof a.emote === 'string' && this.hooks.emoteExists(a.emote)) this.msg('sticker', p.name, '', { emote: a.emote, avatar: p.avatar || null });
        return;
      }
      case 'leave': return this.leave(pid);
      case 'settings': {
        if (!isHost || this.phase !== 'lobby') return;
        const s = this.settings;
        if ([1, 3, 5].includes(a.lives)) s.lives = a.lives;
        if (a.mode === 'normal' || a.mode === 'bet') s.mode = a.mode;
        if (a.interval != null) {
          const v = round2(Number(a.interval));
          if (v >= 0.01 && v <= 100) s.interval = v;
        }
        return this.broadcast();
      }
      case 'addBot': {
        if (!isHost || this.phase !== 'lobby' || this.players.length >= MAX_PLAYERS) return;
        const bot = { id: 'bot-' + crypto.randomUUID(), name: 'Bot ' + ++this.botN, isBot: true, connected: true, lives: 0, out: false, left: false };
        this.players.push(bot);
        this.msg('sys', bot.name, 'se sienta a la mesa.', { icon: 'bot' });
        return this.broadcast();
      }
      case 'kick': {
        if (!isHost || this.phase !== 'lobby' || a.id === pid) return;
        const t = this.get(a.id);
        if (!t) return;
        this.players = this.players.filter((q) => q.id !== a.id);
        if (t.socketId) this.hooks.emit(t.socketId, 'kicked', 'El anfitrión te ha sacado de la sala.');
        this.msg('sys', t.name, 'sale de la sala.', { icon: 'leave' });
        return this.broadcast();
      }
      case 'start': return isHost && this.startGame(pid);
      case 'rematch': {
        if (!isHost || this.phase !== 'finished') return;
        this.players = this.players.filter((q) => !q.left);
        this.players.forEach((q) => { q.out = false; q.lives = 0; });
        this.phase = 'lobby'; this.g = null; this.results = null;
        this.msg('sys', p.name, 'prepara la revancha.', { icon: 'host' });
        return this.broadcast();
      }
      case 'roll': case 'lift': case 'announce':
        return this.play(pid, a.type, a);
    }
  }

  startGame() {
    if (this.phase !== 'lobby') return;
    if (this.players.length < 2) return this.err(this.hostId, 'Hacen falta al menos 2 jugadores.');
    this.players.forEach((p) => { p.lives = this.settings.lives; p.out = false; });
    this.phase = 'playing';
    this.g = {
      round: 0, eliminated: [], startCount: this.players.length,
      bet: this.settings.mode === 'bet', interval: this.settings.interval,
    };
    const first = this.players[crypto.randomInt(this.players.length)];
    const modo = this.g.bet ? ` Modo apuesta: ${this.g.interval.toFixed(2).replace('.', ',')} € por puesto.` : '';
    this.msg('sys', null, `¡Empieza la partida! ${this.players.length} jugadores, ${this.settings.lives} vida${this.settings.lives > 1 ? 's' : ''}.${modo}`, { icon: 'start' });
    this.startRound(first.id);
  }

  nextAlive(fromId) {
    const i = this.players.findIndex((p) => p.id === fromId);
    for (let k = 1; k <= this.players.length; k++) {
      const q = this.players[(i + k) % this.players.length];
      if (!q.out) return q;
    }
    return null;
  }

  startRound(startId) {
    const g = this.g;
    g.round++;
    g.turnId = startId;
    g.announcement = null; g.announcerId = null;
    g.prevAnnouncement = null; g.prevAnnouncerId = null;
    g.dice = null; g.reveal = null;
    this.msg('round', null, `Ronda ${g.round} · abre ${this.get(startId).name}`);
    this.setStep('roll');
  }

  clearTimers() {
    this.token++;
    clearTimeout(this.timer); clearTimeout(this.botTimer);
  }

  setStep(step, ms = TURN_MS) {
    this.clearTimers();
    const g = this.g, token = this.token;
    g.step = step;
    g.deadline = Date.now() + ms;
    this.timer = setTimeout(() => { if (token === this.token) this.onTimeout(); }, ms);
    this.broadcast();
    this.scheduleBot(token);
  }

  onTimeout() {
    const g = this.g;
    if (this.phase !== 'playing') return;
    if (g.step === 'reveal') return this.afterReveal();
    const p = this.get(g.turnId);
    this.loseLife(p.id, 'se le ha acabado el tiempo (20 s).', { kind: 'timeout' });
  }

  play(pid, type, a) {
    const g = this.g;
    if (this.phase !== 'playing' || g.step === 'reveal' || g.turnId !== pid) return;
    const p = this.get(pid);

    if (type === 'roll' && (g.step === 'roll' || g.step === 'decide')) {
      const d = [die(), die()];
      g.dice = d; g.rollerId = pid;
      if (evaluate(d[0], d[1]) === KIRIKI) {
        const victim = this.nextAlive(pid);
        this.msg('roll', p.name, `¡saca KIRIKI! (negra + roja). Pierde ${victim.name}.`, { hot: true });
        return this.loseLife(victim.id, `pierde por el Kiriki de ${p.name}.`, { kind: 'kiriki', dice: d, rollerId: pid });
      }
      return this.setStep('announce');
    }

    if (type === 'announce' && g.step === 'announce') {
      const rank = parseInt(a.rank, 10);
      if (!(rank >= 1 && rank <= MAX_ANNOUNCE)) return;
      g.prevAnnouncement = g.announcement; g.prevAnnouncerId = g.announcerId;
      g.announcement = rank; g.announcerId = pid;
      this.msg('roll', p.name, `dice: ${label(rank)}`, { rank });
      g.turnId = this.nextAlive(pid).id;
      return this.setStep('decide');
    }

    if (type === 'lift' && g.step === 'decide') {
      const ann = this.get(g.announcerId);
      const actual = evaluate(g.dice[0], g.dice[1]);
      let loser, reason;
      if (g.prevAnnouncement != null && g.announcement < g.prevAnnouncement) {
        loser = ann;
        reason = `pierde por decir menos que el anterior (${label(g.announcement)} después de ${label(g.prevAnnouncement)}).`;
      } else if (actual === g.announcement) {
        // Solo es verdad si la jugada coincide EXACTAMENTE con lo anunciado
        loser = p; reason = `pierde: ${ann.name} decía la verdad.`;
      } else {
        loser = ann; reason = `pierde: ¡no era ${label(g.announcement)}!`;
      }
      this.msg('roll', p.name, `levanta el vaso de ${ann.name}: había ${faces(g.dice)} (${label(actual)}).`, { hot: true });
      return this.loseLife(loser.id, reason, { kind: 'lift', dice: g.dice, rollerId: ann.id, liftedBy: pid, actual });
    }
  }

  loseLife(id, reason, reveal) {
    const g = this.g, p = this.get(id);
    p.lives = Math.max(0, p.lives - 1);
    this.msg('sys', p.name, reason + (p.lives > 0 ? ` Le quedan ${p.lives} ♥` : ''), { icon: 'lose' });
    if (p.lives <= 0) {
      p.out = true;
      this.eliminate(p);
      this.msg('sys', p.name, 'queda fuera de la partida.' + (g.bet ? ` Paga ${euro(p.pay)}.` : ''), { icon: 'out' });
    }
    g.reveal = Object.assign({ loserId: id, reason }, reveal);
    g.nextStart = p.out ? (this.nextAlive(p.id) || {}).id : p.id;
    this.setStep('reveal', REVEAL_MS);
  }

  eliminate(p) {
    const g = this.g;
    g.eliminated.push(p.id);
    p.pay = g.bet ? round2((g.startCount - g.eliminated.length) * g.interval) : null;
  }

  afterReveal() {
    if (this.alive().length <= 1) return this.finish();
    let s = this.get(this.g.nextStart);
    if (!s || s.out) s = this.nextAlive(this.g.nextStart || this.players[0].id);
    this.startRound(s.id);
  }

  finish() {
    this.clearTimers();
    const g = this.g;
    const winner = this.alive()[0];
    const order = (winner ? [winner.id] : []).concat(g.eliminated.slice().reverse());
    const n = g.startCount;
    const pays = {};
    g.eliminated.forEach((id, i) => { pays[id] = round2((n - 1 - i) * g.interval); });
    const ranking = order.map((id, i) => {
      const p = this.get(id);
      return { id, name: p ? p.name : '?', place: i + 1, pay: g.bet ? (pays[id] || 0) : null, left: p ? p.left : false };
    });
    const pot = round2(Object.values(pays).reduce((x, y) => x + y, 0));
    this.results = { ranking, bet: g.bet, interval: g.interval, pot: g.bet ? pot : null, winnerId: winner ? winner.id : null };
    this.phase = 'finished';
    g.step = 'done';
    if (winner) this.msg('sys', winner.name, '¡gana la partida! 🏆', { icon: 'win' });
    if (g.bet) this.msg('sys', null, `Bote total: ${pot.toFixed(2).replace('.', ',')} €`, { icon: 'bet' });
    this.broadcast();
  }

  // ---------- bots ----------
  scheduleBot(token) {
    const g = this.g;
    if (this.phase !== 'playing' || g.step === 'reveal') return;
    const p = this.get(g.turnId);
    if (!p || !p.isBot) return;
    this.botTimer = setTimeout(() => { if (token === this.token) this.botMove(p); }, 900 + crypto.randomInt(1600));
  }

  botMove(p) {
    const g = this.g;
    if (g.step === 'roll') return this.play(p.id, 'roll', {});
    if (g.step === 'decide') {
      const a = g.announcement, pv = g.prevAnnouncement;
      if (pv != null && a < pv) return this.play(p.id, 'lift', {});
      // con la regla exacta, anunciar alto es más arriesgado: levantan más cuanto más alto
      const pLift = 0.25 + 0.03 * a;
      return this.play(p.id, Math.random() < pLift ? 'lift' : 'roll', {});
    }
    if (g.step === 'announce') {
      const actual = evaluate(g.dice[0], g.dice[1]);
      const last = g.announcement || 0;
      let r;
      if (actual >= last) r = actual;
      else r = Math.min(MAX_ANNOUNCE, last + 1 + crypto.randomInt(2));
      return this.play(p.id, 'announce', { rank: r });
    }
  }

  // ---------- estado para cada cliente ----------
  view(forId) {
    const g = this.g;
    return {
      code: this.code,
      me: forId,
      hostId: this.hostId,
      phase: this.phase,
      settings: this.settings,
      maxPlayers: MAX_PLAYERS,
      turnSeconds: TURN_MS / 1000,
      players: this.players.map((p) => ({ id: p.id, name: p.name, isBot: p.isBot, avatar: p.avatar || null, lives: p.lives, out: p.out, connected: p.connected, left: !!p.left, pay: this.phase !== 'lobby' && p.out ? p.pay : null })),
      game: g && {
        round: g.round, turnId: g.turnId, step: g.step, deadline: g.deadline,
        announcement: g.announcement, announcerId: g.announcerId,
        bet: g.bet, interval: g.interval,
        reveal: g.step === 'reveal' ? g.reveal : null,
        myDice: g.step === 'announce' && g.turnId === forId ? g.dice : null,
      },
      results: this.results,
      now: Date.now(),
    };
  }

  broadcast() {
    for (const p of this.players) if (p.socketId && p.connected) this.hooks.emit(p.socketId, 'state', this.view(p.id));
  }
}

module.exports = { Room, VALUES, evaluate, MAX_PLAYERS };
