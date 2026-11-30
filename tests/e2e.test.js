/* End-to-end: boot with a mocked Xtream server and walk every screen. */
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const APP = require('path').join(__dirname, '..');
const out = s => { try { fs.writeSync(1, s + String.fromCharCode(10)); } catch (e) {} };

let STEP = 'init';
/* El watchdog se rearma con cada paso: la suite crecio (peliculas/series)
   y un temporizador global unico cortaba una ejecucion sana a los 40 s.
   Lo que se vigila es que NINGUN paso se quede colgado 40 s. */
let wdTimer = null;
function armWatchdog() {
    if (wdTimer) { clearTimeout(wdTimer); }
    wdTimer = setTimeout(() => { out('WATCHDOG: stuck at step -> ' + STEP); process.exit(2); }, 40000);
    wdTimer.unref?.();
}
const step = s2 => { STEP = s2; armWatchdog(); };
armWatchdog();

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
        { category_id: '3', category_name: 'P+ NOTICIAS 4K', parent_id: 0 },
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
    /* VOD y series con el estilo real del proveedor: generos y plataformas
       con adornos de calidad, un pais/idioma suelto y una carpeta sin tema.
       Aqui se comprueba la distribucion por tema, no solo que la lista se
       pinte. Nombres con dos letras distintas para poder medir el salto A-Z. */
    vodCats: [
        { category_id: 'v1', category_name: 'ESTRENOS 2026 FHD', parent_id: 0 },
        { category_id: 'v2', category_name: '& ACCION +3Mbps', parent_id: 0 },
        { category_id: 'v3', category_name: 'TERROR', parent_id: 0 },
        { category_id: 'v4', category_name: 'P+ COMEDIA HD', parent_id: 0 },
        { category_id: 'v5', category_name: 'LATINO', parent_id: 0 },
        { category_id: 'v6', category_name: 'Film Kategori 6', parent_id: 0 },
        { category_id: 'v7', category_name: 'AVENTURA', parent_id: 0 }
    ],
    vodStreams: mkList(600, i => ({
        num: i, name: (i % 100 === 0 ? 'Estreno ' + i : 'Film ' + i), stream_id: 1000 + i,
        stream_icon: 'http://SERVER:8080/p/' + i + '.jpg',
        category_id: 'v' + ((i % 6) + 1), container_extension: 'mkv', rating: '7.5'
    })),
    vodInfo: {
        info: { plot: 'Ozet metni.', cast: 'Oyuncu A, Oyuncu B', director: 'Yonetmen', genre: 'Dram',
                releasedate: '2023-05-01', rating: '7.5', duration_secs: 6300, duration: '01:45:00',
                movie_image: 'http://SERVER:8080/p/1.jpg', backdrop_path: ['http://SERVER:8080/b.jpg'] },
        movie_data: { stream_id: 1001, name: 'Film 1', container_extension: 'mkv' }
    },
    seriesCats: [
        { category_id: 's1', category_name: 'NETFLIX', parent_id: 0 },
        { category_id: 's2', category_name: 'NOVELAS TURCAS', parent_id: 0 },
        { category_id: 's3', category_name: 'ANIMES', parent_id: 0 },
        { category_id: 's4', category_name: 'Dizi Kategori 4', parent_id: 0 },
        { category_id: 's5', category_name: 'HBO', parent_id: 0 }
    ],
    series: mkList(120, i => ({
        series_id: 2000 + i, name: (i % 40 === 0 ? 'Anime ' + i : 'Dizi ' + i),
        cover: 'http://SERVER:8080/s/' + i + '.jpg',
        category_id: 's' + ((i % 4) + 1), plot: 'Dizi ozeti ' + i, rating: '8.0', releaseDate: '2022-01-01'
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

/* El proveedor tambien repite peliculas y series:
   - la MISMA pelicula (stream_id 1001) en otra carpeta del mismo genero,
   - dos peliculas DISTINTAS con el mismo nombre (otro corte/idioma):
     en VOD se muestran las dos, no se esconden como en el en vivo. */
DB.vodStreams.push({
    num: 601, name: 'Film 1', stream_id: 1001,
    stream_icon: 'http://SERVER:8080/p/1.jpg',
    category_id: 'v7', container_extension: 'mkv', rating: '7.5'
});
DB.vodStreams.push({
    num: 602, name: 'Film Aventura', stream_id: 9003,
    stream_icon: 'http://SERVER:8080/p/9003.jpg',
    category_id: 'v7', container_extension: 'mkv', rating: '7.5'
});
DB.vodStreams.push({
    num: 603, name: 'Film Repetida', stream_id: 9001,
    stream_icon: 'http://SERVER:8080/p/9001.jpg',
    category_id: 'v3', container_extension: 'mkv', rating: '7.5'
});
DB.vodStreams.push({
    num: 604, name: 'Film Repetida', stream_id: 9002,
    stream_icon: 'http://SERVER:8080/p/9002.jpg',
    category_id: 'v4', container_extension: 'mkv', rating: '7.5'
});
/* Series: la misma serie (2001) en dos carpetas de plataforma y dos
   series distintas con el mismo nombre. */
DB.series.push({ series_id: 2001, name: 'Dizi 1', cover: 'http://SERVER:8080/s/1.jpg',
    category_id: 's1', plot: '', rating: '8.0', releaseDate: '2022-01-01' });
DB.series.push({ series_id: 2001, name: 'Dizi 1', cover: 'http://SERVER:8080/s/1.jpg',
    category_id: 's5', plot: '', rating: '8.0', releaseDate: '2022-01-01' });
DB.series.push({ series_id: 9103, name: 'Dizi HBO', cover: 'http://SERVER:8080/s/9103.jpg',
    category_id: 's5', plot: '', rating: '8.0', releaseDate: '2022-01-01' });
DB.series.push({ series_id: 9101, name: 'Dizi Repetida', cover: 'http://SERVER:8080/s/9101.jpg',
    category_id: 's3', plot: '', rating: '8.0', releaseDate: '2022-01-01' });
DB.series.push({ series_id: 9102, name: 'Dizi Repetida', cover: 'http://SERVER:8080/s/9102.jpg',
    category_id: 's4', plot: '', rating: '8.0', releaseDate: '2022-01-01' });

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

function key(code, opts) {
    opts = opts || {};
    const ev = new window.KeyboardEvent('keydown', { bubbles: true, repeat: !!opts.repeat });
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
/* Los botones de la barra se buscan por texto: su orden es parte de la UX
   y cambia cuando aparece una accion nueva. */
function abBtn(txt) {
    return [...qa('.actionbar__btn')].find(b => b.textContent.indexOf(txt) !== -1);
}
function fsTxt() { return q('.fsheet') ? q('.fsheet').textContent : 'sin panel'; }
function sHeadTxt() { return q('.col.fill .col__head').textContent; }
/* Sin seleccion el chip «Todas» es el que queda encendido: la pantalla
   siempre dice en que estado esta el filtro. */
function noFacetOn() { return [...qa('.fchip.is-on')].every(el => !el.getAttribute('data-value')); }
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
/* Los modales viven en <body>, fuera de #app. */
function qm(sel) { return window.document.querySelector(sel); }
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

    /* ---- La pantalla de apertura CUENTA lo que falta ----
       Antes era una imagen con cuenta atras: un proveedor lento y un
       cuelgue se veian exactamente igual. Ahora el numero sale de lo que
       han bajado del proveedor y la imagen se va cuando el trabajo acaba,
       sin que nadie la despida. */
    chk('apertura: la barra esta en el primer cuadro',
        !!window.document.getElementById('splash-fill'));
    chk('apertura: el arranque lo llevo al 100 %',
        App.Splash.percent() === 100, App.Splash.percent() + ' %');
    for (let i = 0; i < 45 && window.document.getElementById('splash'); i++) { await wait(100); }
    chk('apertura: se quita sola al terminar', !window.document.getElementById('splash'));
    chk('uygulama gorselin ARKASINDA aciliyor', !!appEl.querySelector('[data-view="home"]'));
    chk('home has 8 cards', qa('[data-card]').length === 8, qa('[data-card]').length);
    chk('home editorial: hero dinamico reacciona al foco',
        (() => {
            App.Nav.focusSelector('[data-card="movies"]');
            return /Películas/.test(q('.home__hello').textContent);
        })(), q('.home__hello').textContent);
    chk('account expiry shown', /Vence: /.test(q('.topbar__meta').textContent), q('.topbar__meta').textContent.trim());

    // ---- Canli TV ----
    App.Storage.remove('live.catMode');
    App.Storage.set('live.lastCategory', '__all__');
    await openCard('live'); await wait(300);
    chk('live view mounted', view() === 'live', view());
    chk('live categories rendered', qa('.col--cats .list__item').length > 0, qa('.col--cats .list__item').length);
    chk('default: carpetas del proveedor al abrir',
        /Volver a temas/.test(q('.col--cats').textContent) ||
        /CATEGORÍAS — carpetas/.test(q('.col--cats').textContent),
        q('.col--cats .col__head') ? q('.col--cats .col__head').textContent : q('.col--cats').textContent.slice(0, 80));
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
    let offGrid = 0, cutRow = 0, skipped = 0;
    for (let i = 0; i < 20; i++) {
        key(K.DOWN);
        await wait(120);                   /* toque humano: rapido, pero toque */
        if (vl.getIndex() !== i + 1) { skipped++; }
        const st = scrollOf();
        if (Math.abs(st % rowH) > 0.01) { offGrid++; }
        const rowTop = vl.getIndex() * rowH - st;
        if (rowTop < -0.01 || rowTop + rowH > 700 + 0.01) { cutRow++; }
    }
    chk('el scroll nunca queda a media fila', offGrid === 0, offGrid + ' de 20 fuera de rejilla');
    chk('la fila enfocada queda entera en pantalla', cutRow === 0, cutRow + ' de 20 cortada');

    /* TOCAR RAPIDO no es MANTENER PULSADO. En la TV el parte era "voy bajando
       canal a canal, rapido, y la lista da brincos": la heuristica antigua
       contaba los toques y saltaba una pantalla entera. Un toque, una fila. */
    chk('tocar rapido mueve exactamente una fila por toque', skipped === 0, skipped + ' de 20 con brinco');

    /* El boton mantenido si acelera: ahi es donde hace falta recorrer miles
       de canales sin dar un toque por canal. */
    await wait(400);                       /* olvida la racha anterior */
    vl.setIndex(0, { silent: true });
    for (let i = 0; i < 14; i++) { key(K.DOWN, { repeat: true }); await wait(20); }
    chk('mantenido: acelera y salta media pantalla', vl.getIndex() > 14, 'idx=' + vl.getIndex());
    chk('el salto de pagina tambien cae en la rejilla',
        Math.abs(scrollOf() % rowH) < 0.01, 'scroll=' + scrollOf());
    chk('channel row has logo+name', !!q('.col--channels .ch__logo') && !!q('.col--channels .ch__name'));
    /* El numero del proveedor se ve en cada fila: es lo que sirve para teclear un canal. */
    const numRow = q('.col--channels .list__item');
    const numEl = numRow && numRow.querySelector('.ch__num');
    const numList = q('.col--channels .col__body').__vlist.getItems();
    chk('cada fila de canal muestra su numero', !!numEl && /^\d+$/.test(numEl.textContent) &&
        numList.some(it => String(it.num) === numEl.textContent),
        numEl ? numEl.textContent : 'sin .ch__num');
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
       ▶ tiene que llegar a una barra navegable y OK ejecutar la accion.
       Con la lista larga, ▶ primero entra al carril A-Z y otro ▶ abre la barra. */
    key(K.RIGHT);
    chk('▶ desde el canal entra al carril A-Z', App.Nav.get() && App.Nav.get().classList.contains('azrail__chip'),
        App.Nav.get() ? App.Nav.get().className : 'null');
    key(K.RIGHT);
    chk('▶ desde el carril abre la barra', App.UI.ActionBar.isFocused());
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

    /* ---- DISTRIBUCION: default = carpetas; temas/paises siguen accesibles ---- */
    const catVl = q('.col--cats .col__body').__vlist;
    const catHostEl = q('.col--cats .col__body');
    const catTxt = () => q('.col--cats').textContent;
    function focusCats() { App.Nav.focus(catHostEl); }

    key(K.BACK); await wait(60);                    // canales -> categorias
    chk('el foco esta en la columna de carpetas',
        App.Nav.get() === catHostEl);

    /* Si un BACK previo subió a temas, volvemos a carpetas para medirlas. */
    if (!/Volver a temas/.test(catTxt())) {
        focusCats();
        catVl.jumpTo(r => r.go === 'folders'); key(K.ENTER); await wait(80);
    }
    chk('carpetas del proveedor: lista cruda',
        /Volver a temas/.test(catTxt()) && /DEPORTES/.test(catTxt()) &&
        /Kategori 6/.test(catTxt()), catTxt().slice(0, 80));
    chk('carpetas del proveedor: sin prefijos de adorno',
        !/& DEPORTES/.test(catTxt()) && !/FHD\/HD/.test(catTxt()), catTxt().slice(0, 80));
    const lFolders = catVl.getItems().filter(r => !r.go && String(r.id).indexOf('__') !== 0);
    let lOrd = true;
    for (let i = 1; i < lFolders.length; i++) {
        if (App.Catalog._cmpChannel(lFolders[i - 1], lFolders[i]) > 0) { lOrd = false; break; }
    }
    chk('carpetas del proveedor: orden A-Z natural, no el del servidor', lOrd,
        lFolders.map(r => r.name).join('|').slice(0, 90));

    focusCats();
    catVl.jumpTo(r => r.go === 'themes'); key(K.ENTER); await wait(80);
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

    focusCats();
    catVl.jumpTo(r => r.go === 'folders'); key(K.ENTER); await wait(80);
    key(K.BACK); await wait(60);                    // en columna cats → temas
    if (App.Nav.get() === q('.col--channels .col__body')) {
        key(K.BACK); await wait(60);
    }
    chk('ATRÁS vuelve a temas desde las carpetas', /Ver por país/.test(catTxt()));

    focusCats();
    catVl.jumpTo(r => r.go === 'countries'); key(K.ENTER); await wait(80);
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
    focusCats();
    if (!/Ver por país/.test(catTxt()) || /CATEGORÍAS — países/.test(catTxt())) {
        catVl.jumpTo(r => r.go === 'themes'); key(K.ENTER); await wait(100);
        focusCats();
    }
    const allIdx = catVl.jumpTo(r => r.id === App.Content.ALL_ID);
    chk('temas: fila Todos los canales enfocable', allIdx >= 0 && catVl.getItem().id === App.Content.ALL_ID,
        allIdx + ' / ' + (catVl.getItem() && catVl.getItem().id));
    key(K.ENTER); await wait(500);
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
    /* «Probar en preview» deja la grilla; el video va al panel lateral. */
    chk('senal: probar en preview sigue en la lista', view() === 'live', view());
    chk('senal: preview activo tras forzar',
        !!(App.Player.isPreview && App.Player.isPreview()), String(App.Player.isPreview && App.Player.isPreview()));
    key(K.BACK); await wait(200);
    chk('senal: atras corta el preview',
        view() === 'live' && !(App.Player.isPreview && App.Player.isPreview()), view());

    key(K.ENTER); await wait(250);
    key(K.ENTER); await wait(450);
    chk('senal: saltar abre preview de otro canal', view() === 'live', view());
    const skippedItem = vl.getItem();
    chk('senal: el canal saltado no es el muerto',
        !!skippedItem && skippedItem.id !== 3, skippedItem ? skippedItem.name : 'n/a');
    /* Segundo OK (o PLAY) sube a pantalla completa. */
    key(K.ENTER); await wait(400);
    chk('senal: segundo OK abre pantalla completa', view() === 'player', view());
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

    // ---- Player (OK = preview, 2.º OK = completa) ----
    /* Cuenta las aperturas de stream: preview + pantalla completa del MISMO
       canal deben ser UNA conexion (la segunda llegaba a colgarse). */
    let streamOpens = 0;
    const origStreamUrl = App.Content.streamUrl;
    App.Content.streamUrl = function () { streamOpens++; return origStreamUrl.apply(App.Content, arguments); };
    key(K.ENTER);
    await wait(350);
    chk('preview opened on live grid', view() === 'live', view());
    key(K.ENTER);
    await wait(400);
    chk('player view opened', view() === 'player', view());
    App.Content.streamUrl = origStreamUrl;
    chk('pantalla completa reutiliza el stream del preview', streamOpens === 1, 'aperturas=' + streamOpens);
    chk('pantalla completa ya no es preview', !App.Player.isPreview());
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

    /* Con un preview activo, cambiar de canal cambia tambien el preview. */
    const followFrom = vl.getItem();
    key(K.ENTER); await wait(300);
    chk('seguir: preview del canal enfocado',
        App.Player.isPreview() && App.Player.getItem() && App.Player.getItem().id === followFrom.id,
        App.Player.getItem() ? App.Player.getItem().name : 'sin item');
    key(K.DOWN);
    await wait(120);
    chk('seguir: al mover el foco se corta el video anterior (un solo stream)',
        !App.Player.isPreview() || !App.Player.getItem() || App.Player.getItem().id !== followFrom.id,
        App.Player.getItem() ? App.Player.getItem().name : 'sin item');
    await wait(600);
    const followTo = vl.getItem();
    chk('seguir: el preview pasa al nuevo canal',
        followTo.id !== followFrom.id && App.Player.isPreview() &&
        !!App.Player.getItem() && App.Player.getItem().id === followTo.id,
        (App.Player.getItem() ? App.Player.getItem().name : 'sin item') + ' / foco ' + followTo.name);
    key(K.BACK); await wait(150);
    chk('seguir: atras apaga el preview y sus siguientes cambios',
        !App.Player.isPreview(), String(App.Player.isPreview()));
    key(K.DOWN); await wait(800);
    chk('seguir: sin preview, mover el foco no abre video', !App.Player.isPreview());

    /* Subir a Inicio: canales → categorías → (temas si hacía falta) → home. */
    for (let i = 0; i < 5 && view() === 'live'; i++) {
        key(K.BACK); await wait(120);
    }
    chk('back returns to home', view() === 'home', view());

    // ---- Peliculas: el mismo modelo de navegacion que el en vivo ----
    await openCard('movies'); await wait(400);
    chk('movies view mounted', view() === 'movies', view());
    barOk('movies');
    let mCatVl = q('.col--cats .col__body').__vlist;
    const mCatTxt = () => q('.col--cats').textContent;
    chk('peliculas: los generos del proveedor son temas',
        /Estrenos/.test(mCatTxt()) && /Acción y aventura/.test(mCatTxt()) &&
        /Terror y suspenso/.test(mCatTxt()) && /Comedia/.test(mCatTxt()),
        mCatTxt().replace(/\s+/g, ' ').slice(0, 90));
    chk('peliculas: sin adornos del proveedor en la columna',
        !/& ACCION/.test(mCatTxt()) && !/FHD/.test(mCatTxt()), mCatTxt().slice(0, 60));
    chk('peliculas: atajos a país, todas y carpetas',
        /Ver por país/.test(mCatTxt()) && /Todas las películas/.test(mCatTxt()) &&
        /Carpetas del proveedor/.test(mCatTxt()));
    const gridNodes = qa('.grid__item');
    chk('poster grid virtualised', gridNodes.length > 0 && gridNodes.length < 60, gridNodes.length + ' DOM posters');
    let mg = q('.col.fill .col__body').__vlist;
    const mRow = mCatVl.getItem();
    chk('peliculas: la rejilla trae el tema elegido con su conteo',
        mg.count() === mRow.count && mg.count() > 0, mg.count() + ' vs ' + mRow.count);
    chk('peliculas: el índice cuenta toda la lista sin repetir ids',
        App.Catalog.vod.countOf('') === 603, App.Catalog.vod.countOf(''));
    chk('grid is 5 columns', /width: /.test(gridNodes[0].getAttribute('style') || ''), gridNodes[0].getAttribute('style'));

    key(K.ENTER); await wait(300);
    chk('movie detail sheet opens', App.UI.Modal.isOpen());
    key(K.BACK); await wait(100);   // close modal

    /* Cambiar de carpeta ya no es una peticion de red: contesta el indice. */
    key(K.BACK); await wait(60);    // grid -> categorias
    mCatVl.jumpTo(r => r.go === 'folders'); key(K.ENTER); await wait(60);
    chk('peliculas: carpetas crudas sin adornos',
        /Volver a temas/.test(mCatTxt()) && /ACCION/.test(mCatTxt()) &&
        !/& ACCION/.test(mCatTxt()) && !/\+3Mbps/.test(mCatTxt()),
        mCatTxt().replace(/\s+/g, ' ').slice(0, 80));
    const mFolders = mCatVl.getItems().filter(r => !r.go && String(r.id).indexOf('__') !== 0);
    let mOrd = true;
    for (let i = 1; i < mFolders.length; i++) {
        if (App.Catalog._cmpChannel(mFolders[i - 1], mFolders[i]) > 0) { mOrd = false; break; }
    }
    chk('peliculas: carpetas en orden A-Z natural, «Todas» arriba',
        mOrd && mCatVl.getItems().filter(r => r.id === App.Content.ALL_ID).length === 1 &&
        mCatVl.getItems().findIndex(r => r.id === App.Content.ALL_ID) <
        mCatVl.getItems().findIndex(r => r === mFolders[0]),
        mFolders.map(r => r.name).join('|').slice(0, 90));
    const mReq = apiRequests();
    mCatVl.jumpTo(r => r.id === 'v3'); key(K.ENTER); await wait(300);
    chk('peliculas: cambiar de carpeta no vuelve a la red',
        apiRequests() === mReq, (apiRequests() - mReq) + ' peticiones nuevas');
    chk('peliculas: la carpeta trae sus peliculas',
        mg.count() === App.Catalog.vod.countOf('v3'), mg.count());
    key(K.BACK); await wait(60);
    chk('peliculas: ATRÁS vuelve a temas desde las carpetas', /Ver por país/.test(mCatTxt()));

    mCatVl.jumpTo(r => r.go === 'countries'); key(K.ENTER); await wait(60);
    chk('peliculas: por país, el idioma del proveedor es un país',
        /Latinoamérica/.test(mCatTxt()), mCatTxt().replace(/\s+/g, ' ').slice(0, 60));
    mCatVl.jumpTo(r => String(r.id).indexOf('pais:') === 0);
    const mPais = mCatVl.getItem();
    key(K.ENTER); await wait(300);
    chk('peliculas: el país carga sus peliculas', mg.count() === mPais.count,
        mg.count() + ' vs ' + mPais.count);
    key(K.BACK); await wait(60);    // -> temas

    /* El tema mezcla carpetas: la misma pelicula en dos carpetas sale una vez. */
    mCatVl.jumpTo(r => r.id === 'fam:accion'); key(K.ENTER); await wait(300);
    chk('peliculas: el tema mezcla sus carpetas',
        mg.count() === App.Catalog.vod.countOfView('fam:accion'), mg.count());
    chk('peliculas: la misma pelicula en dos carpetas sale una vez',
        mg.getItems().filter(r => r.id === 1001).length === 1,
        mg.getItems().filter(r => r.id === 1001).length);

    /* OK en una categoria deja el foco en la rejilla: para elegir otra
       categoria hay que volver a la columna con ATRAS. */
    key(K.BACK); await wait(60);    // rejilla -> categorias
    mCatVl.jumpTo(r => r.id === App.Content.ALL_ID); key(K.ENTER); await wait(300);
    chk('peliculas: «Todas» no repite el mismo id', mg.count() === 603, mg.count());
    chk('peliculas: dos cortes con el mismo nombre se muestran los dos',
        mg.getItems().filter(r => r.name === 'Film Repetida').length === 2,
        mg.getItems().filter(r => r.name === 'Film Repetida').length);

    /* ---- FILTROS EN PELÍCULAS ----
       El panel es el mismo de series, pero aqui lo que separa la lista es la
       calidad: «ESTRENOS 2026 FHD» y «P+ COMEDIA HD» entran en los mismos
       temas y antes la unica salida era escribir en el mando. */
    const mTotal = mg.count();
    const mGrp = App.Catalog.vod.facets(mg.getItems())[0];
    chk('filtros (películas): el grupo que da la lista es la calidad, con dos valores',
        mGrp && mGrp.id === 'calidad' && mGrp.values.length === 2,
        mGrp ? mGrp.values.map(v => v.label + ':' + v.count).join(',') : 'sin grupo');
    const mVal = mGrp.values[0];
    App.Nav.focus(abBtn('Filtrar')); key(K.ENTER); await wait(80);
    chk('filtros (películas): la barra abre el panel sobre la rejilla, con «Todas» delante',
        view() === 'movies' && !q('.fsheet').classList.contains('hidden') &&
        qa('.fchip').length === 3 && App.Nav.get().textContent === 'Todas',
        qa('.fchip').length + ' chips @' + App.Nav.get().textContent);
    chk('filtros (películas): sin elegir nada, el panel dice el total de la vista',
        q('.fsheet__count').textContent === mTotal + ' de ' + mTotal + ' películas',
        q('.fsheet__count').textContent);
    key(K.RIGHT); await wait(30);
    chk('filtros (películas): ▶ mueve al valor mas usado primero',
        App.Nav.get().textContent.indexOf(mVal.label) === 0, App.Nav.get().textContent);
    key(K.ENTER); await wait(150);
    chk('filtros (películas): OK estrecha la rejilla al instante',
        mg.count() === mVal.count, mg.count() + ' frente a ' + mVal.count);
    chk('filtros (películas): lo que queda es justo la calidad elegida',
        mg.getItems().every(r => (App.Catalog.vod.facetOf(r.categoryId) || {}).calidad === mVal.id),
        mg.getItems().slice(0, 3).map(r => r.name).join(','));
    chk('filtros (películas): el conteo del panel coincide con la rejilla',
        q('.fsheet__count').textContent === mVal.count + ' de ' + mTotal + ' películas',
        q('.fsheet__count').textContent);
    chk('filtros (películas): el título avisa del filtro y del resto de la lista',
        sHeadTxt().indexOf(mVal.label) !== -1 && /\d+ \/ \d+\)/.test(sHeadTxt()),
        sHeadTxt().replace(/\s+/g, ' '));
    key(K.BACK); await wait(150);
    chk('filtros (películas): ATRÁS cierra el panel, deja la rejilla estrecha y el foco vuelve',
        q('.fsheet').classList.contains('hidden') && mg.count() === mVal.count &&
        App.Nav.get() === q('.col.fill .col__body'), mg.count() + '');
    chk('filtros (películas): la elección sobrevive en el almacenamiento',
        App.Storage.get('movies.facets', {}).calidad === mVal.id,
        JSON.stringify(App.Storage.get('movies.facets', {})));
    App.Nav.focus(abBtn('Filtrar')); key(K.ENTER); await wait(80);
    chk('filtros (películas): al reabrir cae en el chip ya elegido',
        App.Nav.get().textContent.indexOf(mVal.label) === 0 &&
        App.Nav.get().classList.contains('is-on'), App.Nav.get().textContent);
    key(K.BLUE); await wait(150);
    chk('filtros (películas): AZUL limpia el panel, devuelve la lista entera y deja «Todas»',
        mg.count() === mTotal && noFacetOn(),
        mg.count() + ' | ' + [...qa('.fchip.is-on')].map(el => el.textContent).join(','));
    key(K.BACK); await wait(150);
    chk('filtros (películas): tras limpiar, el título vuelve a no prometer nada',
        sHeadTxt().indexOf(mVal.label) === -1 && q('.fsheet').classList.contains('hidden'),
        sHeadTxt().replace(/\s+/g, ' '));
    mg.jumpTo(r => r.name === 'Film 1'); await wait(30);

    /* ---- La barra se pinta sola cuando cambia la lista ----
       Mientras se recorren las categorias el foco no se mueve, y la barra
       vive abajo todo el tiempo: si «Filtrar» se queda atenuado hasta que el
       usuario entra en la barra, la pantalla parece sin filtros (m08). */
    const mDim = () => abBtn('Filtrar').classList.contains('is-disabled');
    key(K.BACK); await wait(60);                        // rejilla -> categorias
    chk('peliculas: «Filtrar» se ve vivo donde la lista da de donde elegir',
        !mDim() && App.Nav.get() === q('.col--cats .col__body'),
        abBtn('Filtrar').className);
    mCatVl.jumpTo(r => /Terror/.test(r.name)); await wait(360);
    chk('peliculas: cambiar de categoria atenúa «Filtrar» sin mover el foco',
        mDim() && App.Nav.get() === q('.col--cats .col__body') &&
        !App.UI.Filters.isOpen(), abBtn('Filtrar').className);
    App.Nav.focus(abBtn('Filtrar')); key(K.ENTER); await wait(60);
    const mLastToast = () => {
        const t = [...window.document.querySelectorAll('.toast')];
        return t.length ? t[t.length - 1].textContent : 'sin aviso';
    };
    chk('peliculas: OK sobre «Filtrar» atenuado explica el por que, no se queda mudo',
        /de donde filtrar/.test(mLastToast()), mLastToast());
    mCatVl.jumpTo(r => r.id === App.Content.ALL_ID); await wait(360);
    chk('peliculas: volver a una lista con facetas lo despierta otra vez',
        !mDim() && mg.count() === 603, abBtn('Filtrar').className + ' | ' + mg.count());
    App.Nav.focus(q('.col.fill .col__body'));
    mg.jumpTo(r => r.name === 'Film 1'); await wait(30);

    /* Carril A-Z: ▲ ▼ eligen letra, OK salta a la primera de esa letra. */
    const mAzTxt = () => (App.Nav.get() ? App.Nav.get().textContent : 'sin foco');
    const mRail = qa('.azrail__chip');
    chk('peliculas: el carril A-Z aparece con las letras de la lista',
        mRail.length === 2 && !q('.azrail').classList.contains('hidden'),
        mRail.length + ' letras');
    App.Nav.focus(mRail[1]);
    chk('peliculas: ▲ pasa a la letra anterior', (key(K.UP), mAzTxt() === 'E'), mAzTxt());
    chk('peliculas: ▼ pasa a la siguiente letra', (key(K.DOWN), mAzTxt() === 'F'), mAzTxt());
    key(K.ENTER); await wait(120);
    chk('peliculas: OK salta a la primera pelicula de esa letra',
        mg.getItem().name === 'Film 1' && !q('.azrail').classList.contains('hidden') &&
        App.Nav.get() === q('.col.fill .col__body'),
        mg.getItem().name + ' @' + mg.getIndex());

    /* Rejilla vacia (favoritas sin peliculas): las flechas deben seguir
       sacando de la rejilla (barra / buscador). Antes se yutian sin llamar
       a onEdge y la pantalla parecia muerta (teclas muertas en Chromecast). */
    key(K.BACK); await wait(60);    // grid -> categorias
    mCatVl.jumpTo(r => r.id === App.Content.FAV_ID); key(K.ENTER); await wait(200);
    chk('peliculas: favoritas sin películas deja la rejilla vacía', mg.count() === 0, mg.count());
    key(K.ENTER); await wait(60);
    chk('peliculas: OK en rejilla vacía no abre nada ni escapa',
        !App.UI.Modal.isOpen() && App.Nav.get() === q('.col.fill .col__body'));
    key(K.DOWN); await wait(60);
    chk('peliculas: rejilla vacía ▼ abre la barra de acciones', App.UI.ActionBar.isFocused());
    key(K.UP); await wait(60);
    chk('peliculas: ▲ de la barra vuelve a la rejilla', App.Nav.get() === q('.col.fill .col__body'));
    key(K.UP); await wait(60);
    chk('peliculas: rejilla vacía ▲ sube al buscador',
        App.Nav.get() !== q('.col.fill .col__body') && !App.UI.ActionBar.isFocused());
    App.Nav.focus(q('.col.fill .col__body'));
    key(K.BACK); await wait(60);    // grid -> categorias
    mCatVl.jumpTo(r => r.id === App.Content.ALL_ID); key(K.ENTER); await wait(200);

    key(K.BACK); await wait(60);    // grid -> categorias
    key(K.BACK); await wait(300);   // -> home
    chk('back to home from movies', view() === 'home', view());

    /* «Seguir viendo»: lo ultimo visto, resuelto contra el indice. */
    App.History.push({ key: 'movie:1005', type: 'movie', id: 1005, name: 'Film 5' });
    await openCard('movies'); await wait(400);
    /* La vista se remontó: las listas virtuales anteriores quedaron destruidas. */
    mCatVl = q('.col--cats .col__body').__vlist;
    mg = q('.col.fill .col__body').__vlist;
    chk('peliculas: Seguir viendo aparece con historial', /Seguir viendo/.test(mCatTxt()));
    key(K.BACK); await wait(60);    // rejilla -> categorias
    mCatVl.jumpTo(r => r.id === '__resume__'); key(K.ENTER); await wait(200);
    chk('peliculas: Seguir viendo trae la pelicula vista',
        mg.count() === 1 && mg.getItem().id === 1005, mg.count() + ' posters');
    await goHome();

    // ---- Series: el mismo modelo de navegacion que el en vivo ----
    await openCard('series'); await wait(400);
    chk('series view mounted', view() === 'series', view());
    barOk('series');
    let sCatVl = q('.col--cats .col__body').__vlist;
    const sCatTxt = () => q('.col--cats').textContent;
    chk('series: formato y plataforma como temas',
        /Novelas y doramas/.test(sCatTxt()) && /Animación y anime/.test(sCatTxt()) &&
        /Por plataforma/.test(sCatTxt()), sCatTxt().replace(/\s+/g, ' ').slice(0, 90));
    chk('series: atajos a todas y carpetas',
        /Todas las series/.test(sCatTxt()) && /Carpetas del proveedor/.test(sCatTxt()));
    let sg = q('.col.fill .col__body').__vlist;
    /* El tema que abre por defecto es el primero A-Z (antes era el primero
       de la tabla): la prueba fija el suyo para no depender de ese orden. */
    key(K.BACK); await wait(60);    // rejilla -> categorias
    sCatVl.jumpTo(r => r.id === 'fam:novelas'); key(K.ENTER); await wait(300);
    const sRow = sCatVl.getItem();
    chk('series: la rejilla trae el tema elegido con su conteo',
        sg.count() === sRow.count && sg.count() > 0, sg.count() + ' vs ' + sRow.count);

    key(K.ENTER);
    await wait(700);
    chk('seriesDetail mounted', view() === 'seriesDetail', view());
    chk('season chips built', qa('.season-chip').length === 2, qa('.season-chip').length);
    chk('episodes listed', q('.sdet__eps .list__item') !== null);
    barOk('seriesDetail');
    chk('series meta shown', /2 temporadas .* 22 episodios/.test(q('.sdet__meta').textContent), q('.sdet__meta').textContent);

    /* ---- Reproductor de un episodio: reintento, intro y siguiente ----
       En jsdom no hay Media3 ni AVPlay, asi que el controlador real no puede
       reproducir y la caja de error ES la respuesta correcta. Despues de
       comprobarla mandamos los mismos eventos que manda el controlador: ese
       es el contrato que la vista consume en la TV. */
    key(K.ENTER); await wait(600);
    chk('un episodio abre el reproductor', view() === 'player', view());
    chk('el OSD dice serie y episodio',
        /Dizi 1/.test(q('.osd__name').textContent) && /S01B1/.test(q('.osd__name').textContent),
        q('.osd__name').textContent);
    chk('el OSD dice temporada y episodio',
        /TEMPORADA\s+1/.test(q('.osd__num').textContent) && /EPISODIO\s+1/.test(q('.osd__num').textContent),
        q('.osd__num').textContent);

    /* jsdom no reproduce de verdad, asi que el motor se queda preparando:
       comprobamos ese aviso real y despues el error del contrato. */
    chk('mientras prepara se ve el aviso de apertura',
        !!q('.pstate__load') && /Abriendo transmisión/.test(q('.pstate__load').textContent),
        q('.pstate__load') ? q('.pstate__load').textContent.trim() : 'sin aviso');

    const noiseBefore = errors.length;
    App.Bus.emit('player:error', {
        code: App.ERR.PLAYER,
        message: App.AppError.MESSAGES.NETWORK,
        detail: 'synthetic offline'
    });
    await wait(80);
    chk('el fallo del reproductor queda en el registro de la app',
        errors.length === noiseBefore + 1 && /fallo de reproducción/.test(errors[errors.length - 1]),
        errors[errors.length - 1]);
    errors.splice(noiseBefore, 1);   /* fallo inyectado a proposito: no es ruido */
    chk('el error del controlador se explica en pantalla',
        !!q('.pstate__box') && /No se pudo abrir el canal/.test(q('.pstate__title').textContent) &&
        /Dizi 1/.test(q('.pstate__msg').textContent) && /synthetic offline/.test(q('.pstate__msg').textContent),
        q('.pstate__title') ? q('.pstate__title').textContent : 'sin caja');
    const errBtns = [].map.call(qa('.pstate__btns .btn'), b => b.textContent.trim());
    chk('el error ofrece reintentar, siguiente y volver',
        errBtns.join(' | ') === 'Reintentar | Siguiente episodio | Volver a la lista',
        errBtns.join(' | '));

    let retries = 0;
    const realRetry = App.Player.retry;
    App.Player.retry = function () { retries++; };
    key(K.ENTER); await wait(80);
    chk('OK en Reintentar reintenta sin salir del reproductor',
        retries === 1 && view() === 'player', 'reintentos=' + retries);
    App.Player.retry = realRetry;

    /* Con el episodio cargado de verdad (el controlador ya tiene el item),
       el menú de subtítulos tiene que decir que falta configurar el servicio
       en vez de fingir que descarga. */
    /* Menú de subtítulos con el servicio sin configurar: tiene que decir qué
       falta, no fingir que descarga. */
    key(K.YELLOW); await wait(120);
    const subModal = qm('.modal');
    chk('AMARILLO abre el menú de subtítulos',
        App.UI.Modal.isOpen() && /Subtítulos/.test(subModal.textContent),
        subModal.textContent.replace(/\s+/g, ' ').slice(0, 50));
    chk('el menú avisa que falta configurar el servicio',
        /Descargar subtítulos de internet/.test(subModal.textContent) &&
        /FALTA CONFIGURAR/.test(subModal.textContent));
    App.UI.Modal.onKey(K.DOWN); App.UI.Modal.onKey(K.ENTER); await wait(150);
    chk('pedir la descarga sin clave explica cómo configurarla',
        App.UI.Modal.isOpen() && /no está configurado/.test(qm('.modal').textContent),
        App.UI.Modal.isOpen() ? qm('.modal').textContent.replace(/\s+/g, ' ').slice(0, 60) : 'sin modal');
    App.UI.Modal.onKey(K.ENTER); await wait(120);


    /* El contexto real lo dejo el controlador al abrir el episodio. */
    const eps = App.Player.getContext().items.slice();
    const ep1 = eps[0], epAfterSeason = eps[11];
    chk('el contexto del reproductor trae los 22 episodios', eps.length === 22, eps.length);

    const realPlay = App.Player.play;
    const realSeek = App.Player.seekTo;
    const realCanSeek = App.Player.canSeek;
    const realPlayNext = App.Player.playNext;
    const seeks = [];
    let nextPlays = 0;
    App.Player.play = function () { return Promise.resolve(true); };
    App.Player.seekTo = function (ms) { seeks.push(ms); };
    App.Player.canSeek = function () { return true; };
    App.Player.playNext = function () { nextPlays++; };

    App.Router.replace('player', {
        item: ep1, context: { items: [ep1, eps[1]], index: 0 }, returnTo: 'seriesDetail'
    });
    await wait(300);
    chk('la vista se reabre con el mismo episodio',
        view() === 'player' && /S01B1/.test(q('.osd__name').textContent), q('.osd__name').textContent);

    App.Bus.emit('player:state', { state: App.Player.STATE.PLAYING, item: ep1 });
    App.Bus.emit('player:time', { position: 20000, duration: 2700000 });
    await wait(80);
    chk('entre los 5 s y el corte aparece «Saltar intro»',
        q('.introskip').classList.contains('is-visible'));

    key(K.ENTER); await wait(80);
    chk('OK en «Saltar intro» salta al segundo configurado',
        seeks.length === 1 && seeks[0] === 90000 && !q('.introskip').classList.contains('is-visible'),
        'seeks=' + seeks.join(','));

    App.Bus.emit('player:time', { position: 2695000, duration: 2700000 });
    await wait(80);
    chk('a 5 s del final aparece el siguiente episodio',
        q('.nextup').classList.contains('is-visible') && /5 segundos/.test(q('.nextup').textContent),
        q('.nextup').textContent.replace(/\s+/g, ' ').slice(0, 80));
    chk('tarjeta siguiente episodio incluye barra visual de cuenta regresiva',
        !!q('.nextup__bar-fill'));
    App.Bus.emit('player:time', { position: 2693000, duration: 2700000 });
    chk('la cuenta atras baja con el tiempo real',
        /7 segundos/.test(q('.nextup__cd').textContent), q('.nextup__cd').textContent);

    key(K.ENTER); await wait(80);
    chk('OK en la tarjeta empieza el siguiente episodio',
        nextPlays === 1 && !q('.nextup').classList.contains('is-visible'), 'playNext=' + nextPlays);

    App.Bus.emit('player:complete', { hasNext: true, item: ep1 });
    await wait(80);
    chk('al terminar, con autoNext, pasa solo al siguiente', nextPlays === 2, 'playNext=' + nextPlays);

    /* Cambio de temporada: no se cruza sin permiso. El contexto se fija con
       el controlador real; la reproduccion se corta enseguida para que sus
       eventos tardios queden descartados por generacion. */
    realPlay.call(App.Player, epAfterSeason, { context: { items: eps, index: 11 }, resume: false });
    App.Player.stop();

    App.Router.replace('player', {
        item: epAfterSeason, context: { items: eps, index: 11 }, returnTo: 'seriesDetail'
    });
    await wait(300);
    App.Bus.emit('player:state', { state: App.Player.STATE.PLAYING, item: epAfterSeason });
    App.Bus.emit('player:complete', { hasNext: true, item: epAfterSeason });
    await wait(80);
    chk('cruzar de temporada pregunta antes de seguir',
        q('.nextup').classList.contains('is-visible') &&
        /Temporada\s+1 terminó/.test(q('.nextup').textContent) &&
        /OK: Sí/.test(q('.nextup').textContent),
        q('.nextup').textContent.replace(/\s+/g, ' ').slice(0, 110));
    chk('nada se reproduce sin confirmar', nextPlays === 2, 'playNext=' + nextPlays);

    key(K.BACK); await wait(120);
    chk('RETURN cierra la tarjeta sin salir del reproductor',
        view() === 'player' && !q('.nextup').classList.contains('is-visible'));

    App.Player.play = realPlay;
    App.Player.seekTo = realSeek;
    App.Player.canSeek = realCanSeek;
    App.Player.playNext = realPlayNext;

    for (let i = 0; i < 3 && view() === 'player'; i++) { key(K.BACK); await wait(200); }
    chk('salir del reproductor devuelve al detalle de la serie', view() === 'seriesDetail', view());

    key(K.BACK); await wait(100);   // episodes -> season row
    key(K.BACK); await wait(300);   // -> series
    chk('back to series list', view() === 'series', view());
    chk('focus restored after back', !!App.Nav.get() && q('[data-view="series"]').contains(App.Nav.get()),
        App.Nav.get() ? App.Nav.get().className : 'null');
    key(K.BACK); await wait(100);   // grid -> categories
    key(K.BACK); await wait(300);   // -> home
    chk('back to home from series', view() === 'home', view());

    /* ---- Series: carpetas, mezcla por plataforma, A-Z y seguir viendo ---- */
    await openCard('series'); await wait(400);
    /* La vista se remontó: hay que tomar las listas virtuales nuevas. */
    sCatVl = q('.col--cats .col__body').__vlist;
    sg = q('.col.fill .col__body').__vlist;
    key(K.BACK); await wait(60);    // rejilla -> categorias
    sCatVl.jumpTo(r => r.go === 'folders'); key(K.ENTER); await wait(60);
    chk('series: carpetas crudas con sus nombres limpios',
        /Volver a temas/.test(sCatTxt()) && /NETFLIX/.test(sCatTxt()) &&
        /NOVELAS TURCAS/.test(sCatTxt()), sCatTxt().replace(/\s+/g, ' ').slice(0, 80));
    const sFolders = sCatVl.getItems().filter(r => !r.go && String(r.id).indexOf('__') !== 0);
    let sOrd = true;
    for (let i = 1; i < sFolders.length; i++) {
        if (App.Catalog._cmpChannel(sFolders[i - 1], sFolders[i]) > 0) { sOrd = false; break; }
    }
    chk('series: carpetas en orden A-Z natural, no el del servidor', sOrd,
        sFolders.map(r => r.name).join('|').slice(0, 90));
    const sReq = apiRequests();
    sCatVl.jumpTo(r => r.id === 's3'); key(K.ENTER); await wait(300);
    chk('series: cambiar de carpeta no vuelve a la red',
        apiRequests() === sReq, (apiRequests() - sReq) + ' peticiones nuevas');
    chk('series: la carpeta trae sus series',
        sg.count() === App.Catalog.series.countOf('s3'), sg.count());
    key(K.BACK); await wait(60);
    chk('series: ATRÁS vuelve a temas desde las carpetas', /Todas las series/.test(sCatTxt()));

    sCatVl.jumpTo(r => r.id === 'fam:plataforma'); key(K.ENTER); await wait(300);
    chk('series: la plataforma mezcla sus carpetas',
        sg.count() === App.Catalog.series.countOfView('fam:plataforma'), sg.count());
    chk('series: la misma serie en dos carpetas sale una vez',
        sg.getItems().filter(r => r.id === 2001).length === 1,
        sg.getItems().filter(r => r.id === 2001).length);

    /* ---- FILTROS POR FACETAS ----
       La queja del dueño: «Por plataforma» mezcla Netflix y HBO y antes no
       habia forma de separarlos sin teclado. Se abre desde la barra, se
       elige con flechas y el conteo tiene que decir la verdad. */
    const sTotal = sg.count();
    const sPlat = App.Catalog.series.facets(sg.getItems())[0];
    chk('filtros: la vista por plataforma ofrece su grupo, con dos valores',
        sPlat && sPlat.id === 'plataforma' && sPlat.values.length === 2,
        sPlat ? sPlat.values.map(v => v.label + ':' + v.count).join(',') : 'sin grupo');
    const sNf = sPlat.values[0];
    App.Nav.focus(abBtn('Filtrar')); key(K.ENTER); await wait(80);
    chk('filtros: la barra abre el panel sobre la rejilla, con «Todas» delante',
        view() === 'series' && !q('.fsheet').classList.contains('hidden') &&
        qa('.fchip').length === 3 && App.Nav.get().textContent === 'Todas',
        qa('.fchip').length + ' chips @' + App.Nav.get().textContent);
    chk('filtros: sin elegir nada, el panel dice el total de la vista',
        q('.fsheet__count').textContent === sTotal + ' de ' + sTotal + ' series',
        q('.fsheet__count').textContent);
    key(K.RIGHT); await wait(30);
    chk('filtros: ▶ mueve al valor mas usado primero',
        App.Nav.get().textContent.indexOf(sNf.label) === 0, App.Nav.get().textContent);
    key(K.ENTER); await wait(150);
    chk('filtros: OK estrecha la rejilla al instante',
        sg.count() === sNf.count, sg.count() + ' frente a ' + sNf.count);
    chk('filtros: el conteo del panel coincide con la rejilla',
        q('.fsheet__count').textContent === sNf.count + ' de ' + sTotal + ' series',
        q('.fsheet__count').textContent);
    chk('filtros: el chip elegido se ve encendido',
        App.Nav.get().classList.contains('is-on'), App.Nav.get().textContent);
    chk('filtros: el titulo avisa del filtro y del resto de la carpeta',
        sHeadTxt().indexOf(sNf.label) !== -1 && /\d+ \/ \d+\)/.test(sHeadTxt()),
        sHeadTxt().replace(/\s+/g, ' '));
    key(K.DOWN); await wait(30);
    chk('filtros: ▼ no saca del panel cuando abajo no hay otra fila',
        App.Nav.get().classList.contains('fchip'), App.Nav.get().className);
    key(K.BACK); await wait(150);
    chk('filtros: ATRÁS cierra el panel, deja la rejilla estrecha y el foco vuelve',
        q('.fsheet').classList.contains('hidden') && sg.count() === sNf.count &&
        App.Nav.get() === q('.col.fill .col__body'), sg.count() + '');
    chk('filtros: la eleccion sobrevive en el almacenamiento',
        App.Storage.get('series.facets', {}).plataforma === sNf.id,
        JSON.stringify(App.Storage.get('series.facets', {})));
    App.Nav.focus(abBtn('Filtrar')); key(K.ENTER); await wait(80);
    chk('filtros: al reabrir cae en el chip ya elegido',
        App.Nav.get().textContent.indexOf(sNf.label) === 0 &&
        App.Nav.get().classList.contains('is-on'), App.Nav.get().textContent);
    key(K.BLUE); await wait(150);
    chk('filtros: AZUL limpia el panel, devuelve la lista entera y deja «Todas»',
        sg.count() === sTotal && noFacetOn(),
        sg.count() + ' | ' + [...qa('.fchip.is-on')].map(el => el.textContent).join(','));
    key(K.BACK); await wait(150);
    chk('filtros: tras limpiar, el titulo vuelve a no prometer nada',
        sHeadTxt().indexOf(sNf.label) === -1 && q('.fsheet').classList.contains('hidden'),
        sHeadTxt().replace(/\s+/g, ' '));

    /* Una eleccion que no existe en la lista que se abre siguiente no puede
       dejar la pantalla vacia: se quita sola (panel ya cerrado). */
    App.Nav.focus(abBtn('Filtrar')); key(K.ENTER); await wait(80);
    key(K.RIGHT); key(K.ENTER); await wait(120);
    key(K.BACK); await wait(150);
    chk('filtros: la eleccion vuelve a estar puesta (Netflix)',
        sg.count() === sNf.count, sg.count() + '');
    key(K.BACK); await wait(60);                     // rejilla -> categorias
    sCatVl.jumpTo(r => r.go === 'folders'); key(K.ENTER); await wait(60);
    sCatVl.jumpTo(r => r.id === 's3'); key(K.ENTER); await wait(300);
    chk('filtros: una carpeta sin esa plataforma no se queda vacia',
        sg.count() === App.Catalog.series.countOf('s3') &&
        sHeadTxt().indexOf(sNf.label) === -1,
        sg.count() + ' | ' + sHeadTxt().replace(/\s+/g, ' '));
    chk('filtros: una carpeta sin plataformas no ofrece grupo que elegir',
        App.Catalog.series.facets(sg.getItems()).length === 0,
        JSON.stringify(App.Catalog.series.facets(sg.getItems()).map(g => g.id)));

    /* La eleccion sigue viva al volver donde si existe, y se puede quitar
       desde el panel: no hay que saber donde estaba el boton. */
    /* (c) La eleccion que no existe en la lista nueva no persigue al usuario:
           al volver a «Por plataforma» se ve la vista entera, y elegir de
           nuevo vuelve a estrechar. */
    key(K.BACK); await wait(60);
    sCatVl.jumpTo(r => r.id === 'fam:plataforma'); key(K.ENTER); await wait(300);
    chk('filtros: la eleccion imposible no persigue a la vista siguiente',
        sg.count() === sTotal, sg.count() + '');
    App.Nav.focus(abBtn('Filtrar')); key(K.ENTER); await wait(80);
    key(K.RIGHT); key(K.ENTER); await wait(120);
    key(K.BLUE); key(K.BACK); await wait(150);
    chk('filtros: se puede volver a elegir y limpiar desde el panel',
        sg.count() === sTotal && noFacetOn(), sg.count() + '');

    key(K.BACK); await wait(60);    // rejilla -> categorias
    sCatVl.jumpTo(r => r.id === App.Content.ALL_ID); key(K.ENTER); await wait(300);
    chk('series: «Todas» no repite el mismo id', sg.count() === 123, sg.count());
    chk('series: dos series con el mismo nombre se muestran las dos',
        sg.getItems().filter(r => r.name === 'Dizi Repetida').length === 2,
        sg.getItems().filter(r => r.name === 'Dizi Repetida').length);

    const sRail = qa('.azrail__chip');
    chk('series: el carril A-Z aparece con las letras de la lista',
        sRail.length === 2 && !q('.azrail').classList.contains('hidden'),
        sRail.length + ' letras');
    const sAzTxt = () => (App.Nav.get() ? App.Nav.get().textContent : 'sin foco');
    App.Nav.focus(sRail[1]);
    chk('series: ▲ pasa a la letra anterior', (key(K.UP), sAzTxt() === 'A'), sAzTxt());
    chk('series: ▼ pasa a la siguiente letra', (key(K.DOWN), sAzTxt() === 'D'), sAzTxt());
    key(K.ENTER); await wait(120);
    chk('series: OK salta a la primera serie de esa letra',
        sg.getItem().name === 'Dizi 1' && App.Nav.get() === q('.col.fill .col__body'),
        sg.getItem().name + ' @' + sg.getIndex());
    chk('series: las carpetas dicen cuántas series tienen',
        [...qa('.cat__count')].some(el => el.textContent.trim() === '123'),
        [...qa('.cat__count')].map(el => el.textContent.trim()).join(','));
    await goHome();

    /* «Seguir viendo» en series: una fila por SERIE, no por capitulo. */
    App.History.push({ key: 'episode:30001', type: 'episode', id: 30001, name: 'S01B1',
                       seriesId: '2001', seriesName: 'Dizi 1' });
    App.History.push({ key: 'episode:30002', type: 'episode', id: 30002, name: 'S01B2',
                       seriesId: '2001', seriesName: 'Dizi 1' });
    await openCard('series'); await wait(400);
    sCatVl = q('.col--cats .col__body').__vlist;
    sg = q('.col.fill .col__body').__vlist;
    chk('series: Seguir viendo aparece con historial', /Seguir viendo/.test(sCatTxt()));
    key(K.BACK); await wait(60);    // rejilla -> categorias
    sCatVl.jumpTo(r => r.id === '__resume__');
    chk('series: Seguir viendo cuenta series, no episodios',
        sCatVl.getItem().count === 1, sCatVl.getItem().count);
    key(K.ENTER); await wait(200);
    chk('series: Seguir viendo trae la serie del ultimo capitulo',
        sg.count() === 1 && sg.getItem().id === 2001, sg.count() + ' posters');
    await goHome();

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

    /* ---- SIN ESCRIBIR NADA ----
       La queja del dueno: «buscar solo redirecciona a un searchbox». Entrar a
       Buscar ya no deja la pantalla vacia: se recorre el alcance elegido, A-Z,
       con las facetas y la tira de letras a un boton de distancia. */
    const bv = q('.search__results .col__body').__vlist;
    await wait(400);
    const norm = t => App.Utils.normalize(String(t && t.name || ''));
    const bHead = () => q('.search__results .col__head').textContent.replace(/\s+/g, ' ');
    chk('search: entrar sin escribir muestra el catalogo, no un cuadro vacio',
        bv.count() > 0 && /^EXPLORAR \(\d+\)$/.test(bHead()), bHead());
    /* Orden natural de verdad: «Anime 80» antes que «Anime 120». La prueba
       compara contra el propio criterio del indice, no contra un <= de texto,
       que es justo lo que un mando de TV no puede corregir. */
    const bNames = bv.getItems().map(r => r.name).join('\u0001');
    const bReshuffled = App.Catalog.sortByName(bv.getItems().slice().reverse());
    chk('search: el catalogo recorrido viene ordenado A-Z natural',
        bReshuffled.map(r => r.name).join('\u0001') === bNames,
        bv.getItems().slice(0, 4).map(r => r.name).join(' | '));
    chk('search: sin consulta se mezclan las tres secciones',
        new Set(bv.getItems().map(r => r.type)).size >= 2,
        [...new Set(bv.getItems().map(r => r.type))].join(','));
    chk('search: sin escribir una letra ya hay de donde filtrar',
        !abBtn('Filtrar').classList.contains('is-disabled'), bHead());
    App.Nav.focus(abBtn('Filtrar')); key(K.ENTER); await wait(80);
    chk('search: el panel ofrece las facetas del catalogo completo',
        !q('.fsheet').classList.contains('hidden') &&
        /\d+ de \d+ elementos/.test(q('.fsheet__count').textContent),
        q('.fsheet__count') ? q('.fsheet__count').textContent : 'sin contador');
    const bTotal = bv.count();
    const bChip = [...qa('.fchip')].find(el => /\((\d+)\)/.test(el.textContent) &&
                                              el.getAttribute('data-value'));
    const bN = bChip ? Number((bChip.textContent.match(/\((\d+)\)/) || [])[1]) : -1;
    App.Nav.focus(bChip); key(K.ENTER); await wait(150);
    chk('search: elegir una faceta estrecha lo recorrido sin borrar el resto',
        bv.count() === bN && bN > 0 &&
        new RegExp('\\(' + bN + ' de ' + bTotal + '\\)').test(bHead()),
        bHead() + ' | chip ' + bN);
    key(K.BLUE); await wait(150);
    chk('search: AZUL devuelve el catalogo completo',
        bv.count() === bTotal && /^EXPLORAR \(\d+\)$/.test(bHead()), bHead());
    key(K.BACK); await wait(150);

    /* ⚙ Filtrar tambien se alcanza desde arriba. La barra vive al pie de la
       lista, y en el catalogo completo ese pie esta a cien mil pulsaciones de
       ▼: el chip de la fila de alcances es la puerta que siempre queda cerca. */
    const sChip = [...qa('.scope-chip--action')][0];
    const selScope = () => [...qa('.scope-chip')].filter(el => el.classList.contains('is-selected'))
                            .map(el => el.textContent.trim()).join(',');
    const scopeAntes = selScope();
    chk('search: «⚙ Filtrar» vive en la fila de alcances, a un ▶ de cualquier fila',
        !!sChip && sChip.textContent.trim() === '⚙ Filtrar' &&
        sChip.classList.contains('is-disabled') === abBtn('Filtrar').classList.contains('is-disabled'),
        sChip ? sChip.textContent.trim() + ' | ' + sChip.className : 'sin chip');
    App.Nav.focus(sChip); key(K.ENTER); await wait(120);
    chk('search: OK sobre el chip abre los mismos filtros que la barra',
        !q('.fsheet').classList.contains('hidden') &&
        /\d+ de \d+ elementos/.test(q('.fsheet__count').textContent),
        q('.fsheet__count') ? q('.fsheet__count').textContent : 'sin contador');
    chk('search: abrir los filtros desde el chip no cambia el alcance elegido',
        selScope() === scopeAntes && scopeAntes === 'Todos', scopeAntes);
    key(K.BLUE); await wait(150);
    key(K.BACK); await wait(150);

    /* ---- EL NUMERO DEL CHIP ES UNA PROMESA ----
       «Netflix (N)」 tiene que dejar N elementos. Cuando la seccion sin
       elementos devolvia el indice entero, el chip contaba peliculas y series
       que no estaban delante y la lista quedaba mas corta de lo que decia. */
    const movieChip = [...qa('.scope-chip')][2];
    App.Nav.focus(movieChip); key(K.ENTER); await wait(300);
    const scopeTot = bv.count();
    const soloPeliculas = bv.getItems().length > 0 &&
                          bv.getItems().every(r => r.type === 'movie');
    App.Nav.focus(sChip); key(K.ENTER); await wait(120);
    const cChip = [...qa('.fchip')].find(el => el.getAttribute('data-value') &&
                                               /\((\d+)\)/.test(el.textContent));
    const cN = cChip ? Number((cChip.textContent.match(/\((\d+)\)/) || [])[1]) : -1;
    if (cChip) { App.Nav.focus(cChip); key(K.ENTER); await wait(150); }
    chk('search: en un alcance el chip promete la cantidad que de verdad deja el filtro',
        soloPeliculas && cN > 0 && cN <= scopeTot && bv.count() === cN,
        'chip ' + cN + ' | quedaron ' + bv.count() + ' | alcance ' + scopeTot);
    if (cChip) { key(K.BLUE); await wait(150); }
    key(K.BACK); await wait(150);
    App.Nav.focus([...qa('.scope-chip')][0]); key(K.ENTER); await wait(300);

    /* Cero elementos delante no son «toda la lista». Una carpeta vacia heredaba
       los conteos del indice entero: ofrecia filtros imposibles de cumplir y el
       aviso de «aun no hay nada en la lista que filtrar» no se veia nunca. */
    const fillMovies = App.Catalog.vod.itemsOf('');
    chk('facet: una lista vacia no hereda los conteos del indice entero',
        fillMovies.length > 0 &&
        App.Catalog.vod.facets([]).length === 0 &&
        App.Catalog.series.facets([]).length === 0 &&
        App.Catalog.facets([]).length === 0 &&
        App.Catalog.vod.facets(fillMovies).length > 0,
        'vacia ' + App.Catalog.vod.facets([]).length + ' | llena ' +
        App.Catalog.vod.facets(fillMovies).length + ' | ' + fillMovies.length + ' titulos');

    /* La tira A-Z: con miles de filas, bajar con ▼ no es navegar. */
    const azChips = [...qa('.azrail__chip')];
    const bLetters = new Set(bv.getItems().map(r => App.Catalog.letterOfItem(r)));
    chk('search: el carril A-Z tiene una letra por cada letra de la lista',
        !q('.azrail').classList.contains('hidden') && azChips.length === bLetters.size,
        azChips.map(el => el.textContent).join('') + ' vs ' + [...bLetters].join(''));
    const azWant = azChips.find(el => el.textContent !== '#');
    App.Nav.focus(azWant); key(K.ENTER); await wait(80);
    chk('search: elegir una letra cae en un elemento de esa letra',
        App.Nav.get() === q('.search__results .col__body') &&
        norm(bv.getItem()).charAt(0) === azWant.textContent.toLowerCase(),
        azWant.textContent + ' -> ' + (bv.getItem() && bv.getItem().name));
    /* El alcance estrecha lo que se recorre sin escribir nada. */
    const scopeChips = [...qa('.scope-chip')];
    App.Nav.focus(scopeChips[3]); key(K.ENTER); await wait(400);
    chk('search: cambiar de alcance cambia lo que se recorre',
        bv.count() > 0 && bv.getItems().every(r => r.type === 'series'),
        bv.count() + ' filas | ' + [...new Set(bv.getItems().map(r => r.type))].join(','));
    App.Nav.focus(scopeChips[0]); key(K.ENTER); await wait(400);
    chk('search: volver al alcance «Todos» devuelve el catalogo mixto',
        new Set(bv.getItems().map(r => r.type)).size >= 2, bHead());

    /* El boton SEARCH del mando (KEYCODE_SEARCH en Android, 10225 en Tizen) ya
       trae a esta pantalla desde el Inicio. Pulsarlo aqui es «quiero escribir»:
       el foco pasa al cuadro y la lista que se estaba viendo se queda entera. */
    key(K.SEARCH); await wait(60);
    chk('search: el boton SEARCH pasa del catalogo al cuadro de texto',
        App.Nav.get() === q('.search__bar .field__box') && bv.count() > 0,
        (App.Nav.get() && App.Nav.get().className) + ' | ' + bv.count());

    const input = q('.field__input');
    input.value = '10';
    q('.field__box').__field.stopEdit();
    await wait(900);
    const sl = q('.search__results .col__body').__vlist;
    const sTot = sl.count();
    chk('search returns results', sTot > 0, sTot + ' hits');
    chk('search result is a channel', sl.itemAt(0).type === 'live', sl.itemAt(0) && sl.itemAt(0).name);
    chk('search: la consulta mezcla canales, peliculas y series',
        new Set(sl.getItems().map(r => r.type)).size === 3,
        [...new Set(sl.getItems().map(r => r.type))].join(','));

    /* Cada seccion numera sus carpetas a su manera: el numero de canal sirve
       para sintonizar, el de una pelicula no. Y la carpeta tiene que salir del
       indice de SU seccion, no del del en vivo. */
    sl.jumpTo(r => r.type === 'movie'); await wait(120);
    const sMovie = [...qa('.search__results .ch__texts')].find(el =>
        el.firstChild && el.firstChild.textContent === sl.getItem().name);
    chk('search: una pelicula no se hace pasar por canal',
        !!sMovie && !/Canal/.test(sMovie.textContent),
        sMovie ? sMovie.textContent.replace(/\s+/g, ' ') : 'fila no vista');
    chk('search: la pelicula dice la carpeta de su propio indice',
        !!sMovie && /ESTRENOS|ACCION|TERROR|COMEDIA|LATINO|Kategori|AVENTURA/.test(sMovie.textContent),
        sMovie ? sMovie.textContent.replace(/\s+/g, ' ') : 'fila no vista');
    sl.jumpTo(r => r.type === 'live'); await wait(120);
    const sLive = [...qa('.search__results .ch__texts')].find(el =>
        el.firstChild && el.firstChild.textContent === sl.getItem().name);
    chk('search: el canal conserva su numero de sintonia',
        !!sLive && /Canal \d/.test(sLive.textContent),
        sLive ? sLive.textContent.replace(/\s+/g, ' ') : 'fila no vista');

    /* ---- FILTROS EN LA BUSQUEDA ----
       La queja del dueño: «buscar solo redirecciona a un searchbox». Una
       consulta ya no obliga a escribir mas: los resultados se estrechan por
       plataforma, calidad o idioma con el mismo panel de las otras pantallas.
       Aqui el panel trabaja sobre las TRES secciones a la vez. */
    App.Nav.focus(abBtn('Filtrar')); key(K.ENTER); await wait(80);
    const rChip = [...qa('.fchip')].find(el => /4K/.test(el.textContent));
    const rN = rChip ? Number((rChip.textContent.match(/\((\d+)\)/) || [])[1]) : -1;
    chk('filtros: la busqueda ofrece la calidad de sus tres secciones',
        view() === 'search' && !q('.fsheet').classList.contains('hidden') && !!rChip,
        [...qa('.fsheet__name')].map(el => el.textContent).join(' | '));
    chk('filtros: el panel de la busqueda cuenta resultados, no rejilla',
        /\d+ de \d+ resultados/.test(q('.fsheet__count').textContent),
        q('.fsheet__count').textContent);
    App.Nav.focus(rChip); key(K.ENTER); await wait(150);
    chk('filtros: elegir calidad estrecha la busqueda al numero del chip',
        sl.count() === rN && rN > 0 && rN < sTot, sl.count() + ' de ' + sTot);
    chk('filtros: el chip suma secciones y no cuela elementos ajenos',
        sl.getItems().every(r => r.type === 'live' && r.categoryId === '3'),
        [...new Set(sl.getItems().map(r => r.type + ':' + r.categoryId))].join(','));
    const rHead = () => q('.search__results .col__head').textContent.replace(/\s+/g, ' ');
    chk('filtros: el encabezado dice cuantos pasan de cuantos',
        new RegExp('\\(' + rN + ' de ' + sTot + '\\)').test(rHead()) && /4K/.test(rHead()), rHead());
    key(K.BACK); await wait(150);
    chk('filtros: en la busqueda ATRÁS cierra el panel y devuelve el foco a la lista',
        q('.fsheet').classList.contains('hidden') &&
        App.Nav.get() === q('.search__results .col__body') && sl.count() === rN, sl.count() + '');
    chk('filtros: la busqueda se queda filtrada al volver a entrar',
        App.Storage.get('search.facets', {}).calidad === '4k',
        JSON.stringify(App.Storage.get('search.facets', {})));
    App.Nav.focus(abBtn('Filtrar')); key(K.ENTER); await wait(80);
    chk('filtros: al reabrir la busqueda cae en el chip ya elegido',
        App.Nav.get().getAttribute('data-value') === '4k' &&
        App.Nav.get().classList.contains('is-on'), App.Nav.get().textContent);
    key(K.BLUE); await wait(150);
    chk('filtros: AZUL devuelve la busqueda completa',
        sl.count() === sTot && noFacetOn(), sl.count() + ' | ' +
        [...qa('.fchip.is-on')].map(el => el.textContent).join(','));
    key(K.BACK); await wait(150);
    chk('filtros: sin filtros el encabezado deja de prometer',
        rHead() === 'RESULTADOS (' + sTot + ')', rHead());

    /* ---- Repetir sin volver a escribir ----
       En la TV se busca dos veces lo mismo. La ultima consulta que trajo algo
       queda guardada y vuelve con un OK: nadie tiene que teclear otra vez. */
    const repeatBtn = () => abBtn('Repetir');
    chk('search: una busqueda con resultados se recuerda',
        App.Storage.get('search.last', '') === '10', App.Storage.get('search.last', ''));
    input.value = '';
    q('.field__box').__field.stopEdit();
    await wait(300);
    chk('search: al borrar la consulta la pantalla vuelve a ser el catalogo',
        /^EXPLORAR \(\d+\)/.test(bHead()), bHead());
    chk('search: «Repetir la última búsqueda» aparece con la consulta escrita',
        !!repeatBtn() && /10/.test(repeatBtn().textContent),
        repeatBtn() ? repeatBtn().textContent : 'sin boton');
    App.Nav.focus(repeatBtn()); key(K.ENTER); await wait(900);
    chk('search: un OK repite la ultima busqueda sin teclear nada',
        rHead() === 'RESULTADOS (' + sTot + ')' && bv.count() === sTot,
        rHead() + ' | ' + bv.count());

    /* Ordenar 100 000 filas cuesta segundos: se paga una vez, no en cada
       entrada. Y un «Actualizar el catálogo» si la vuelve a armar. */
    /* Contar las peticiones es la unica forma de probar que la copia ordenada
       se reuso: con el proveedor simulado todo llega en un parpadeo. */
    let browseLoads = 0;
    const realGetMovies = App.Content.getMovies;
    App.Content.getMovies = function () { browseLoads++; return realGetMovies.apply(this, arguments); };
    await goHome();
    App.Router.go('search'); await wait(60);
    const bv2 = q('.search__results .col__body').__vlist;
    const cachedRows = bv2.getItems();
    chk('search: volver a entrar trae el catalogo ya ordenado, sin volver a pedirlo',
        browseLoads === 0 && bv2.count() === bTotal &&
        /^EXPLORAR \(\d+\)$/.test(bHead()),
        browseLoads + ' pedidos | ' + bHead());
    App.Catalog.invalidate();
    await goHome();
    App.Router.go('search'); await wait(700);
    const bv3 = q('.search__results .col__body').__vlist;
    chk('search: actualizar el catalogo desecha la copia ordenada vieja',
        bv3.getItems() !== cachedRows && bv3.count() === bTotal && browseLoads > 0,
        browseLoads + ' pedidos | ' + bv3.count() + ' filas');
    App.Content.getMovies = realGetMovies;

    /* ---- PINTA LO QUE YA LLEGO ----
       Tardar veinte segundos en armar el indice de una cuenta real se puede
       aceptar; veinte segundos sin poder mover el mando, no. Con una seccion
       lenta, los canales que ya llegaron tienen que ser recorribles. */
    const slowMovies = App.Content.getMovies;
    App.Content.getMovies = function () {
        return new Promise(r => setTimeout(r, 250))
            .then(() => slowMovies.apply(this, arguments));
    };
    App.Catalog.invalidate();
    await goHome();
    App.Router.go('search'); await wait(120);
    const bvSlow = q('.search__results .col__body').__vlist;
    const partial = bvSlow.count();
    chk('search: la seccion que ya llego se puede recorrer sin esperar al resto',
        partial > 0 && /^EXPLORAR \(\d+\)$/.test(bHead()),
        partial + ' filas | ' + bHead());
    chk('search: mientras la seccion lenta no llega, falta parte del catalogo',
        partial < bTotal, partial + ' de ' + bTotal);
    await wait(700);
    const slowNames = () => bvSlow.getItems().map(r => r.name).join('\u0001');
    chk('search: lo que llego por partes queda ordenado como si fuera una sola lista',
        bvSlow.count() === bTotal &&
        App.Catalog.sortByName(bvSlow.getItems().slice().reverse())
            .map(r => r.name).join('\u0001') === slowNames(),
        bvSlow.count() + ' de ' + bTotal);
    App.Content.getMovies = slowMovies;
    await goHome();
    chk('back to home from search', view() === 'home', view());
    key(K.SEARCH); await wait(700);
    chk('search: el boton SEARCH del mando abre el catalogo desde el Inicio',
        view() === 'search' && /^EXPLORAR \(\d+\)$/.test(bHead()),
        view() + ' | ' + bHead());
    await goHome();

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

    /* ---- Servicio de subtítulos (OpenSubtitles) ----
       El plan pide conservar el flujo de OpenSubtitles. Aqui se prueba la
       pantalla que configura la clave: el formulario real, el aviso cuando
       falta la clave, el guardado sin cuenta y el borrado con confirmacion.
       Todo se busca dentro de la vista: Ajustes sigue debajo, apilada. */
    sset.jumpTo(r => r.id === 'subtitleService');
    key(K.ENTER); await wait(400);
    const osv = q('[data-view="opensubtitles"]');
    chk('el servicio de subtítulos abre desde Ajustes', view() === 'opensubtitles' && !!osv, view());
    chk('el formulario pide clave, usuario y contraseña',
        osv.querySelectorAll('.field').length === 3, osv.querySelectorAll('.field').length);
    chk('arranca sin configurar', App.OpenSubtitles.isConfigured() === false);

    App.Nav.focus(osv.querySelectorAll('.login__actions .btn')[0]);
    key(K.ENTER); await wait(120);
    chk('guardar sin clave explica cómo obtenerla',
        App.UI.Modal.isOpen() && /clave de API/.test(qm('.modal').textContent),
        App.UI.Modal.isOpen() ? qm('.modal').textContent.replace(/\s+/g, ' ').slice(0, 50) : 'sin modal');
    App.UI.Modal.onKey(K.ENTER); await wait(120);

    osv.querySelectorAll('.field__box')[0].__field.setValue('synthetic-key');
    App.Nav.focus(osv.querySelector('.srow'));
    key(K.ENTER); await wait(60);
    chk('OK cambia el idioma de búsqueda', /Inglés/.test(osv.querySelector('.srow__value').textContent),
        osv.querySelector('.srow__value').textContent);

    App.Nav.focus(osv.querySelectorAll('.login__actions .btn')[0]);
    key(K.ENTER); await wait(300);
    const osCfg = App.OpenSubtitles.getConfig();
    chk('sin cuenta guarda la clave y vuelve a Ajustes',
        view() === 'settings' && osCfg.apiKey === 'synthetic-key' && osCfg.language === 'en',
        view() + ' / ' + osCfg.language);

    q('.settings__list').__vlist.jumpTo(r => r.id === 'subtitleService');
    key(K.ENTER); await wait(300);
    const osv2 = q('[data-view="opensubtitles"]');
    chk('la clave guardada se muestra al reabrir',
        osv2.querySelectorAll('.field__input')[0].value === 'synthetic-key',
        osv2.querySelectorAll('.field__input')[0].value);
    App.Nav.focus(osv2.querySelectorAll('.login__actions .btn')[1]);
    key(K.ENTER); await wait(120);
    chk('borrar los datos pide confirmación',
        App.UI.Modal.isOpen() && /Borrar los datos/.test(qm('.modal').textContent),
        App.UI.Modal.isOpen() ? qm('.modal').textContent.replace(/\s+/g, ' ').slice(0, 40) : 'sin modal');
    /* El confirm abre en "No" a proposito: hay que moverse para borrar. */
    App.UI.Modal.onKey(K.LEFT); App.UI.Modal.onKey(K.ENTER); await wait(300);
    chk('confirmar borra la clave y vuelve a Ajustes',
        view() === 'settings' && App.OpenSubtitles.isConfigured() === false, view());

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
    const chBody = q('.col--channels .col__body');
    App.Nav.focus(chBody);
    const chRail = qa('.azrail__chip');
    chk('el carril A-Z aparece con las letras de la lista',
        chRail.length >= 2 && !q('.azrail').classList.contains('hidden'), chRail.length + ' letras');
    /* ▶ desde la lista entra al carril, en la letra del canal enfocado. */
    const curLetter = App.Catalog.letterOfItem(chList2.getItem()).toUpperCase();
    key(K.RIGHT); await wait(30);
    chk('▶ desde la lista entra al carril en la letra del canal',
        App.Nav.get().classList.contains('azrail__chip') && App.Nav.get().textContent === curLetter,
        App.Nav.get().textContent + ' vs ' + curLetter);
    key(K.DOWN); await wait(30);
    chk('▼ pasa a la siguiente letra', App.Nav.get().textContent === 'K',
        App.Nav.get().textContent);
    key(K.ENTER); await wait(120);
    chk('OK salta al primer canal de esa letra y deja el foco en la lista',
        chList2.getItem().name === 'Kanal 1' && chList2.getIndex() === 5 &&
        App.Nav.get() === chBody,
        chList2.getItem().name + ' @' + chList2.getIndex());
    chk('el encabezado dice en qué letra se está',
        !q('.col__badge').classList.contains('hidden') && q('.col__badge').textContent === 'K',
        q('.col__badge').textContent);
    chk('las carpetas dicen cuántos canales tienen',
        [...qa('.cat__count')].some(el => el.textContent.trim() === '2500'),
        [...qa('.cat__count')].map(el => el.textContent.trim()).join(','));
    /* ATRAS desde el carril devuelve el foco a la lista, sin salir de la pantalla. */
    App.Nav.focus(qa('.azrail__chip')[0]);
    key(K.BACK); await wait(60);
    chk('ATRAS desde el carril devuelve el foco a la lista',
        App.Nav.get() === chBody, App.Nav.get() ? App.Nav.get().className : 'null');

    /* En vivo la faceta que importa es la calidad: el proveedor la escribe
       en el nombre de la carpeta («... FHD/HD», «(4K)»). */
    const chTotal = chList2.count();
    const liveGroups = App.Catalog.facets(chList2.getItems());
    chk('filtros: el en vivo ofrece la calidad de sus carpetas',
        liveGroups.length === 1 && liveGroups[0].id === 'calidad' &&
        liveGroups[0].values.length === 2,
        liveGroups.map(g => g.id + ':' + g.values.map(v => v.label).join('+')).join('|'));
    App.Nav.focus(abBtn('Filtrar')); key(K.ENTER); await wait(80);
    chk('filtros: el panel del en vivo se abre con flechas',
        !q('.fsheet').classList.contains('hidden') && /Calidad/.test(fsTxt()),
        fsTxt().replace(/\s+/g, ' ').slice(0, 70));
    key(K.RIGHT); key(K.ENTER); await wait(150);
    const oneQ = App.Nav.get().textContent;
    chk('filtros: elegir calidad deja solo los canales de esa calidad',
        chList2.count() > 0 && chList2.count() < chTotal &&
        q('.fsheet__count').textContent.indexOf(' de ' + chTotal + ' canales') !== -1,
        chList2.count() + '/' + chTotal + ' @' + oneQ);
    key(K.BLUE); key(K.BACK); await wait(150);
    chk('filtros: en vivo AZUL + ATRÁS devuelve los canales y el foco a la lista',
        chList2.count() === chTotal && App.Nav.get() === q('.col--channels .col__body'),
        chList2.count() + '');

    console.log('\n--- errors (' + errors.length + ') ---');
    errors.slice(0, 20).forEach(e => out('  ! ' + e));
    chk('no console errors', errors.length === 0);
    console.log(`\n=== ${pass} passed, ${fail} failed ===`);
    out('mock server saw ' + requestLog.length + ' requests'); process.exit(fail ? 1 : 0);
})().catch(e => { out('HARNESS CRASH at [' + STEP + ']: ' + e.stack); process.exit(1); });
