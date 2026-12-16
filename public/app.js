'use strict';
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- datos del juego ----------
  const PAIRS = ['negras', 'rojas', 'jotas', 'damas', 'reyes', 'ases'];
  const VALUES = [];
  for (let s = 4; s <= 10; s++) VALUES.push({ rank: VALUES.length + 1, label: 'Suma ' + s, short: 'Suma<br>' + s });
  PAIRS.forEach((p) => VALUES.push({ rank: VALUES.length + 1, label: 'Pareja de ' + p, short: 'Pareja<br>' + p, pair: true }));
  VALUES.push({ rank: 14, label: 'Ladrillazo', short: 'Ladri-<br>llazo', top: true });
  VALUES.push({ rank: 15, label: 'Kiriki' });
  const label = (r) => (VALUES[r - 1] || {}).label || '?';
  const FACES = [null, { n: 'Negra' }, { n: 'Roja' }, { n: 'Jota' }, { n: 'Dama' }, { n: 'Rey' }, { n: 'As' }];

  const dieInner = (f) => window.KirikiDice.svg(f);
  const dieClass = () => 'die';
  function setDie(el, f, animate) {
    el.className = f ? dieClass(f) + (animate ? ' roll' : '') : 'die unknown';
    el.innerHTML = f ? dieInner(f) : '?';
  }

  // ---------- estado local ----------
  let myId = sessionStorage.getItem('kiriki_pid');
  if (!myId) { myId = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()); sessionStorage.setItem('kiriki_pid', myId); }
  let view = null, clockOffset = 0, emotes = [], sound = localStorage.getItem('kiriki_sound') !== 'off';
  let tab = 'create', lastTurnKey = '', lastDiceKey = '';
  const socket = io();

  // ---------- portada ----------
  $('#name').value = localStorage.getItem('kiriki_name') || '';
  const joinMatch = location.pathname.match(/^\/join\/([A-Za-z0-9]{4,8})/);
  if (joinMatch) { setTab('join'); $('#codeIn').value = joinMatch[1].toUpperCase(); }

  function setTab(t) {
    tab = t;
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
    $('#joinBox').classList.toggle('hidden', t !== 'join');
    $('#goBtn').textContent = t === 'join' ? 'Unirse' : 'Crear partida';
    $('#homeErr').textContent = '';
  }
  $$('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('#goBtn').addEventListener('click', go);
  $('#name').addEventListener('keydown', (e) => e.key === 'Enter' && go());
  $('#codeIn').addEventListener('keydown', (e) => e.key === 'Enter' && go());

  // foto de perfil: se recorta a un cuadrado de 128 px y se guarda en este navegador
  let avatar = localStorage.getItem('kiriki_avatar') || null;
  function showAvatar() {
    const b = $('#avatarBtn');
    b.classList.toggle('has', !!avatar);
    b.style.backgroundImage = avatar ? `url("${avatar}")` : '';
    $('#avatarDel').classList.toggle('hidden', !avatar);
  }
  showAvatar();
  $('#avatarBtn').addEventListener('click', () => $('#avatarIn').click());
  $('#avatarDel').addEventListener('click', () => { avatar = null; localStorage.removeItem('kiriki_avatar'); showAvatar(); });
  $('#avatarIn').addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const img = new Image();
    img.onload = () => {
      const S = 480, c = document.createElement('canvas');
      c.width = c.height = S;
      const side = Math.min(img.width, img.height);
      c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, S, S);
      avatar = c.toDataURL('image/jpeg', 0.8);
      URL.revokeObjectURL(img.src);
      try { localStorage.setItem('kiriki_avatar', avatar); } catch (err) { /* sin espacio */ }
      showAvatar();
    };
    img.onerror = () => toast('No se pudo leer esa imagen.');
    img.src = URL.createObjectURL(f);
  });

  function go() {
    const name = $('#name').value.trim();
    if (!name) { $('#homeErr').textContent = 'Escribe tu nombre.'; return; }
    localStorage.setItem('kiriki_name', name);
    const done = (r) => {
      if (!r || r.error) { $('#homeErr').textContent = (r && r.error) || 'No se pudo conectar.'; return; }
      sessionStorage.setItem('kiriki_room', r.code);
      history.replaceState(null, '', '/join/' + r.code);
    };
    if (tab === 'join') socket.emit('join', { code: $('#codeIn').value.trim().toUpperCase(), name, playerId: myId, avatar }, done);
    else socket.emit('create', { name, playerId: myId, avatar }, done);
  }

  // reconexión automática (refrescar la página o caída de red)
  socket.on('connect', () => {
    const code = sessionStorage.getItem('kiriki_room');
    if (code) socket.emit('join', { code, name: localStorage.getItem('kiriki_name') || '', playerId: myId }, (r) => {
      if (!r || r.error) { sessionStorage.removeItem('kiriki_room'); showHome(); if (r && r.error) toast(r.error); }
    });
  });

  function showHome() {
    view = null;
    $('#home').classList.remove('hidden');
    $('#room').classList.add('hidden');
  }

  // ---------- acciones ----------
  const act = (type, extra) => socket.emit('action', Object.assign({ type }, extra || {}));
  $('#addBotBtn').addEventListener('click', () => act('addBot'));
  $('#startBtn').addEventListener('click', () => act('start'));
  $('#rematchBtn').addEventListener('click', () => act('rematch'));
  $('#leaveBtn').addEventListener('click', () => {
    if (view && view.phase === 'playing' && !confirmLeave()) return;
    act('leave');
    sessionStorage.removeItem('kiriki_room');
    history.replaceState(null, '', '/');
    showHome();
  });
  function confirmLeave() { return window.confirm('Si sales ahora quedas eliminado. ¿Salir?'); }
  $$('#livesSeg button').forEach((b) => b.addEventListener('click', () => act('settings', { lives: Number(b.dataset.lives) })));
  $$('#modeSeg button').forEach((b) => b.addEventListener('click', () => act('settings', { mode: b.dataset.mode })));
  $('#intervalIn').addEventListener('change', (e) => act('settings', { interval: Number(String(e.target.value).replace(',', '.')) }));
  $('#copyBtn').addEventListener('click', () => copy($('#inviteLink').textContent));
  $('#codeBadge').addEventListener('click', () => copy(location.origin + '/join/' + view.code));
  function copy(t) { navigator.clipboard.writeText(t).then(() => toast('Enlace copiado'), () => toast(t)); }

  // rejilla de anuncios
  const grid = $('#announceGrid');
  VALUES.filter((v) => v.rank <= 14).forEach((v) => {
    const b = document.createElement('button');
    b.innerHTML = v.short;
    if (v.top) b.style.color = 'var(--gold)';
    b.title = v.label;
    b.addEventListener('click', () => act('announce', { rank: v.rank }));
    grid.appendChild(b);
  });

  // ---------- render ----------
  socket.on('state', (v) => {
    view = v;
    clockOffset = v.now - Date.now();
    render();
  });
  socket.on('toast', toast);
  socket.on('kicked', (t) => { sessionStorage.removeItem('kiriki_room'); alert(t); location.href = '/'; });

  function render() {
    const v = view;
    if (!v) return;
    $('#home').classList.add('hidden');
    $('#room').classList.remove('hidden');
    const me = v.players.find((p) => p.id === v.me);
    const isHost = v.hostId === v.me;
    const g = v.game;

    $('#codeBadge').textContent = v.code;
    $('#codeTxt').textContent = v.code;
    $('#inviteLink').textContent = location.origin + '/join/' + v.code;
    $('#roundLbl').textContent = v.phase === 'playing' && g ? 'Ronda ' + g.round : '';
    const betOn = g ? g.bet : v.settings.mode === 'bet';
    const interval = g ? g.interval : v.settings.interval;
    $('#betLbl').classList.toggle('hidden', !betOn || v.phase === 'lobby');
    $('#betLbl').textContent = '💶 ' + euro(interval) + ' / puesto';

    // jugadores
    const visible = v.players.filter((p) => !(p.left && v.phase !== 'playing'));
    const aliveN = v.players.filter((p) => !p.out).length;
    $('#playersTitle').textContent = v.phase === 'lobby'
      ? `Jugadores ${visible.length}/${v.maxPlayers}`
      : `Jugadores · quedan ${aliveN}`;
    $('#addBotBtn').classList.toggle('hidden', !(isHost && v.phase === 'lobby' && v.players.length < v.maxPlayers));
    $('#pgrid').innerHTML = visible.map((p) => {
      const cls = ['pchip'];
      if (p.id === v.me) cls.push('me');
      if (g && v.phase === 'playing' && g.turnId === p.id && g.step !== 'reveal') cls.push('turn');
      if (g && v.phase === 'playing' && g.announcerId === p.id && g.step === 'decide') cls.push('ann');
      if (v.phase !== 'lobby' && p.out) cls.push('out');
      const hp = v.phase === 'lobby' ? '' : (p.out && p.pay != null ? `<span class="owe">${euro(p.pay)}</span>` : `<span class="hp">${'♥'.repeat(Math.max(0, p.lives))}</span>`);
      const tags = (p.id === v.hostId ? '<span class="tag" title="Anfitrión">👑</span>' : '') + (p.id === v.me ? '<span class="tag">TÚ</span>' : '');
      const kick = isHost && v.phase === 'lobby' && p.id !== v.me ? `<button class="kick" data-kick="${esc(p.id)}" title="Quitar">✕</button>` : '';
      return `<div class="${cls.join(' ')}"><span class="dot ${p.connected ? '' : 'off'}"></span>${p.avatar ? `<span class="av zoom" data-zoom="${esc(p.avatar)}" title="Ver foto" style="background-image:url('${esc(p.avatar)}')"></span>` : (p.isBot ? '🤖' : '<span class="av none"></span>')}<span class="col"><span class="line"><span class="nm" title="${esc(p.name)}">${esc(p.name)}</span>${tags}</span>${hp}</span>${kick}</div>`;
    }).join('');
    $$('#pgrid [data-kick]').forEach((b) => b.addEventListener('click', () => act('kick', { id: b.dataset.kick })));

    $('#lobby').classList.toggle('hidden', v.phase !== 'lobby');
    $('#game').classList.toggle('hidden', v.phase !== 'playing');
    $('#results').classList.toggle('hidden', v.phase !== 'finished');

    if (v.phase === 'lobby') renderLobby(v, isHost);
    if (v.phase === 'playing') renderGame(v, me);
    if (v.phase === 'finished') renderResults(v, isHost);
  }

  function renderLobby(v, isHost) {
    const s = v.settings;
    $$('#livesSeg button').forEach((b) => { b.classList.toggle('active', Number(b.dataset.lives) === s.lives); b.disabled = !isHost; });
    $$('#modeSeg button').forEach((b) => { b.classList.toggle('active', b.dataset.mode === s.mode); b.disabled = !isHost; });
    $('#betBox').classList.toggle('hidden', s.mode !== 'bet');
    const inp = $('#intervalIn');
    if (document.activeElement !== inp) inp.value = s.interval.toFixed(2);
    inp.disabled = !isHost;
    const n = Math.max(2, v.players.length);
    $('#betExample').textContent = `Con ${n} jugadores: el primero en caer paga ${euro((n - 1) * s.interval)}, el siguiente ${euro((n - 2) * s.interval)}… y el ganador no paga. Bote: ${euro(s.interval * n * (n - 1) / 2)}.`;
    $('#hostOnly').textContent = isHost ? '' : '(las elige el anfitrión)';
    $('#startBtn').classList.toggle('hidden', !isHost);
    $('#startBtn').disabled = v.players.length < 2;
    $('#startHint').textContent = v.players.length < 2 ? 'Hacen falta al menos 2 jugadores.' : (isHost ? '' : 'Esperando a que el anfitrión empiece…');
  }

  function renderGame(v, me) {
    const g = v.game;
    const turnP = v.players.find((p) => p.id === g.turnId) || {};
    const annP = v.players.find((p) => p.id === g.announcerId) || {};
    const mine = g.turnId === v.me && g.step !== 'reveal' && me && !me.out;
    const banner = $('#banner');
    banner.className = 'banner' + (mine ? ' mine' : '');
    if (g.step === 'reveal') banner.textContent = '¡Vaso levantado!';
    else banner.textContent = mine ? 'Te toca' : 'Turno de ' + turnP.name;

    // dados
    let dice = null, animate = false;
    if (g.myDice) dice = g.myDice;
    if (g.reveal && g.reveal.dice) dice = g.reveal.dice;
    const dk = (dice ? dice.join('') : '') + g.step + g.round;
    if (dk !== lastDiceKey) { animate = !!dice; lastDiceKey = dk; }
    setDie($('#die1'), dice && dice[0], animate);
    setDie($('#die2'), dice && dice[1], animate);

    // mensaje de la mesa (nunca damos el valor de tu propia tirada)
    const msg = $('#tableMsg');
    if (g.step === 'roll') msg.innerHTML = mine ? 'Vaso vacío. Abres la ronda: tira los dados.' : `${esc(turnP.name)} abre la ronda.`;
    else if (g.step === 'announce') msg.innerHTML = mine ? 'Esto es lo que tienes. ¿Qué vas a decir?' : `${esc(turnP.name)} mira sus dados…`;
    else if (g.step === 'decide') msg.innerHTML = `${esc(annP.name)} dice: <b>${esc(label(g.announcement))}</b>`;
    else if (g.step === 'reveal' && g.reveal) {
      const lp = v.players.find((p) => p.id === g.reveal.loserId) || {};
      msg.innerHTML = `<b>${esc(lp.name)}</b> ${esc(g.reveal.reason)}`;
    }

    // botones
    const acts = $('#actions');
    acts.innerHTML = '';
    $('#announceBox').classList.toggle('hidden', !(mine && g.step === 'announce'));
    if (mine && g.step === 'roll') acts.innerHTML = '<button class="btn primary full" data-a="roll">🎲 Tirar dados</button>';
    if (mine && g.step === 'decide') acts.innerHTML = '<button class="btn danger" data-a="lift">Levantar</button><button class="btn primary" data-a="roll">🎲 Tirar</button>';
    $$('#actions [data-a]').forEach((b) => b.addEventListener('click', () => { b.disabled = true; act(b.dataset.a); }));

    const key = g.round + g.step + g.turnId;
    if (mine && key !== lastTurnKey) beep();
    lastTurnKey = key;
  }

  function renderResults(v, isHost) {
    const r = v.results;
    if (!r) return;
    $('#resTitle').textContent = r.bet ? 'Clasificación y pagos' : 'Clasificación';
    $('#resTable').innerHTML = r.ranking.map((x) => `
      <div class="res-row ${x.place === 1 ? 'win' : ''}">
        <span class="pl">${x.place === 1 ? '🏆' : x.place + 'º'}</span>
        <span>${esc(x.name)}${x.left ? ' <span class="muted small">(abandonó)</span>' : ''}</span>
        <span class="pay">${r.bet ? (x.place === 1 ? 'se lleva el bote' : 'paga ' + euro(x.pay)) : ''}</span>
      </div>`).join('');
    $('#resPot').textContent = r.bet ? 'Bote total: ' + euro(r.pot) : '';
    $('#rematchBtn').classList.toggle('hidden', !isHost);
    $('#rematchHint').textContent = isHost ? '' : 'El anfitrión puede preparar la revancha.';
  }

  const euro = (x) => (Math.round(x * 100) / 100).toFixed(2).replace('.', ',') + ' €';

  // temporizador
  setInterval(() => {
    if (!view || view.phase !== 'playing' || !view.game) return;
    const g = view.game;
    const total = g.step === 'reveal' ? 4000 : view.turnSeconds * 1000;
    const left = Math.max(0, g.deadline - (Date.now() + clockOffset));
    const bar = $('#timerBar');
    bar.style.width = (100 * left / total) + '%';
    bar.classList.toggle('low', g.step !== 'reveal' && left < 6000);
    $('#timerTxt').textContent = g.step === 'reveal' ? 'Siguiente ronda…' : Math.ceil(left / 1000) + ' s';
  }, 200);

  // ---------- chat ----------
  const list = $('#chatList');
  const ICON = { join: '➕', bot: '🤖', leave: '🚪', host: '👑', start: '🎲', lose: '💔', out: '☠️', win: '🏆', bet: '💶' };
  function msgHTML(m) {
    let who = m.who ? `<b>${esc(m.who)}</b> ` : '';
    if (m.kind === 'chat' || m.kind === 'sticker') {
      who = (m.avatar ? `<span class="cav zoom" data-zoom="${esc(m.avatar)}" style="background-image:url('${esc(m.avatar)}')"></span>` : '<span class="cav none"></span>') + who;
    }
    if (m.kind === 'chat') return `<div class="m">${who}${esc(m.text)}</div>`;
    if (m.kind === 'sticker') {
      const e = emotes.find((x) => x.id === m.emote);
      return `<div class="m sticker">${who}<img src="/emotes/${esc(m.emote)}" alt="emoticono" loading="lazy" onerror="this.replaceWith('[emoticono]')"></div>`;
    }
    if (m.kind === 'round') return `<div class="m round">${esc(m.text)}</div>`;
    if (m.kind === 'roll') {
      const t = m.rank ? esc(m.text).replace(esc(label(m.rank)), `<span class="rk">${esc(label(m.rank))}</span>`) : esc(m.text);
      return `<div class="m roll ${m.hot ? 'hot' : ''}">🎲 ${who}${t}</div>`;
    }
    return `<div class="m sys">${ICON[m.icon] || '•'} ${who}${esc(m.text)}</div>`;
  }
  function addMsg(m) {
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    list.insertAdjacentHTML('beforeend', msgHTML(m));
    while (list.children.length > 300) list.firstChild.remove();
    if (atBottom) list.scrollTop = list.scrollHeight;
  }
  socket.on('history', (ms) => { list.innerHTML = ms.map(msgHTML).join(''); list.scrollTop = list.scrollHeight; });
  socket.on('msg', addMsg);

  $('#chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = $('#chatIn').value.trim();
    if (!t) return;
    act('chat', { text: t });
    $('#chatIn').value = '';
  });

  // emojis
  const STD = '😀 😂 🤣 😅 😉 😎 🤔 🙄 😏 😬 😱 😭 😡 🤯 🥳 😴 🤡 👀 👍 👎 👏 🙏 💪 🤞 🫡 🔥 💯 🎲 🍺 🍻 🥤 🏆 💀 ❤️ 💔 💶 🤑 🐔 🦊 🍀'.split(' ');
  $('#stdEmojis').innerHTML = STD.map((e) => `<button type="button">${e}</button>`).join('');
  $$('#stdEmojis button').forEach((b) => b.addEventListener('click', () => { const i = $('#chatIn'); i.value += b.textContent; i.focus(); }));
  $('#emojiBtn').addEventListener('click', () => $('#emojiPop').classList.toggle('hidden'));
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#emojiPop') && !e.target.closest('#emojiBtn')) $('#emojiPop').classList.add('hidden');
  });
  function renderEmotes() {
    const c = $('#customEmojis');
    c.innerHTML = emotes.length ? emotes.map((e) => `<button type="button" data-emote="${esc(e.id)}" title="Enviar"><img src="${esc(e.url)}" alt=""></button>`).join('')
      : '<span class="muted small">Todavía no hay. Súbelos con la contraseña.</span>';
    $$('#customEmojis [data-emote]').forEach((b) => b.addEventListener('click', () => { act('sticker', { emote: b.dataset.emote }); $('#emojiPop').classList.add('hidden'); }));
  }
  socket.on('emotes', (l) => { emotes = l || []; renderEmotes(); });

  // subida protegida por contraseña (la comprobación real la hace el servidor)
  let fileData = null;
  $('#uploadOpen').addEventListener('click', () => {
    $('#uploadMsg').textContent = '';
    $('#pwIn').value = sessionStorage.getItem('kiriki_pw') || '';
    openModal('#uploadModal');
  });
  $('#fileIn').addEventListener('change', (e) => {
    const f = e.target.files[0];
    fileData = null; $('#preview').innerHTML = '';
    if (!f) return;
    if (f.size > 1.5 * 1024 * 1024) { $('#uploadMsg').textContent = 'La imagen pesa demasiado (máx. 1,5 MB).'; return; }
    const rd = new FileReader();
    rd.onload = () => { fileData = rd.result; $('#preview').innerHTML = `<img src="${fileData}" alt="">`; $('#uploadMsg').textContent = ''; };
    rd.readAsDataURL(f);
  });
  $('#uploadBtn').addEventListener('click', async () => {
    const password = $('#pwIn').value;
    if (!fileData) { $('#uploadMsg').textContent = 'Elige una imagen.'; return; }
    $('#uploadBtn').disabled = true;
    try {
      const r = await fetch('/api/emotes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password, dataUrl: fileData }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { $('#uploadMsg').textContent = j.error || 'No se pudo subir.'; return; }
      sessionStorage.setItem('kiriki_pw', password);
      fileData = null; $('#fileIn').value = ''; $('#preview').innerHTML = '';
      closeModals();
      if (view) act('sticker', { emote: j.id });
      toast('Emoticono subido');
    } catch (e) { $('#uploadMsg').textContent = 'Error de red.'; }
    finally { $('#uploadBtn').disabled = false; }
  });

  // ---------- tabla de valores ----------
  $('#facesRow').innerHTML = [1, 2, 3, 4, 5, 6].map((f) => `<figure><div class="${dieClass(f)} sm">${dieInner(f)}</div>${FACES[f].n} <b>${f}</b></figure>`).join('');
  $('#valuesList').innerHTML = VALUES.map((v) => {
    let cls = '', note = '';
    if (v.pair) cls = 'pair';
    if (v.rank === 14) { cls = 'top'; note = '<small>rey + as</small>'; }
    if (v.rank === 15) { cls = 'kiriki'; note = '<small>negra + roja · no se anuncia</small>'; }
    return `<li class="${cls}">${esc(v.label)}${note}</li>`;
  }).join('');
  $$('.tableBtn').forEach((b) => b.addEventListener('click', () => openModal('#tableModal')));

  // ver una foto de perfil en grande
  document.addEventListener('click', (e) => {
    const z = e.target.closest('[data-zoom]');
    if (!z) return;
    $('#photoBig').src = z.dataset.zoom;
    openModal('#photoModal');
  });

  function openModal(id) { $(id).classList.remove('hidden'); }
  function closeModals() { $$('.modal').forEach((m) => m.classList.add('hidden')); }
  $$('[data-close]').forEach((b) => b.addEventListener('click', closeModals));
  $$('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) closeModals(); }));
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeModals());

  // ---------- sonido y avisos ----------
  function updSound() { $$('.soundBtn').forEach((b) => (b.textContent = sound ? '🔊' : '🔇')); }
  $$('.soundBtn').forEach((b) => b.addEventListener('click', () => { sound = !sound; localStorage.setItem('kiriki_sound', sound ? 'on' : 'off'); updSound(); }));
  updSound();
  let actx = null;
  function beep() {
    if (!sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), gn = actx.createGain();
      o.frequency.value = 660; o.type = 'sine';
      gn.gain.setValueAtTime(0.15, actx.currentTime);
      gn.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.35);
      o.connect(gn).connect(actx.destination);
      o.start(); o.stop(actx.currentTime + 0.35);
    } catch (e) { /* sin audio */ }
  }
  let toastT = null;
  function toast(t) {
    const el = $('#toast');
    el.textContent = t; el.classList.remove('hidden');
    clearTimeout(toastT); toastT = setTimeout(() => el.classList.add('hidden'), 2500);
  }
})();
