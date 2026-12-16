'use strict';
// Dados de póker clásicos (marfil) en SVG. KirikiDice.svg(cara 1..6)
// 1 negra (9 puntos negros), 2 roja (10 puntos rojos), 3 J, 4 Q, 5 K, 6 As
(function () {
  const RED = '#d4141f', BLACK = '#111111';
  const PIPS9 = [[28,28],[50,28],[72,28],[28,50],[50,50],[72,50],[28,72],[50,72],[72,72]];
  const PIPS10 = [[30,26],[50,26],[70,26],[22,50],[40,50],[60,50],[78,50],[30,74],[50,74],[70,74]];
  const LETTER = { 3: ['J', BLACK], 4: ['Q', BLACK], 5: ['K', RED] };
  let n = 0;

  function face(f) {
    if (f === 1) return PIPS9.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6" fill="${BLACK}"/>`).join('');
    if (f === 2) return PIPS10.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5.6" fill="${RED}"/>`).join('');
    if (f === 6) return `<circle cx="50" cy="50" r="8" fill="${RED}"/>`;
    const [l, c] = LETTER[f];
    return `<text x="50" y="69" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="56" fill="${c}">${l}</text>`;
  }

  function svg(f) {
    const id = 'kd' + (++n);
    return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" class="dsvg" aria-hidden="true">` +
      `<defs><radialGradient id="${id}" cx=".35" cy=".3" r=".9"><stop offset="0" stop-color="#fffdf3"/><stop offset=".7" stop-color="#f4eedb"/><stop offset="1" stop-color="#e2d9bd"/></radialGradient></defs>` +
      `<rect x="2" y="2" width="96" height="96" rx="20" fill="url(#${id})" stroke="#cfc5a5" stroke-width="1.5"/>` +
      face(f) + '</svg>';
  }
  window.KirikiDice = { svg };
})();
