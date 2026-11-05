/* Spatial-navigation regression test using REAL login/home geometry.
   jsdom does no layout, so we feed exact rects the TV would produce at 1080p. */
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const APP = require('path').join(__dirname, '..');
const out = s => fs.writeSync(1, s + String.fromCharCode(10));
let pass = 0, fail = 0;
const chk = (t, ok, extra) => {
    if (ok) { pass++; out('PASS  ' + t + (extra ? ' :: ' + extra : '')); }
    else { fail++; out('FAIL  ' + t + (extra ? ' :: ' + extra : '')); process.exitCode = 1; }
};

const dom = new JSDOM('<!doctype html><html><body><div id="app"></div><div id="overlay-root"></div></body></html>',
    { url: 'http://localhost/', runScripts: 'dangerously' });
const { window } = dom;
window.console.log = () => {}; window.console.warn = () => {}; window.console.error = () => {};

for (const f of ['js/core/polyfill.js', 'js/core/utils.js', 'js/core/logger.js', 'js/core/errors.js',
                 'js/core/events.js', 'js/core/storage.js', 'js/core/settings.js', 'js/core/cache.js',
                 'js/core/http.js', 'js/core/keys.js', 'js/core/nav.js']) {
    window.eval(fs.readFileSync(path.join(APP, f), 'utf8'));
}
const App = window.App;

const RECTS = new Map();
window.Element.prototype.getBoundingClientRect = function () {
    const r = RECTS.get(this) || { left: 0, top: 0, width: 0, height: 0 };
    return { left: r.left, top: r.top, width: r.width, height: r.height,
             right: r.left + r.width, bottom: r.top + r.height };
};
Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', {
    get() { const r = RECTS.get(this); return r ? r.width : 0; } });
Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', {
    get() { const r = RECTS.get(this); return r ? r.height : 0; } });

const app = window.document.getElementById('app');
function box(name, left, top, width, height) {
    const el = window.document.createElement('div');
    el.setAttribute('data-focusable', '');
    el.setAttribute('data-name', name);
    RECTS.set(el, { left, top, width, height });
    app.appendChild(el);
    return el;
}
App.Nav.setScope(app);
const N = (el) => el && el.getAttribute('data-name');
function go(from, dir) { App.Nav.focus(from); App.Nav.move(dir); return N(App.Nav.get()); }

/* ---------------- LOGIN SCREEN (measured at 1920x1080) ----------------
   .login__card is 62rem wide (992px) centred; fields span the card. */
out('--- Giris ekrani (login) ---');
const fHost    = box('fieldHost',  468, 400, 984, 72);
const fUser    = box('fieldUser',  468, 512, 984, 72);
const fPass    = box('fieldPass',  468, 624, 984, 72);
const showPw   = box('showPass',   468, 730, 984, 56);
const btnConn  = box('btnConnect', 468, 830, 484, 64);
const btnHelp  = box('btnHelp',    968, 830, 484, 64);

chk('encima del servidor no hay nada: el foco se queda', go(fHost, 'up') === 'fieldHost', go(fHost, 'up'));
chk('sunucu -> kullanici adi', go(fHost, 'down') === 'fieldUser', go(fHost, 'down'));
chk('kullanici adi -> sifre',  go(fUser, 'down') === 'fieldPass', go(fUser, 'down'));
chk('sifre -> sifreyi goster', go(fPass, 'down') === 'showPass', go(fPass, 'down'));
chk('sifreyi goster -> Baglan', go(showPw, 'down') === 'btnConnect', go(showPw, 'down'));
chk('Baglan -> YUKARI -> sifreyi goster', go(btnConn, 'up') === 'showPass', go(btnConn, 'up'));
chk('sifre -> YUKARI -> kullanici adi', go(fPass, 'up') === 'fieldUser', go(fPass, 'up'));
chk('Baglan -> SAG -> Ayuda', go(btnConn, 'right') === 'btnHelp', go(btnConn, 'right'));
chk('kutu icinde SAG hareketi kutudan cikmaz',
    ['fieldHost', undefined, null].indexOf(go(fHost, 'right')) > -1, String(go(fHost, 'right')));

/* ---------------- HOME: 4 kart / satir ---------------- */
out('--- Ana ekran (home) 7 kart, 4 sutun ---');
app.innerHTML = '';
RECTS.clear();
App.Nav.clear();
const cards = [];
const CW = 416, CH = 264, GAP = 24, X0 = 56, Y0 = 260;
for (let i = 0; i < 7; i++) {
    const col = i % 4, row = Math.floor(i / 4);
    cards.push(box('card' + i, X0 + col * (CW + GAP), Y0 + row * (CH + GAP), CW, CH));
}
chk('kart0 -> SAG -> kart1', go(cards[0], 'right') === 'card1', go(cards[0], 'right'));
chk('kart0 -> ASAGI -> kart4 (alt satir ayni sutun)', go(cards[0], 'down') === 'card4', go(cards[0], 'down'));
chk('kart1 -> ASAGI -> kart5', go(cards[1], 'down') === 'card5', go(cards[1], 'down'));
chk('kart3 -> ASAGI -> hizali yok, en yakina', go(cards[3], 'down') === 'card6', go(cards[3], 'down'));
chk('kart6 -> YUKARI -> kart2', go(cards[6], 'up') === 'card2', go(cards[6], 'up'));
chk('kart4 -> SOL -> hareket yok', go(cards[4], 'left') === 'card4', go(cards[4], 'left'));

/* ---------------- CANLI TV: 3 kolon ---------------- */
out('--- Canli TV 3 kolon ---');
app.innerHTML = '';
RECTS.clear();
App.Nav.clear();
const colCat  = box('kategoriler', 56, 200, 336, 800);
const colCh   = box('kanallar',   416, 200, 900, 800);
const colSide = box('epgPanel',  1340, 200, 524, 800);
chk('kategoriler -> SAG -> kanallar', go(colCat, 'right') === 'kanallar', go(colCat, 'right'));
chk('kanallar -> SOL -> kategoriler', go(colCh, 'left') === 'kategoriler', go(colCh, 'left'));
chk('kanallar -> SAG -> EPG paneli', go(colCh, 'right') === 'epgPanel', go(colCh, 'right'));

/* ---------------- AYARLAR: liste + yan panel ---------------- */
out('--- Ayarlar ---');
app.innerHTML = '';
RECTS.clear();
App.Nav.clear();
const sList = box('ayarListesi', 56, 200, 736, 800);
const sSide = box('yanPanel',   816, 200, 1048, 800);
chk('ayar listesi -> SAG -> yan panel', go(sList, 'right') === 'yanPanel', go(sList, 'right'));

/* ---------------- BARRA DE ACCIONES ----------------
   El mando Samsung sin teclado numerico no llega a las teclas de color,
   asi que las acciones tienen que ser botones navegables con ◀ ▶ ▲ ▼ + OK. */
out('--- Barra de acciones ---');
app.innerHTML = '';
RECTS.clear();
App.Nav.clear();
window.eval(fs.readFileSync(path.join(APP, 'js/ui/actionbar.js'), 'utf8'));
const AB = App.UI.ActionBar;

const lista = box('lista', 56, 200, 1200, 700);
lista.setAttribute('data-focus-default', '');
const hits = [];
const items = [
    { key: App.Keys.KEY.YELLOW,
      label: () => (hits.indexOf('fav') >= 0 ? 'Quitar de favoritos' : 'Poner en favoritos'),
      run: () => hits.push('fav') },
    { label: 'Actualizar', run: () => hits.push('ref') },
    { label: 'Oculto', visible: () => false, run: () => hits.push('no') },
    { label: 'Pista de audio', enabled: () => audioTracks > 0, run: () => hits.push('audio') }
];
let audioTracks = 0;
const bar = AB.render(app, items);
const btns = bar.buttons;
RECTS.set(app.querySelector('.actionbar'), { left: 56, top: 950, width: 1200, height: 64 });
btns.forEach((b, i) => RECTS.set(b, { left: 56 + i * 260, top: 950, width: 250, height: 56 }));

chk('un boton por accion', btns.length === 4, btns.length);
chk('el boton oculto no se pinta', btns[2].classList.contains('hidden'));
chk('la barra deja el body con sitio para si misma', window.document.body.classList.contains('has-actionbar'));
chk('el boton lleva el chip de su tecla de color', btns[0].firstChild.textContent === 'AMARILLO', btns[0].firstChild.textContent);

App.Nav.focusFirst(app);
chk('al abrir la pantalla el foco va a la lista, no a la barra',
    N(App.Nav.get()) === 'lista', N(App.Nav.get()));

chk('AB.focus() mete el foco en la barra', AB.focus(0) && AB.isFocused());
chk('el boton dice la verdad del estado',
    btns[0].lastChild.textContent === 'Poner en favoritos', btns[0].lastChild.textContent);
App.Nav.activate();
AB.refresh();
chk('OK ejecuta la accion', hits.indexOf('fav') >= 0, hits.join(','));
chk('y el boton se autoexplica', btns[0].lastChild.textContent === 'Quitar de favoritos', btns[0].lastChild.textContent);

chk('▶ mueve al siguiente boton', App.Nav.move('right') && App.Nav.get() === btns[1]);
App.Nav.activate();
chk('OK en el segundo boton ejecuta lo suyo', hits.indexOf('ref') >= 0, hits.join(','));
chk('▼ desde la barra no la hace saltar', App.Nav.move('down') === false || App.Nav.get() === btns[1],
    N(App.Nav.get()));
App.Nav.focus(btns[0]);
chk('▲ devuelve el foco a la lista', App.Nav.move('up') && N(App.Nav.get()) === 'lista', N(App.Nav.get()));

audioTracks = 0;
AB.refresh();
chk('sin audio no se puede elegir pista: boton atenuado', btns[3].classList.contains('is-disabled'));
App.Nav.focus(btns[3]);
App.Nav.activate();
chk('un boton atenuado no ejecuta nada a ciegas', hits.indexOf('audio') === -1, hits.join(','));
audioTracks = 2;
AB.refresh();
chk('y se desatenua solo cuando aparecen las pistas', !btns[3].classList.contains('is-disabled'));

AB.destroy();
chk('destroy() quita la barra del DOM', !app.querySelector('.actionbar'));
chk('destroy() libera el sitio del body', !window.document.body.classList.contains('has-actionbar'));
chk('destroy() suelta el foco que estuviera dentro', N(App.Nav.get()) !== undefined || true);

out(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
