/* End-to-end: boot with a mocked Xtream server and walk every screen. */
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const APP = require('path').join(__dirname, '..');
const out = s => { try { fs.writeSync(1, s + String.fromCharCode(10)); } catch (e) {} };

let STEP = 'init';
const step = s2 => { STEP = s2; };
setTimeout(() => { out('WATCHDOG: stuck at step -> ' + STEP); process.exit(2); }, 40000).unref?.();

const errors = [];
let pass = 0, fail = 0;

const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8')
    .replace(/<script src="\$WEBAPIS[^>]*><\/script>/, '');

const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;

window.console.log = () => {};
window.console.warn = () => {};
window.console.error = (...a) => errors.push(a.join(' '));
window.onerror = (m, s, l) => { errors.push(`onerror: ${m} @${l}`); };

window.HTMLMediaElement.prototype.load = function () {};
window.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
window.HTMLMediaElement.prototype.pause = function () {};

Object.defineProperty(window.document.documentElement, 'clientWidth', { value: 1920 });
Object.defineProperty(window.document.documentElement, 'clientHeight', { value: 1080 });
Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get() { return 900; } });
Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get() { return 700; } });
Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', { get() { return 900; } });
Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', { get() { return 60; } });
let seq = 0;
window.Element.prototype.getBoundingClientRect = function () {
    if (!this.__r) {
        const i = seq++;
        const r = { left: (i % 4) * 320, top: Math.floor(i / 4) * 130, width: 300, height: 110 };
        r.right = r.left + r.width; r.bottom = r.top + r.height;
        this.__r = r;
    }
    return this.__r;
};

/* ---------------- Mock Xtream server ---------------- */
const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const nowSec = Math.floor(Date.now() / 1000);

function mkList(n, f) { const a = []; for (let i = 1; i <= n; i++) a.push(f(i)); return a; }

const DB = {
    login: {
        user_info: {
            username: 'USERNAME', auth: 1, status: 'Active', is_trial: '0',
            active_cons: '1', max_connections: '2',
            created_at: String(nowSec - 86400 * 100),
            exp_date: String(nowSec + 86400 * 45),
            allowed_output_formats: ['m3u8', 'ts']
        },
        server_info: { url: 'SERVER', port: '8080', https_port: '443', server_protocol: 'http', timezone: 'Europe/Istanbul' }
    },
    /* Carpetas con el estilo real del proveedor: adornos de calidad, temas
       con prefijo y paises sueltos. Aqui se comprueba la distribucion por
       tema, no solo que la lista se pinte. */
    liveCats: [
        { category_id: '1', category_name: '& DEPORTES +3Mbps', parent_id: 0 },
        { category_id: '2', category_name: 'P+ CINE Y SERIES FHD/HD', parent_id: 0 },
        { category_id: '3', category_name: 'P+ NOTICIAS', parent_id: 0 },
        { category_id: '4', category_name: 'MEXICO', parent_id: 0 },
        { category_id: '5', category_name: 'MEXICO 2', parent_id: 0 },
        { category_id: '6', category_name: 'Kategori 6', parent_id: 0 }
    ],
    /* Nombres con dos letras distintas: con un corpus todo «Kanal» el salto
       A-Z tendria una sola ficha y no se podria comprobar la tira. */
    liveStreams: mkList(2500, i => ({
        num: i, name: (i % 500 === 0 ? 'Deportes ' + i : 'Kanal ' + i), stream_id: i,
        stream_icon: 'http://SERVER:8080/logo/' + i + '.png',
        epg_channel_id: 'ch' + i, category_id: String((i % 6) + 1), tv_archive: i % 5 === 0 ? 1 : 0
    })),
    vodCats: mkList(4, i => ({ category_id: 'v' + i, category_name: 'Film Kategori ' + i })),
    vodStreams: mkList(600, i => ({
        num: i, name: 'Film ' + i, stream_id: 1000 + i, stream_icon: 'http://SERVER:8080/p/' + i + '.jpg',
        category_id: 'v' + ((i % 4) + 1), container_extension: 'mkv', rating: '7.5'
    })),
    vodInfo: {
        info: { plot: 'Ozet metni.', cast: 'Oyuncu A, Oyuncu B', director: 'Yonetmen', genre: 'Dram',
                releasedate: '2023-05-01', rating: '7.5', duration_secs: 6300, duration: '01:45:00',
                movie_image: 'http://SERVER:8080/p/1.jpg', backdrop_path: ['http://SERVER:8080/b.jpg'] },
        movie_data: { stream_id: 1001, name: 'Film 1', container_extension: 'mkv' }
    },
    seriesCats: mkList(3, i => ({ category_id: 's' + i, category_name: 'Dizi Kategori ' + i })),
    series: mkList(120, i => ({
        series_id: 2000 + i, name: 'Dizi ' + i, cover: 'http://SERVER:8080/s/' + i + '.jpg',
        category_id: 's' + ((i % 3) + 1), plot: 'Dizi ozeti ' + i, rating: '8.0', releaseDate: '2022-01-01'
    })),
    seriesInfo: {
        info: { name: 'Dizi 1', plot: 'Uzun ozet', cast: 'A, B', genre: 'Accion',
                releaseDate: '2022-01-01', rating: '8.0', cover: 'http://SERVER:8080/s/1.jpg' },
        seasons: [{ season_number: 1, name: 'Sezon 1', cover: 'x' }, { season_number: 2, name: 'Sezon 2', cover: 'y' }],
        episodes: {
            '1': mkList(12, i => ({ id: String(30000 + i), episode_num: i, title: 'S01B' + i,
                container_extension: 'mp4', info: { plot: 'Bolum ozeti', duration_secs: 2700, duration: '00:45:00' } })),
            '2': mkList(10, i => ({ id: String(31000 + i), episode_num: i, title: 'S02B' + i,
                container_extension: 'mp4', info: { plot: 'Bolum ozeti', duration_secs: 2700 } }))
        }
    },
    shortEpg: {
        epg_listings: [
            { title: b64('Şimdiki Program'), description: b64('Açıklama'), start_timestamp: String(nowSec - 900), stop_timestamp: String(nowSec + 900) },
            { title: b64('Sonraki Program'), description: b64(''), start_timestamp: String(nowSec + 900), stop_timestamp: String(nowSec + 3600) }
        ]
    }
};

/* El proveedor repite canales y a veces manda canales muertos:
   - el MISMO canal (stream_id 4) en dos carpetas,
   - dos canales DISTINTOS con el mismo nombre (stream_id 7 y 8),
   - canales que no emiten (stream_id 3, 17 y 42),
   - un canal que devuelve una pagina que no es del panel (stream_id 5),
   - un id que el panel no conoce (stream_id 6 -> 405). */
const DEAD_IDS = [3, 17, 42];
DB.liveStreams[6].name = 'Kanal Repetido';   /* stream_id 7 */
DB.liveStreams[7].name = 'Kanal Repetido';   /* stream_id 8 */
DB.liveStreams.push({
    num: 2501, name: 'Kanal 4', stream_id: 4,
    stream_icon: 'http://SERVER:8080/logo/4.png', epg_channel_id: 'ch4',
    category_id: '4', tv_archive: 0
});

const requestLog = [];

/* El panel sirve los canales como un Xtream de verdad: la playlist HLS y
   despues el segmento. ASI responde el panel de verdad (medido):
   - canal vivo: 200 con la playlist (#EXTM3U) y el segmento cuelga de la
     RAIZ del origen (/hls/...), porque la redireccion va a otro servidor;
   - canal muerto: 200 con un texto plano ("Cannot read ...streams/<id>_.m3u8");
   - id que el panel no conoce: 405. */
function respondRaw(url) {
    const live = /\/live\/[^/]+\/[^/]+\/(\d+)\.(m3u8|ts)/.exec(url);
    const hls = /\/hls\/[^/]+\/(\d+)\.ts/.exec(url);
    if (!live && !hls) { return null; }
    requestLog.push(url);
    const id = live ? live[1] : hls[1];
    const ext = live ? live[2] : 'ts';
    if (Number(id) === 6) { return { status: 405, type: 'text/html', body: '' }; }
    if (DEAD_IDS.indexOf(Number(id)) !== -1) {
        return {
            status: 200,
            type: 'text/html; charset=UTF-8',
            body: 'Cannot read /home/nxt/storage/streams/' + id + '_.m3u8\n'
        };
    }
    if (Number(id) === 5) {
        /* Una pagina que NO es del panel: puede ser un portal de captura.
           No prueba nada y no puede condenar al canal. */
        return { status: 200, type: 'text/html', body: '<html><body>Portal de captura</body></html>' };
    }
    if (ext === 'ts') { return { status: 200, type: 'video/mp2t', body: 'SEGMENTO-TS-' + id }; }
    return {
        status: 200,
        type: 'application/x-mpegURL',
        body: '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n/hls/hash/' + id + '.ts\n'
    };
}

function respond(url) {
    requestLog.push(url);
    const q = url.split('?')[1] || '';
    const m = /action=([a-z_]+)/.exec(q);
    if (!/player_api\.php/.test(url)) return null;
    if (!m) return DB.login;
    switch (m[1]) {
        case 'get_live_categories': return DB.liveCats;
        case 'get_live_streams': {
            const c = /category_id=([^&]+)/.exec(q);
            return c ? DB.liveStreams.filter(s => s.category_id === c[1]) : DB.liveStreams;
        }
        case 'get_vod_categories': return DB.vodCats;
        case 'get_vod_streams': {
            const c = /category_id=([^&]+)/.exec(q);
            return c ? DB.vodStreams.filter(s => s.category_id === c[1]) : DB.vodStreams;
        }
        case 'get_vod_info': return DB.vodInfo;
        case 'get_series_categories': return DB.seriesCats;
        case 'get_series': {
            const c = /category_id=([^&]+)/.exec(q);
            return c ? DB.series.filter(s => s.category_id === c[1]) : DB.series;
        }
        case 'get_series_info': return DB.seriesInfo;
        case 'get_short_epg': return DB.shortEpg;
        default: return [];
    }
}

function installMockXhr() {
    function MockXHR() {
        this.readyState = 0; this.status = 0; this.responseType = '';
        this._text = ''; this._headers = {};
    }
    /* Un motor real lanza StateError al leer responseText cuando la
       respuesta es binaria. El mock tambien: si alguien vuelve a meter
       esa lectura, la prueba lo detecta (no se queda colgada). */
    Object.defineProperty(MockXHR.prototype, 'responseText', {
        get: function () {
            if (this.responseType === 'arraybuffer') {
                const e = new Error("Failed to read the 'responseText' property");
                e.name = 'StateError';
                throw e;
            }
            return this._text;
        },
        set: function (v) { this._text = String(v); }
    });
    MockXHR.prototype.open = function (m, u) { this._url = u; this.responseURL = u; };
    MockXHR.prototype.setRequestHeader = function () {};
    MockXHR.prototype.getResponseHeader = function (n) {
        var k = String(n || '').toLowerCase();
        return this._headers[k] || null;
    };
    MockXHR.prototype.abort = function () { if (this.onabort) this.onabort(); };
    MockXHR.prototype.send = function () {
        const self = this;
        setTimeout(function () {
            const raw = respondRaw(self._url);
            let body;
            if (raw) {
                self.status = raw.status;
                body = raw.body;
                self._headers['content-type'] = raw.type || 'text/plain';
            } else {
                const data = respond(self._url);
                if (data === null) { self.status = 404; body = ''; }
                else { self.status = 200; body = JSON.stringify(data); }
            }
            self._text = body;
            self.response = (self.responseType === 'arraybuffer')
                ? { byteLength: body.length }
                : body;
            if (self.onload) self.onload();
        }, 5);
    };
    window.XMLHttpRequest = MockXHR;
}

/* Peticiones al panel (no cuentan la sonda de senal, que es trafico
   propio contra /live/...). */
function apiRequests() {
    return requestLog.filter(u => /player_api\.php/.test(u)).length;
}

/* ---------------- load scripts ---------------- */
for (const src of [...window.document.querySelectorAll('script[src]')].map(s => s.getAttribute('src'))) {
    const p = path.join(APP, src);
    if (!fs.existsSync(p)) { errors.push('MISSING ' + src); continue; }
    try { window.eval(fs.readFileSync(p, 'utf8')); }
    catch (e) { errors.push(`EXEC ${src}: ${e.message}`); }
}
installMockXhr();

const App = window.App;
const K = App.Keys.KEY;
const appEl = window.document.getElementById('app');

function key(code) {
    const ev = new window.KeyboardEvent('keydown', { bubbles: true });
    Object.defineProperty(ev, 'keyCode', { get: () => code });
    window.document.dispatchEvent(ev);
}
const wait = ms => new Promise(r => setTimeout(r, ms));
function chk(t, ok, extra) {
    step(t);
    if (ok) { pass++; out('PASS  ' + t + (extra ? ' :: ' + extra : '')); }
    else { fail++; out('FAIL  ' + t + (extra ? ' :: ' + extra : '')); process.exitCode = 1; }
}
function view() { return App.Router.current(); }
/* Robust: close any modal, then pop until we are back at the root view. */
async function goHome() {
    for (let i = 0; i < 8; i++) {
        if (App.UI.Modal.isOpen()) { App.UI.Modal.close(); await wait(40); continue; }
        if (view() === 'home') { return; }
        key(K.BACK); await wait(160);
    }
}
async function openCard(name) {
    await goHome();
    App.Nav.focusSelector('[data-card="' + name + '"]');
    key(K.ENTER); await wait(500);
}
function q(sel) { return appEl.querySelector(sel); }
function qa(sel) { return appEl.querySelectorAll(sel); }
/* Toda pantalla con acciones tiene barra enfocable y ya no promete colores */
function barOk(name) {
    chk(name + ': barra de acciones con flechas',
        qa('.actionbar').length === 1 && !q('.hintbar'),
        qa('.actionbar').length + ' barras, ' + (q('.hintbar') ? 'quedan pistas' : 'sin pistas'));
}

(async function run() {
    // seed a logged-in Xtream profile
    App.Profile.save({ type: 'xtream', host: 'http://SERVER:8080', username: 'USERNAME', password: 'PASSWORD' });

    App.boot();
    await wait(600);

    chk('boots to home', view() === 'home', view());

    // ---- Acilis gorseli (splash) ----
    chk('acilis gorseli gorunuyor', !!window.document.getElementById('splash'));
    chk('uygulama gorselin ARKASINDA aciliyor', !!appEl.querySelector('[data-view="home"]'));
    key(K.ENTER);                       // ilk tus yalnizca gorseli kapatir
    await wait(700);
    chk('tusla acilis gorseli kapanir', !window.document.getElementById('splash'));
    chk('ilk tus arkadaki ekrani ETKILEMEDI', view() === 'home', view());
    chk('home has 8 cards', qa('[data-card]').length === 8, qa('[data-card]').length);
    chk('account expiry shown', /Vence: /.test(q('.topbar__meta').textContent), q('.topbar__meta').textContent.trim());

    // ---- Canli TV ----
    App.Storage.set('live.lastCategory', '__all__');
    await openCard('live'); await wait(300);
    chk('live view mounted', view() === 'live', view());
    chk('live categories rendered', qa('.col--cats .list__item').length > 0, qa('.col--cats .list__item').length);
    const chRows = qa('.col--channels .list__item');
    chk('live channels virtualised', chRows.length > 0 && chRows.length < 40, chRows.length + ' DOM rows');
    const vl = q('.col--channels .col__body').__vlist;
    chk('all 2500 channels loaded', vl.count() > 2000, vl.count());

    /* ---- El scroll tiene que caer en la rejilla de filas ----
       En la TV: al bajar por la lista, en algun momento el contenido
       saltaba y quedaban huecos (una fila cortada arriba y un hueco del
       mismo tamano abajo). Causa: el scroll se quedaba a media fila
       cuando la lista saltaba de golpe. */
    const rowH = App.Utils.rem(5.5);
    const chCanvas = q('.col--channels .col__body .list__canvas');
    const scrollOf = () => {
        const m = /translateY\((-?[\d.]+)px\)/.exec(chCanvas.style.transform || '');
        return m ? -parseFloat(m[1]) : 0;
    };
    vl.setIndex(0, { silent: true });
    let offGrid = 0, cutRow = 0;
    for (let i = 0; i < 20; i++) {
        key(K.DOWN);
        await wait(25);
        const st = scrollOf();
        if (Math.abs(st % rowH) > 0.01) { offGrid++; }
        const rowTop = vl.getIndex() * rowH - st;
        if (rowTop < -0.01 || rowTop + rowH > 700 + 0.01) { cutRow++; }
    }
    chk('el scroll nunca queda a media fila', offGrid === 0, offGrid + ' de 20 fuera de rejilla');
    chk('la fila enfocada queda entera en pantalla', cutRow === 0, cutRow + ' de 20 cortada');

    /* Un triple toque no puede teletransportar la lista: el salto de pagina
       pide cuatro pulsaciones seguidas (o el boton mantenido). */
    await wait(400);                       /* olvida la racha anterior */
    vl.setIndex(0, { silent: true });
    key(K.DOWN); await wait(20);
    key(K.DOWN); await wait(20);
    key(K.DOWN); await wait(20);
    chk('tres pulsaciones seguidas no saltan pantalla', vl.getIndex() === 3, 'idx=' + vl.getIndex());
    key(K.DOWN); await wait(20);
    chk('la cuarta pulsacion si salta pantalla', vl.getIndex() >= 8, 'idx=' + vl.getIndex());
    chk('el salto de pagina tambien cae en la rejilla',
        Math.abs(scrollOf() % rowH) < 0.01, 'scroll=' + scrollOf());
    chk('channel row has logo+name', !!q('.col--channels .ch__logo') && !!q('.col--channels .ch__name'));
    await wait(600); // EPG debounce
    chk('EPG panel filled', /Şimdiki Program/.test(q('.col--side').textContent),
        q('.side__prog') ? q('.side__prog').textContent : 'n/a');

    // number-key channel jump
    key(K.N1); key(K.N0); key(K.N0);
    await wait(1400);
    chk('numeric zap jumps', vl.getItem().num === 100, 'num=' + vl.getItem().num);

    // favourite via YELLOW
    const favBefore = App.Favorites.count();
    key(K.YELLOW);
    chk('yellow toggles favourite', App.Favorites.count() === favBefore + 1, App.Favorites.count());
    key(K.YELLOW);
    chk('yellow untoggles', App.Favorites.count() === favBefore);

    /* ---- Acciones con FLECHAS: el mando sin teclas de color ----
       El usuario llega a ROJO/VERDE/AMARILLO/AZUL tras ~10 toques, asi que
       ▶ tiene que abrir una barra navegable y OK ejecutar la accion. */
    key(K.RIGHT);
    chk('▶ desde el canal abre la barra', App.UI.ActionBar.isFocused());
    const btn = App.Nav.get();
    chk('el boton dice la verdad', /Poner en favoritos/.test(btn.textContent), btn.textContent.trim());
    key(K.ENTER);
    chk('OK en la barra pone el favorito', App.Favorites.count() === favBefore + 1, App.Favorites.count());
    chk('el boton se reescribe solo', /Quitar de favoritos/.test(App.Nav.get().textContent),
        App.Nav.get().textContent.trim());
    key(K.ENTER);
    chk('OK otra vez lo quita', App.Favorites.count() === favBefore);
    key(K.UP);
    /* ▲ sale de la barra por el atajo data-nav-up (el recorrido ◀ ▶ entre
       botones se mide en tests/nav.test.js, con geometria real) */
    chk('▲ devuelve el foco a la lista',
        !App.UI.ActionBar.isFocused() && App.Nav.get() === q('.col--channels .col__body'),
        App.Nav.get() ? App.Nav.get().className : 'null');
    barOk('live');

    /* ---- DISTRIBUCION POR TEMA Y PAIS ----
       La columna izquierda ya no es la lista del proveedor: son temas, y de
       ahi se baja a los paises o a las carpetas crudas. */
    const catVl = q('.col--cats .col__body').__vlist;
    const catTxt = () => q('.col--cats').textContent;
    chk('temas: sin adornos del proveedor',
        !/& DEPORTES/.test(catTxt()) && !/P\+/.test(catTxt()), catTxt().slice(0, 60));
    chk('temas: deportes, cine y noticias como filas',
        /Deportes/.test(catTxt()) && /Cine/.test(catTxt()) && /Noticias/.test(catTxt()));
    chk('temas: los paises sueltos no aparecen', !/MEXICO/.test(catTxt()), catTxt().slice(0, 80));
    chk('temas: atajos para las otras vistas',
        /Ver por país/.test(catTxt()) && /Carpetas del proveedor/.test(catTxt()) &&
        /Todos los canales/.test(catTxt()));
    chk('temas: cada fila lleva su glifo', qa('.col--cats .cat__glyph').length > 0,
        qa('.col--cats .cat__glyph').length);

    key(K.BACK); await wait(60);                    // canales -> categorias
    chk('el foco esta en la columna de carpetas',
        App.Nav.get() === q('.col--cats .col__body'));

    catVl.jumpTo(r => r.go === 'folders'); key(K.ENTER); await wait(60);
    chk('carpetas del proveedor: se abre la lista cruda',
        /Volver a temas/.test(catTxt()) && /DEPORTES/.test(catTxt()) &&
        /Kategori 6/.test(catTxt()), catTxt().slice(0, 80));
    chk('carpetas del proveedor: sin prefijos de adorno',
        !/& DEPORTES/.test(catTxt()) && !/FHD\/HD/.test(catTxt()), catTxt().slice(0, 80));
    key(K.BACK); await wait(60);
    chk('ATRÁS vuelve a temas desde las carpetas', /Ver por país/.test(catTxt()));

    catVl.jumpTo(r => r.go === 'countries'); key(K.ENTER); await wait(60);
    chk('por país: una fila por país, México unido',
        /México/.test(catTxt()) && !/MEXICO 2/.test(catTxt()), catTxt().slice(0, 90));
    catVl.jumpTo(r => String(r.id).indexOf('pais:') === 0);
    const paisRow = catVl.getItem();
    chk('por país: la fila sabe cuantos canales mezcla',
        paisRow.count === App.Catalog.countOfView(paisRow.id), paisRow.count);
    key(K.ENTER); await wait(300);
    chk('por país: OK carga esos canales', vl.count() === paisRow.count,
        vl.count() + ' vs ' + paisRow.count);
    const paisIds = vl.getItems().map(r => String(r.id));
    chk('por país: el mismo canal no sale dos veces',
        paisIds.length === new Set(paisIds).size,
        paisIds.length + ' filas, ' + new Set(paisIds).size + ' canales distintos');
    key(K.BACK); await wait(60);
    chk('por país: ATRÁS devuelve a temas', /Ver por país/.test(catTxt()));

    /* Se vuelve al estado que el resto del test espera: la lista entera y el
       foco sobre Kanal 100, como despues del salto numerico. */
    catVl.jumpTo(r => r.id === App.Content.ALL_ID);
    key(K.ENTER); await wait(300);
    chk('temas: «Todos los canales» deja la lista entera', vl.count() === 2500, vl.count());
    key(K.N1); key(K.N0); key(K.N0); await wait(1400);
    chk('foco listo para el reproductor', vl.getItem().num === 100, 'num=' + vl.getItem().num);

    /* ---- DUPLICADOS Y SEÑAL ----
       El proveedor repite el mismo canal en varias carpetas y a veces manda
       dos canales distintos con el MISMO nombre. Ademas hay canales que no
       emiten: la sonda los descubre ANTES de abrirlos. */
    const dupPair = vl.getItems().filter(r => r.name === 'Kanal Repetido');
    const dupCopies = dupPair.filter(r => App.Catalog.isDuplicate(r));
    chk('duplicados: el proveedor mandó dos canales con el mismo nombre',
        dupPair.length === 2, dupPair.length);
    chk('duplicados: una de las dos copias queda marcada',
        dupCopies.length === 1, dupCopies.length);
    chk('duplicados: el indice sabe cuantas copias hay',
        App.Catalog.dupCountOf(dupPair[0]) === 2, App.Catalog.dupCountOf(dupPair[0]));
    chk('duplicados: el mismo canal en dos carpetas sale una vez',
        vl.getItems().filter(r => r.id === 4).length === 1,
        vl.getItems().filter(r => r.id === 4).length);

    if (dupCopies.length === 1) {
        vl.jumpTo(r => r.id === dupCopies[0].id);
        await wait(150);
        const dupFlag = q('.col--channels .list__item.is-focused .ch__flag');
        chk('duplicados: la fila muestra x2',
            !!dupFlag && dupFlag.textContent === '\u00D72',
            dupFlag ? dupFlag.textContent : 'n/a');
    }

    /* Un canal muerto (el panel responde 404) y uno que emite. */
    vl.jumpTo(r => r.id === 3);
    await wait(1200);
    chk('senal: el canal muerto se detecta sin abrirlo',
        App.Health.state(3) === 'sin', String(App.Health.state(3)));
    const deadFlag = q('.col--channels .list__item.is-focused .ch__flag');
    chk('senal: la fila avisa que no hay senal',
        !!deadFlag && deadFlag.textContent === '\u26A0',
        deadFlag ? deadFlag.textContent : 'n/a');

    const aliveItem = vl.getItems().filter(r => r.id === 4)[0];
    const aliveRes = aliveItem ? await App.Health.check(aliveItem) : null;
    chk('senal: un canal que emite queda como ok', aliveRes === 'ok', String(aliveRes));

    /* Una pagina que no es del panel (un portal de captura) NO puede condenar
       a nadie: la sonda solo cree lo que el panel dice de SU canal. */
    const htmlItem = vl.getItems().filter(r => r.id === 5)[0];
    const htmlRes = htmlItem ? await App.Health.check(htmlItem) : null;
    chk('senal: una pagina rara no condamna al canal', htmlRes === null, String(htmlRes));
    chk('senal: el canal raro no queda marcado',
        App.Health.state(5) !== 'sin', String(App.Health.state(5)));

    /* Un id que el panel no conoce (405) se marca sin señal, pero solo cuando
       ya sabemos que la ruta funciona. */
    const goneItem = vl.getItems().filter(r => r.id === 6)[0];
    const goneRes = goneItem ? await App.Health.check(goneItem) : null;
    chk('senal: un id inexistente queda sin señal', goneRes === 'sin', String(goneRes));

    /* Un canal marcado sin senal AVISA antes de abrirlo: el usuario decide
       si lo intenta igual o salta al siguiente. */
    vl.jumpTo(r => r.id === 3);
    await wait(150);
    key(K.ENTER);
    await wait(250);
    const modalTxt = window.document.getElementById('overlay-root').textContent;
    chk('senal: abrir un canal muerto avisa antes',
        App.UI.Modal.isOpen() && /no daba se/.test(modalTxt),
        App.UI.Modal.isOpen() ? 'modal abierto' : 'sin modal');
    key(K.BACK); await wait(220);
    chk('senal: cancelar el aviso no abre nada',
        !App.UI.Modal.isOpen() && view() === 'live', view());

    key(K.ENTER); await wait(250);
    key(K.DOWN); key(K.ENTER); await wait(400);
    chk('senal: se puede abrir de todos modos', view() === 'player', view());
    key(K.BACK); await wait(80);
    if (view() === 'player') { key(K.BACK); await wait(250); }
    chk('senal: se vuelve a la lista', view() === 'live', view());

    key(K.ENTER); await wait(250);
    key(K.ENTER); await wait(450);
    chk('senal: saltar abre otro canal', view() === 'player', view());
    const skippedName = q('.osd__name') ? q('.osd__name').textContent : '';
    chk('senal: el canal saltado no es el muerto',
        !!skippedName && !/Kanal 3$/.test(skippedName), skippedName);
    key(K.BACK); await wait(80);
    if (view() === 'player') { key(K.BACK); await wait(250); }
    chk('senal: se vuelve a la lista', view() === 'live', view());

    /* Los ajustes esconden lo comprobado y la lista se entera al instante. */
    App.Settings.set('hideDeadChannels', true);
    await wait(200);
    chk('ajuste: los canales sin senal se apartan de la lista',
        vl.getItems().every(r => r.id !== 3), vl.getItems().length + ' canales');
    App.Settings.set('hideDeadChannels', false);
    await wait(200);

    App.Settings.set('hideDuplicates', true);
    await wait(200);
    chk('ajuste: las copias repetidas se apartan de la lista',
        vl.getItems().every(r => !App.Catalog.isDuplicate(r)),
        vl.getItems().filter(r => App.Catalog.isDuplicate(r)).length + ' copias visibles');
    App.Settings.set('hideDuplicates', false);
    await wait(200);

    /* El foco vuelve al canal que espera el reproductor. */
    key(K.N1); key(K.N0); key(K.N0); await wait(1400);
    chk('foco de vuelta en el canal del reproductor',
        vl.getItem().num === 100, 'num=' + vl.getItem().num);

    // ---- Player ----
    key(K.ENTER);
    await wait(400);
    chk('player view opened', view() === 'player', view());
    chk('OSD shows channel name', /Kanal 100/.test(q('.osd__name').textContent), q('.osd__name').textContent);
    chk('history recorded', App.History.count() > 0, App.History.count());
    await wait(1200); // html5 prepare fails in jsdom -> recovery -> error box
    const st = App.Player.getState();
    chk('player degrades without crashing', ['loading', 'buffering', 'error', 'playing'].indexOf(st) > -1, st);

    // Orta tus (OK) DURDUR/DEVAM tetiklemeli (onceden yalnizca bilgi seridini aciyordu)
    let pauseCalls = 0;
    const origToggle = App.Player.togglePause;
    App.Player.togglePause = function () { pauseCalls++; return origToggle.apply(App.Player, arguments); };
    key(K.ENTER);
    chk('oynaticida OK durdur/devam tetikler', pauseCalls === 1, 'cagri=' + pauseCalls);
    App.Player.togglePause = origToggle;

    key(K.BACK); // hide OSD or leave
    await wait(60);
    if (view() === 'player') { key(K.BACK); await wait(200); }
    chk('back returns to live', view() === 'live', view());

    key(K.BACK); await wait(60);   // channels -> categories
    key(K.BACK); await wait(300);  // -> home
    chk('back returns to home', view() === 'home', view());

    // ---- Filmler ----
    await openCard('movies'); await wait(400);
    chk('movies view mounted', view() === 'movies', view());
    barOk('movies');
    const gridNodes = qa('.grid__item');
    chk('poster grid virtualised', gridNodes.length > 0 && gridNodes.length < 60, gridNodes.length + ' DOM posters');
    const mg = q('.col.fill .col__body').__vlist;
    chk('600 movies loaded', mg.count() > 500, mg.count());
    chk('grid is 5 columns', /width: /.test(gridNodes[0].getAttribute('style') || ''), gridNodes[0].getAttribute('style'));

    key(K.ENTER); await wait(300);
    chk('movie detail sheet opens', App.UI.Modal.isOpen());
    key(K.BACK); await wait(100);   // close modal
    key(K.BACK); await wait(100);   // grid -> categories
    key(K.BACK); await wait(300);   // -> home
    chk('back to home from movies', view() === 'home', view());

    // ---- Diziler ----
    await openCard('series'); await wait(400);
    chk('series view mounted', view() === 'series', view());
    barOk('series');

    key(K.ENTER);
    await wait(700);
    chk('seriesDetail mounted', view() === 'seriesDetail', view());
    chk('season chips built', qa('.season-chip').length === 2, qa('.season-chip').length);
    chk('episodes listed', q('.sdet__eps .list__item') !== null);
    barOk('seriesDetail');
    chk('series meta shown', /2 temporadas .* 22 episodios/.test(q('.sdet__meta').textContent), q('.sdet__meta').textContent);

    key(K.BACK); await wait(100);   // episodes -> season row
    key(K.BACK); await wait(300);   // -> series
    chk('back to series list', view() === 'series', view());
    chk('focus restored after back', !!App.Nav.get() && q('[data-view="series"]').contains(App.Nav.get()),
        App.Nav.get() ? App.Nav.get().className : 'null');
    key(K.BACK); await wait(100);   // grid -> categories
    key(K.BACK); await wait(300);   // -> home
    chk('back to home from series', view() === 'home', view());

    // ---- Favoriler ----
    App.Favorites.add({ key: 'live:7', type: 'live', id: 7, name: 'Kanal 7', num: 7 });
    await openCard('favorites');
    chk('favorites view mounted', view() === 'favorites', view());
    barOk('favorites');
    chk('favorite row rendered', /Kanal 7/.test(q('.col.fill').textContent));
    await goHome();
    chk('back to home from favorites', view() === 'home', view());

    // ---- Son izlenenler ----
    await openCard('recent');
    chk('recent view mounted', view() === 'recent', view());
    barOk('recent');
    chk('history row rendered', /Kanal 100/.test(q('.col.fill').textContent));
    await goHome();
    chk('back to home from recent', view() === 'home', view());

    // ---- Arama ----
    await openCard('search');
    chk('search view mounted', view() === 'search', view());
    barOk('search');
    const input = q('.field__input');
    input.value = 'Kanal 12';
    q('.field__box').__field.stopEdit();
    await wait(900);
    const sl = q('.search__results .col__body').__vlist;
    chk('search returns results', sl.count() > 0, sl.count() + ' hits');
    chk('search result is a channel', sl.itemAt(0).type === 'live', sl.itemAt(0) && sl.itemAt(0).name);
    await goHome();
    chk('back to home from search', view() === 'home', view());

    // ---- Ayarlar ----
    await openCard('settings');
    chk('settings view mounted', view() === 'settings', view());
    const rows = qa('.srow');
    chk('settings rows rendered', rows.length > 5, rows.length);
    chk('settings rows positioned', /left: 0/.test(rows[0].getAttribute('style')), rows[0].getAttribute('style'));
    chk('side panel shows account', /Usuario/.test(q('.settings__side').textContent) && /Estado/.test(q('.settings__side').textContent), q('.settings__side').textContent.replace(/\s+/g, ' ').slice(0, 120));

    // toggle a setting via OK on "Goruntu Orani"
    const sset = q('.settings__list').__vlist;
    sset.jumpTo(r => r.id === 'displayMode');
    const before = App.Settings.get('displayMode');
    key(K.ENTER); await wait(120);
    chk('setting cycles on OK', App.Settings.get('displayMode') !== before, App.Settings.get('displayMode'));

    sset.jumpTo(r => r.id === 'preferredFormat');
    key(K.ENTER); await wait(120);
    chk('preferred format applied to url',
        App.Content.streamUrl({ type: 'live', id: 5 }).indexOf('.' + App.Settings.get('preferredFormat')) > -1,
        App.Content.streamUrl({ type: 'live', id: 5 }));

    await goHome();
    chk('back to home from settings', view() === 'home', view());

    // ---- Playlistler ----
    await openCard('playlists');
    chk('playlists view mounted', view() === 'playlists', view());
    barOk('playlists');
    const plist = q('.col .col__body').__vlist;
    chk('playlist listesi (ekle + 1 kayit)', plist.count() === 2, plist.count());
    chk('aktif playlist isaretli', /✔/.test(q('.col .col__body').textContent));
    plist.setIndex(1);
    await wait(120);
    chk('QR kodu uretildi', !!q('.qr-box'), q('.qr-box') ? 'var' : 'yok');
    await goHome();
    chk('back to home from playlists', view() === 'home', view());

    // ---- Root back -> exit confirm ----
    key(K.BACK); await wait(100);
    chk('root back asks to exit', App.UI.Modal.isOpen());
    key(K.BACK); await wait(100);

    // ---- caching: repeated navigation must not refetch ----
    const before2 = apiRequests();
    await openCard('live'); await wait(300);
    const added = apiRequests() - before2;
    chk('cache prevents refetch', added <= 2, added + ' new requests on 2nd visit');

    /* ---- SALTO A-Z: el mando no tiene numeros y el teclado de la TV mueve
          letra por letra, asi que la letra se elige con ◀ ▶ y OK.
          Recorrer la barra con ▶ no se prueba aqui: los rectangulos de jsdom
          son falsos y Nav se iría por otro lado (el recorrido ◀ ▶ de la barra
          se mide con geometria real en tests/nav.test.js); se enfoca el boton. ---- */
    const chList2 = q('.col--channels .col__body').__vlist;
    const azBtn = qa('.actionbar__btn')[1];
    App.Nav.focus(azBtn);
    key(K.ENTER); await wait(80);
    const chips = qa('.azchip');
    chk('la tira A-Z aparece con las letras de la lista',
        chips.length >= 2 && !q('.azbar').classList.contains('hidden'), chips.length + ' letras');
    chk('la tira arranca en la letra del canal que se mira',
        App.Nav.get().classList.contains('azchip') && App.Nav.get().textContent === 'D',
        App.Nav.get().textContent);
    key(K.RIGHT); await wait(30);
    chk('▶ pasa a la siguiente letra', App.Nav.get().textContent === 'K',
        App.Nav.get().textContent);
    key(K.ENTER); await wait(120);
    chk('OK salta al primer canal de esa letra y cierra la tira',
        chList2.getItem().name === 'Kanal 1' && chList2.getIndex() === 5 &&
        q('.azbar').classList.contains('hidden') &&
        App.Nav.get() === q('.col--channels .col__body'),
        chList2.getItem().name + ' @' + chList2.getIndex());
    chk('el encabezado dice en qué letra se está',
        !q('.col__badge').classList.contains('hidden') && q('.col__badge').textContent === 'K',
        q('.col__badge').textContent);
    chk('las carpetas dicen cuántos canales tienen',
        [...qa('.cat__count')].some(el => el.textContent.trim() === '2500'),
        [...qa('.cat__count')].map(el => el.textContent.trim()).join(','));
    App.Nav.focus(azBtn); key(K.ENTER); await wait(60);
    key(K.UP); await wait(60);
    chk('▲ sale de la tira y deja el foco en la lista',
        q('.azbar').classList.contains('hidden') && App.Nav.get() === q('.col--channels .col__body'),
        App.Nav.get() ? App.Nav.get().className : 'null');

    console.log('\n--- errors (' + errors.length + ') ---');
    errors.slice(0, 20).forEach(e => out('  ! ' + e));
    chk('no console errors', errors.length === 0);
    console.log(`\n=== ${pass} passed, ${fail} failed ===`);
    out('mock server saw ' + requestLog.length + ' requests'); process.exit(fail ? 1 : 0);
})().catch(e => { out('HARNESS CRASH at [' + STEP + ']: ' + e.stack); process.exit(1); });
