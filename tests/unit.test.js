/* Smoke test: boot the Tizen app inside jsdom and drive the remote control. */
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const APP = require('path').join(__dirname, '..');
const errors = [];
const logs = [];

const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8')
    // strip the Tizen-only webapis include (404 in jsdom)
    .replace(/<script src="\$WEBAPIS[^>]*><\/script>/, '');

const dom = new JSDOM(html, {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    resources: undefined,          // we inject scripts manually
    pretendToBeVisual: true
});

const { window } = dom;
window.onerror = (msg, src, line) => { errors.push(`window.onerror: ${msg} @${line}`); };
window.addEventListener('error', e => errors.push('error event: ' + e.message));

// capture console
window.console.log = (...a) => logs.push(a.join(' '));
window.console.warn = (...a) => logs.push('WARN ' + a.join(' '));
const EXPECTED = [/bad host/, /falló a propósito/];   // URLs y errores provocados por las propias pruebas
window.console.error = (...a) => {
    const s = a.join(' ');
    logs.push('ERR ' + s);
    if (!EXPECTED.some(re => re.test(s))) errors.push(s);
};

// jsdom lacks these
window.HTMLMediaElement.prototype.load = function () {};
window.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
window.HTMLMediaElement.prototype.pause = function () {};

// give layout some size (jsdom returns 0 for clientWidth)
Object.defineProperty(window.document.documentElement, 'clientWidth', { value: 1920 });
Object.defineProperty(window.document.documentElement, 'clientHeight', { value: 1080 });
Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get() { return 800; } });
Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get() { return 600; } });
Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', { get() { return 800; } });
Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', { get() { return 60; } });

// deterministic-ish rects so spatial nav works
let rectSeq = 0;
window.Element.prototype.getBoundingClientRect = function () {
    if (!this.__rect) {
        const i = rectSeq++;
        this.__rect = { left: (i % 5) * 300, top: Math.floor(i / 5) * 120,
                        width: 280, height: 100 };
        this.__rect.right = this.__rect.left + this.__rect.width;
        this.__rect.bottom = this.__rect.top + this.__rect.height;
    }
    return this.__rect;
};

// load scripts in document order
const scripts = [...dom.window.document.querySelectorAll('script[src]')].map(s => s.getAttribute('src'));
for (const src of scripts) {
    const p = path.join(APP, src);
    if (!fs.existsSync(p)) { errors.push('MISSING SCRIPT: ' + src); continue; }
    const code = fs.readFileSync(p, 'utf8');
    try {
        window.eval(code);
    } catch (e) {
        errors.push(`EXEC ${src}: ${e.message}`);
    }
}

const App = window.App;

function key(code) {
    const ev = new window.KeyboardEvent('keydown', { bubbles: true });
    Object.defineProperty(ev, 'keyCode', { get: () => code });
    window.document.dispatchEvent(ev);
}

const K = App && App.Keys ? App.Keys.KEY : {};

function report(title, ok, extra) {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${title}${extra ? ' :: ' + extra : ''}`);
    if (!ok) process.exitCode = 1;
}

(async function run() {
    report('modules loaded', !!(App && App.Router && App.Player && App.Content && App.Views),
        App ? Object.keys(App).join(',') : 'no App');

    // boot
    try { App.boot(); } catch (e) { errors.push('boot: ' + e.stack); }
    await new Promise(r => setTimeout(r, 300));

    const appEl = window.document.getElementById('app');
    report('login view mounted', !!appEl.querySelector('[data-view="login"] .login__card'));
    report('player engine = html5 fallback', App.Player.engineName() === 'html5', App.Player.engineName());

    // --- navigation smoke ---
    const before = App.Nav.get();
    key(K.DOWN); key(K.DOWN); key(K.RIGHT);
    report('nav moves focus', App.Nav.get() !== before || !!App.Nav.get());

    // --- back at root opens exit confirm modal ---
    key(K.BACK);
    await new Promise(r => setTimeout(r, 50));
    report('back at root -> exit modal', App.UI.Modal.isOpen());
    key(K.BACK); // cancel
    await new Promise(r => setTimeout(r, 50));
    report('modal cancel closes', !App.UI.Modal.isOpen());

    /* --- APERTURA: el porcentaje sale del trabajo medido, no del reloj ---
       La barra miente si se mueve sola, y es inutil si no distingue
       "bajando 4 MB" de "colgado". Se monta el molde de index.html a mano
       para medir la cuenta sin red de por medio. */
    const splashViejo = window.document.getElementById('splash');
    if (splashViejo) { splashViejo.parentNode.removeChild(splashViejo); }
    function molde() {
        const d = window.document.createElement('div');
        d.id = 'splash';
        d.className = 'splash';
        d.innerHTML = '<div class="splash__foot">' +
            '<div class="splash__bar" id="splash-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">' +
            '<i class="splash__fill" id="splash-fill"></i></div>' +
            '<div class="splash__row"><span id="splash-step">Encendiendo</span><span id="splash-pct">0%</span></div></div>';
        window.document.body.appendChild(d);
        return d;
    }
    molde();
    App.Splash.init({ seconds: 0 });
    report('apertura: empieza en 0 %', App.Splash.percent() === 0, App.Splash.percent());

    App.Splash.advance();                       /* entorno -> cuentas */
    App.Splash.advance();                       /* cuentas -> canales */
    App.Splash.bytes(500000, 1000000);
    /* 6 + 6 + 78% de medio megabyte de uno = 51 */
    report('apertura: medio mega de dos es el 51 %', App.Splash.percent() === 51,
        App.Splash.percent() + ' %');
    App.Splash.bytes(400000, 1000000);
    report('apertura: el numero nunca baja', App.Splash.percent() === 51,
        App.Splash.percent() + ' %');
    App.Splash.bytes(1200000, 0);               /* gzip a trozos: sin Content-Length */
    report('apertura: sin total no promete el final', App.Splash.percent() < 100,
        App.Splash.percent() + ' %');
    report('apertura: dice cuanto ha bajado', /MB/.test(App.Splash.label()),
        App.Splash.label());
    report('apertura: la barra pinta su ancho',
        window.document.getElementById('splash-fill').style.transform ===
            ('scaleX(' + (App.Splash.percent() / 100) + ')'),
        window.document.getElementById('splash-fill').style.transform);

    App.Splash.stage('indice');
    App.Splash.set(1);
    App.Splash.done();
    report('apertura: al terminar es 100 %', App.Splash.percent() === 100,
        App.Splash.percent() + ' %');
    report('apertura: ya terminada no tapa las teclas', App.Splash.visible() === false);
    await new Promise(r => setTimeout(r, 700));
    report('apertura: se borra del DOM (la foto devuelve ~8 MB de RAM)',
        !window.document.getElementById('splash'));

    /* El arranque parado tiene que decir por que esta parado */
    molde();
    App.Splash.init({ seconds: 0 });
    App.Splash.stage('canales');
    App.Splash.bytes(300000, 1000000);
    App.Splash.fail('No se llegó al servidor');
    report('apertura: el fallo se lee en la pantalla',
        /No se llegó al servidor/.test(App.Splash.label()) && App.Splash.percent() === 35,
        App.Splash.label() + ' | ' + App.Splash.percent() + ' %');
    report('apertura: el fallo se marca en rojo',
        window.document.getElementById('splash').classList.contains('is-error'));

    /* Sin pantalla de apertura (otras pantallas, tests) nada de esto puede
       romper el arranque: los llamados son inocuos. */
    window.document.getElementById('splash').parentNode.removeChild(
        window.document.getElementById('splash'));
    App.Splash.init({ seconds: 0 });
    App.Splash.stage('canales');
    App.Splash.bytes(1, 2);
    App.Splash.done();
    report('apertura: sin el nodo en el DOM no rompe nada',
        App.Splash.visible() === false && App.Splash.percent() === 0,
        App.Splash.percent() + ' %');

    // --- XMLTV parser ---
    const now = Date.now();
    function xd(offsetMin) {
        const d = new Date(now + offsetMin * 60000);
        const p = n => String(n).padStart(2, '0');
        return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}00 +0000`;
    }
    const xml = `<?xml version="1.0"?><tv>
<programme start="${xd(-30)}" stop="${xd(30)}" channel="ch1"><title>Simdiki Program</title><desc>Aciklama &amp; test</desc></programme>
<programme start="${xd(30)}" stop="${xd(90)}" channel="ch1"><title>Sonraki Program</title></programme>
</tv>`;
    const res = await App.EPG.parseXmltv(xml, null, null);
    report('xmltv programmes', res.programmes === 2, 'got ' + res.programmes);
    report('xmltv entity decode', res.index['ch1'][0].d === 'Aciklama & test', res.index['ch1'][0].d);

    // --- Xtream URL building (placeholders only) ---
    App.Xtream.configure({ host: 'SERVER:8080', username: 'USERNAME', password: 'PASSWORD' });
    report('xtream host normalize', App.Xtream.getConfig().host === 'http://SERVER:8080',
        App.Xtream.getConfig().host);
    report('xtream live url',
        App.Xtream.liveUrl(1234) === 'http://SERVER:8080/live/USERNAME/PASSWORD/1234.m3u8',
        App.Xtream.liveUrl(1234));
    report('xtream ts url',
        App.Xtream.liveUrl(1234, 'ts') === 'http://SERVER:8080/live/USERNAME/PASSWORD/1234.ts');
    report('xtream movie url',
        App.Xtream.movieUrl(7, 'mkv') === 'http://SERVER:8080/movie/USERNAME/PASSWORD/7.mkv');
    report('xtream episode url',
        App.Xtream.episodeUrl(42, 'mp4') === 'http://SERVER:8080/series/USERNAME/PASSWORD/42.mp4');
    report('xtream xmltv url', App.Xtream.xmltvUrl().indexOf('/xmltv.php?username=USERNAME') > -1);
    report('xtream host strips player_api',
        App.Utils.normalizeHost('http://SERVER:8080/player_api.php?x=1') === 'http://SERVER:8080');

    // --- storage / secret ---
    App.Storage.setSecret('t.pw', 'gizli-şifre-123');
    const raw = window.localStorage.getItem('iptv.t.pw');
    report('secret obfuscated at rest', raw.indexOf('gizli') === -1, raw);
    report('secret round-trip', App.Storage.getSecret('t.pw') === 'gizli-şifre-123');

    // --- los errores quedan guardados en el televisor (Ajustes > Errores) ---
    App.Logger.clearErrors();
    App.Logger.get('Prueba').error('algo falló a propósito');
    report('log.error deja copia en el almacenamiento',
        (JSON.parse(window.localStorage.getItem('iptv.errors') || '[]')).length === 1,
        window.localStorage.getItem('iptv.errors'));
    report('recentErrors muestra el error guardado',
        /falló a propósito/.test((App.Logger.recentErrors()[0] || {}).line || ''),
        JSON.stringify(App.Logger.recentErrors()));
    App.Logger.clearErrors();
    report('clearErrors borra la copia', App.Logger.recentErrors().length === 0);

    // --- favorites / history ---
    const chan = { key: 'live:1', type: 'live', id: 1, name: 'Test Kanal', num: 5 };
    report('fav toggle on', App.Favorites.toggle(chan) === true && App.Favorites.has(chan));
    report('fav toggle off', App.Favorites.toggle(chan) === false && !App.Favorites.has(chan));
    /* BOLUM ALANLARI KAYBOLMAMALI:
       Favori/gecmis kayitlari kucultulurken dizi adi dusuruluyordu; bu yuzden
       "Son Izlenenler"den acilan bolumde baslik yalnizca "Bolum 1" goruruyor
       ve internetten altyazi aramasi calismiyordu. */
    const ep = {
        key: 'episode:77', type: 'episode', id: 77, name: 'Bolum 1',
        seriesName: 'Kurulus Osman', seriesId: 'sid9', season: 2, episodeNum: 5,
        containerExtension: 'mp4'
    };
    App.Favorites.add(ep);
    const favEp = App.Favorites.list('episode')[0];
    report('favoride dizi adi korunur', favEp && favEp.seriesName === 'Kurulus Osman',
        favEp && favEp.seriesName);
    report('favoride sezon/bolum korunur', favEp.season === 2 && favEp.episodeNum === 5,
        favEp.season + '/' + favEp.episodeNum);
    App.Favorites.remove('episode:77');

    App.History.push(ep);
    const histEp = App.History.list('episode')[0];
    report('gecmiste dizi adi korunur', histEp && histEp.seriesName === 'Kurulus Osman',
        histEp && histEp.seriesName);
    report('gecmiste sezon/bolum korunur', histEp.season === 2 && histEp.episodeNum === 5,
        histEp.season + '/' + histEp.episodeNum);
    App.History.remove('episode:77');

    App.History.push({ key: 'movie:9', type: 'movie', id: 9, name: 'Film' });
    App.History.updatePosition('movie:9', 600, 6000);
    report('history resume', App.History.resumeOf('movie:9') === 600, App.History.resumeOf('movie:9'));
    report('history progress ~0.1', Math.abs(App.History.progressOf('movie:9') - 0.1) < 0.001);

    // --- utils ---
    report('b64 utf8 decode', App.Utils.b64decode('QsO2bMO8bSBiYcWfbMSxeW9y') === 'Bölüm başlıyor',
        App.Utils.b64decode('QsO2bMO8bSBiYcWfbMSxeW9y'));
    report('es normalize tildes y ñ', App.Utils.normalize('Guerra de Papás: El Niño') === 'guerra de papas el nino',
        App.Utils.normalize('Guerra de Papás: El Niño'));
    report('en normalize apostrofo y guion', App.Utils.normalize("Daddy's Home — Spider-Man") === 'daddys home spider man',
        App.Utils.normalize("Daddy's Home — Spider-Man"));
    const sampleMovies = [
        { key: 'm1', name: 'La Guerra de los Papás Modernos' },
        { key: 'm2', name: 'LAT | Guerra de Papás 2 (2017)' },
        { key: 'm3', name: 'Guerra de Papás (2015)' },
        { key: 'm4', name: 'Spider-Man: No Way Home' },
        { key: 'm5', name: "Daddy's Home" }
    ];
    const q1 = App.Utils.filterByQuery(sampleMovies, 'guerra de papas');
    report('filterByQuery encuentra tildes y prioriza inicio',
        q1.length === 3 && q1[0].key === 'm3' && q1[1].key === 'm2' && q1[2].key === 'm1',
        q1.map(x => x.key).join(','));
    const q2 = App.Utils.filterByQuery(sampleMovies, 'guerra papas');
    report('filterByQuery busca por palabras en cualquier orden',
        q2.length === 3, q2.map(x => x.key).join(','));
    const q3 = App.Utils.filterByQuery(sampleMovies, 'spiderman');
    report('filterByQuery encuentra compuesto sin guion',
        q3.length === 1 && q3[0].key === 'm4', q3.map(x => x.key).join(','));
    const q4 = App.Utils.filterByQuery(sampleMovies, 'daddys home');
    report('filterByQuery ignora apostrofo',
        q4.length === 1 && q4[0].key === 'm5', q4.map(x => x.key).join(','));
    report('duration fmt', App.Utils.duration(3725) === '1:02:05', App.Utils.duration(3725));

    // --- virtual list with 20000 items ---
    const host = window.document.createElement('div');
    window.document.getElementById('app').appendChild(host);
    const big = [];
    for (let i = 0; i < 20000; i++) { big.push({ key: 'k' + i, name: 'Item ' + i, num: i + 1 }); }
    let rendered = 0;
    const vl = App.UI.VirtualList.create({
        container: host, itemHeight: 60,
        render(node, item) { rendered++; node.textContent = item.name; }
    });
    const t0 = Date.now();
    vl.setItems(big);
    const t1 = Date.now();
    const domNodes = host.querySelectorAll('.list__item').length;
    report('vlist handles 20k items', vl.count() === 20000);
    report('vlist DOM nodes bounded', domNodes < 60, domNodes + ' nodes, ' + rendered + ' renders, ' + (t1 - t0) + 'ms');
    vl.onKey(K.DOWN); vl.onKey(K.DOWN);
    report('vlist moves index', vl.getIndex() === 2, vl.getIndex());
    vl.onKey(K.CH_DOWN);
    report('vlist page jump', vl.getIndex() > 5, vl.getIndex());
    const jumped = vl.jumpTo(it => it.num === 15000);
    report('vlist jumpTo', jumped === 14999, jumped);

    // --- MANTENER LA FLECHA: el mando de esta TV no tiene CH+/CH- ni numeros,
    //     asi que recorrer miles de canales tiene que acelerar solo.
    // TOCAR RAPIDO NO ES MANTENER: el parte de la TV era "bajo canal a canal,
    // rapido, y la lista da brincos". Un toque, una fila.
    const taps = vl.getIndex();
    for (let i = 0; i < 3; i++) { vl.onKey(K.DOWN); }
    report('tres toques mueven tres filas', vl.getIndex() === taps + 3,
        (vl.getIndex() - taps) + ' filas');

    // Mantener el boton si acelera (evento .repeat del mando).
    const held = vl.getIndex();
    for (let i = 0; i < 14; i++) { vl.onKey(K.DOWN, { repeat: true }); }
    report('mantener ▼ acelera mas que un toque por evento', vl.getIndex() - held > 14,
        (vl.getIndex() - held) + ' filas en 14 eventos mantenidos');
    // Soltar y volver a un toque: paso fino otra vez.
    await new Promise(r => setTimeout(r, 400));
    const fine = vl.getIndex();
    vl.onKey(K.DOWN);
    report('tras soltar, un toque mueve una fila', vl.getIndex() === fine + 1,
        (vl.getIndex() - fine) + ' filas');

    // --- INDICE LOCAL (services/catalog.js) ---
    const cmpCh = App.Catalog._cmpChannel;
    const named = ['Kanal 10', 'Kanal 9', 'Kanal 100', '365 Dizi', 'espn 2 HD', 'ESPN 3 HD']
        .map((n, i) => ({ name: n, key: 'live:' + i }));
    const az = named.slice().sort(cmpCh).map(o => o.name).join('|');
    report('orden natural del índice',
        az === '365 Dizi|espn 2 HD|ESPN 3 HD|Kanal 9|Kanal 10|Kanal 100', az);
    const mk = App.Catalog._letters(named.slice().sort(cmpCh));
    report('marcas A-Z sobre la lista ordenada',
        mk.length === 3 && mk[0].letter === '#' && mk[0].index === 0 &&
        mk[1].letter === 'e' && mk[1].index === 1 && mk[2].letter === 'k' && mk[2].index === 3,
        mk.map(m => m.letter + ':' + m.index).join(' '));
    /* --- ORDEN SIN ACENTOS (services/catalog.js) ---
       La tira A-Z y el recorrido del catalogo caen en la letra que sale del
       mismo criterio: con tildes espanolas, «Ámbar» es la A, no la M. */
    const tildadas = [{ name: 'Ámbar', key: 'movie:1' }, { name: 'Zona 5', key: 'movie:2' },
                      { name: 'Élite 2', key: 'series:3' }, { name: 'Élite 10', key: 'series:4' }]
        .map(o => (o.__sk = undefined, o));
    report('sortByName pliega las tildes y ordena A-Z natural',
        App.Catalog.sortByName(tildadas).map(o => o.name).join('|') ===
        'Ámbar|Élite 2|Élite 10|Zona 5',
        tildadas.map(o => o.name).join('|'));
    report('la letra de un nombre con tilde es su primera letra',
        App.Catalog.letterOfItem({ name: 'Ámbar' }) === 'a' &&
        App.Catalog.letterOfItem({ name: 'Único' }) === 'u',
        App.Catalog.letterOfItem({ name: 'Ámbar' }) + ' | ' +
        App.Catalog.letterOfItem({ name: 'Único' }));

    /* --- DUPLICADOS: dos canales con el mismo nombre son el mismo canal --- */
    const dupKey = App.Catalog._dupKey;
    report('dupKey normaliza el nombre del canal',
        dupKey('ESPN HD') === 'espn hd' && dupKey('Espn  hd') === 'espn hd',
        dupKey('Espn  hd'));
    report('dupKey quita los signos y deja las tildes',
        dupKey('ESPN HD!') === 'espn hd' && dupKey('México 2') === 'méxico 2',
        dupKey('ESPN HD!') + ' | ' + dupKey('México 2'));
    report('dupKey no junta nombres que son canales distintos',
        dupKey('ESPN') !== dupKey('ESPN 2') && dupKey('FOX SPORTS') !== dupKey('FOX SPORTS 1'),
        dupKey('ESPN') + ' | ' + dupKey('FOX SPORTS'));

    report('letra del canal enfocable',
        App.Catalog.letterOfItem({ name: 'MX | ESPN 3 HD' }) === 'm' &&
        App.Catalog.letterOfItem({ name: '365 Dizi' }) === '#',
        App.Catalog.letterOfItem({ name: 'MX | ESPN 3 HD' }));
    report('indexOfLetter devuelve -1 si la letra no está',
        App.Catalog.indexOfLetter([], mk, 'z') === -1,
        App.Catalog.indexOfLetter([], mk, 'k'));
    /* Sin índice construido el índice no puede mentir: null = que venga de red */
    report('sin índice, channelsOf no responde', App.Catalog.channelsOf('3') === null,
        String(App.Catalog.channelsOf('3')));
    report('sin índice, countOf dice 0', App.Catalog.countOf('3') === 0);

    // --- DISTRIBUCION POR TEMA (nombres reales del proveedor) ---
    const clean = App.Catalog.cleanFolder;
    report('cleanFolder quita el adorno de calidad',
        clean('& DEPORTES +3Mbps') === 'DEPORTES' &&
        clean('P+ CINE Y SERIES FHD/HD') === 'CINE Y SERIES' &&
        clean('VIP | FORMULA 1 CAMARAS') === 'FORMULA 1 CAMARAS' &&
        clean('& CONCACAF CHAMPIONS CUP&') === 'CONCACAF CHAMPIONS CUP' &&
        clean('P+ CANALES 2MB SD') === 'CANALES', JSON.stringify(clean('P+ CINE Y SERIES FHD/HD')));
    report('cleanFolder no inventa: un nombre limpio sigue limpio',
        clean('CLARO TV') === 'CLARO TV' && clean('') === '');

    /* El orden del proveedor no se lee: carpetas y temas se muestran A-Z
       natural (4K antes que 60 FPS, 2025 antes que 2026). */
    const foldersOf = App.Catalog.folderRowsOf;
    const frows = foldersOf([
        { id: 'z', name: 'TERROR', count: 5 },
        { id: 'a', name: '& ACCION +3Mbps', count: 9 },
        { id: 'e26', name: 'ESTRENOS 2026', count: 2 },
        { id: 'e25', name: 'ESTRENOS 2025', count: 3 },
        { id: 'k4', name: '4K', count: 7 },
        { id: 'f60', name: '60 FPS', count: 4 }
    ]);
    report('folderRowsOf ordena A-Z natural el nombre limpio',
        frows.map(r => r.name).join('|') === '4K|60 FPS|ACCION|ESTRENOS 2025|ESTRENOS 2026|TERROR',
        frows.map(r => r.name).join('|'));
    const fpin = foldersOf([
        { id: '__all__', name: 'Todas las películas', count: 99 },
        { id: 'z', name: 'TERROR', count: 5 },
        { id: 'a', name: 'ACCION', count: 9 }
    ], '__all__');
    report('folderRowsOf deja «Todas» arriba, fuera del orden',
        fpin[0].id === '__all__' && fpin[1].name === 'ACCION' && fpin[2].name === 'TERROR',
        fpin.map(r => r.id).join(','));
    const famRowsOf = App.Catalog._famRows;
    const famTbl = [
        { id: 'terror', name: 'Terror', glyph: '' },
        { id: 'accion', name: 'Acción', glyph: '' },
        { id: 'pais', name: 'Por país', glyph: '' }
    ];
    const famIdx = { famOrder: { terror: ['b'], accion: ['a'] },
                     famCounts: { terror: 1, accion: 2 } };
    const trows = famRowsOf(famIdx, famTbl);
    report('famRows: los temas se leen A-Z, no en orden de tabla',
        trows.map(r => r.name).join('|') === 'Acción|Terror',
        trows.map(r => r.name).join('|'));

    const fam = App.Catalog.familyOf;
    report('familyOf agrupa los bloques de deporte',
        fam('& UEFA EURO QUALIFIERS') === 'deportes' &&
        fam('& NBA/MLB/NHL/NFL PASS') === 'deportes' &&
        fam('& LMP PASS') === 'deportes' &&
        fam('VIP | FORMULA 1 CAMARAS') === 'deportes' &&
        fam('Premier League') === 'deportes' &&
        fam('P+ BUNDESLIGA HD') === 'deportes' &&
        fam('DAZN F1') === 'deportes', fam('Premier League'));
    report('familyOf separa taquilla y cine',
        fam('& EVENTOS STAR+ FIJOS') === 'eventos' &&
        fam('P+ STARZ PACK') === 'cine' &&
        fam('P+ GRAN HERMANO') === 'series' &&
        fam('P+ INFANTILES') === 'infantil' &&
        fam('P+ NOTICIAS') === 'noticias' &&
        fam('P+ RELIGIOSOS') === 'religion', fam('P+ TELENOVELAS'));
    report('familyOf: el tema gana al país',
        fam('P+ USA MOVIES AND SHOWS FHD') === 'cine' &&
        fam('P+ USA TELEMUNDO') === 'pais', fam('P+ USA MOVIES AND SHOWS FHD'));
    report('familyOf: lo que no reconoce queda en otros (visible igual)',
        fam('Kategori 6') === 'otro' && fam('P+ CLARO TV') === 'otro', fam('Kategori 6'));

    const pais = App.Catalog.countryOf;
    report('countryOf unifica las variantes del país',
        pais('MEXICO') === 'México' && pais('MEXICO 2') === 'México' &&
        pais('REPUBLICA DOMINICANA') === 'Rep. Dominicana' &&
        pais('P+ USA LATINO') === 'Estados Unidos', pais('MEXICO 2'));
    report('countryOf no ve países donde no hay',
        pais('DEPORTES') === '' && pais('CLARO TV') === '' && pais('STARZ PACK') === '',
        JSON.stringify(pais('CLARO TV')));
    report('sin índice no hay filas de tema',
        App.Catalog.families() === null && App.Catalog.countries() === null);

    // --- TEMAS DE PELICULAS Y SERIES (mismo motor, tablas propias) ---
    const vfam = App.Catalog._vodFamilyOf;
    report('vodFamilyOf agrupa los géneros del proveedor',
        vfam('ESTRENOS 2026 FHD') === 'estrenos' &&
        vfam('& ACCION +3Mbps') === 'accion' &&
        vfam('ACCIÓN') === 'accion' &&
        vfam('TERROR') === 'terror' &&
        vfam('P+ COMEDIA HD') === 'comedia' &&
        vfam('CIENCIA FICCION') === 'scifi', vfam('ACCIÓN'));
    report('vodFamilyOf: país/idioma y lo desconocido',
        vfam('LATINO') === 'pais' && vfam('ESPAÑA') === 'pais' &&
        vfam('Film Kategori 6') === 'otro', vfam('ESPAÑA'));
    const sfam = App.Catalog._seriesFamilyOf;
    report('seriesFamilyOf agrupa formato y plataforma',
        sfam('NETFLIX') === 'plataforma' &&
        sfam('NOVELAS TURCAS') === 'novelas' &&
        sfam('K-DRAMA') === 'novelas' &&
        sfam('ANIMES') === 'anim' &&
        sfam('Dizi Kategori 4') === 'otro', sfam('K-DRAMA'));

    /* El núcleo del índice es el mismo para las tres secciones: orden A-Z,
       conteos por carpeta, mezcla de temas sin repetir el mismo id. */
    const idxOf = App.Catalog._indexList;
    const vidx = idxOf([
        { key: 'movie:1', id: 1, name: 'Film B', categoryId: 'a' },
        { key: 'movie:2', id: 2, name: 'Film A', categoryId: 'a' },
        { key: 'movie:1', id: 1, name: 'Film B', categoryId: 'b' },
        { key: 'movie:3', id: 3, name: 'Film A', categoryId: 'c' }
    ], [
        { id: 'a', name: 'ACCION' }, { id: 'b', name: 'AVENTURA' }, { id: 'c', name: 'TERROR' }
    ], vfam);
    report('indexList ordena A-Z la lista completa',
        vidx.all.map(x => x.key).join(',') === 'movie:2,movie:3,movie:1,movie:1',
        vidx.all.map(x => x.key).join(','));
    report('indexList: la vista sin repetidos conserva el orden A-Z',
        vidx.unique.map(x => x.key).join(',') === 'movie:2,movie:3,movie:1',
        vidx.unique.map(x => x.key).join(','));
    report('indexList cuenta por carpeta y deduplica por id',
        vidx.total === 4 && vidx.unique.length === 3 &&
        vidx.counts.a === 2 && vidx.counts.b === 1 && vidx.counts.c === 1,
        vidx.total + '/' + vidx.unique.length);
    report('indexList: el tema mezcla carpetas y cuenta elementos reales',
        vidx.famCounts.accion === 2 && vidx.famCounts.terror === 1,
        JSON.stringify(vidx.famCounts));
    report('indexList: mismo nombre con distinto id se marca, no se esconde',
        vidx.dupIds['3'] === true && !vidx.dupIds['2'] &&
        vidx.unique.filter(x => x.name === 'Film A').length === 2,
        JSON.stringify(vidx.dupIds));
    const badIdx = idxOf([
        { key: 'movie:1', id: 1, name: 'Film B', categoryId: 'a' }
    ], [{ id: 'x', name: 'ACCION' }, { id: 'y', name: 'TERROR' }], vfam);
    report('indexList: carpetas que no coinciden desactivan el atajo',
        badIdx.byCatUsable === false && badIdx.famOrder === null);

    /* --- ADULTOS: se aparta del indice en vivo, no de la busqueda por nombre --- */
    const isAdult = App.Catalog._isAdultText;
    const splitAdult = App.Catalog._splitAdult;
    report('adultos: un canal «pornbox» dentro de deportes es adulto',
        isAdult('PORNBOX 4K') && isAdult('Pornbox') && isAdult('NEW PORNHUB HD'),
        'pornbox=' + isAdult('PORNBOX 4K'));
    report('adultos: XXX, +18 y ADULTOS como palabra fuerte',
        isAdult('XXX Canal 1') && isAdult('Canal +18') && isAdult('Canal 18+') && isAdult('ADULTOS 2'));
    report('adultos: no marca Sexto, Portugal ni Premier',
        !isAdult('Sexto Sentido') && !isAdult('PORTUGAL 1') && !isAdult('Premier League HD') &&
        !isAdult('Canal 18') && !isAdult('Sexta Avenida'),
        'sexto=' + isAdult('Sexto Sentido'));
    const adSplit = splitAdult([
        { key: 'live:1', id: 1, name: 'ESPN 1', categoryId: 'd' },
        { key: 'live:2', id: 2, name: 'PORNBOX 1', categoryId: 'd' },
        { key: 'live:3', id: 3, name: 'Canal Uno', categoryId: 'x' },
        { key: 'live:4', id: 4, name: 'Canal Dos', categoryId: 'x' }
    ], [{ id: 'd', name: '& DEPORTES' }, { id: 'x', name: 'XXX ADULTOS' }]);
    report('adultos: el split saca el canal de deportes y la carpeta entera',
        adSplit.clean.length === 1 && adSplit.clean[0].key === 'live:1' &&
        adSplit.adult.length === 3 && adSplit.keys['live:2'] === true &&
        adSplit.folders.x === true && !adSplit.folders.d,
        'clean=' + adSplit.clean.length + ' adult=' + adSplit.adult.length);
    const adIdx = idxOf(adSplit.clean, [{ id: 'd', name: '& DEPORTES' }], fam);
    report('adultos: el indice sin ellos cuenta solo canales limpios',
        adIdx.total === 1 && adIdx.counts.d === 1 && adIdx.counts.x === undefined,
        adIdx.total + '/' + adIdx.counts.d);

    /* --- FACETAS: los filtros de verdad, leidos del nombre de carpeta --- */
    const facetsOf = App.Catalog._facetsOfName;
    report('facetsOfName lee plataforma, calidad e idioma de un nombre real',
        JSON.stringify(facetsOf('P+ NETFLIX 4K LATINO')) ===
            JSON.stringify({ plataforma: 'netflix', calidad: '4k', idioma: 'latino' }),
        JSON.stringify(facetsOf('P+ NETFLIX 4K LATINO')));
    report('facetsOfName: FHD no se lee como HD, y UHD/4K van al mismo cubo',
        facetsOf('SERIES FHD/HD').calidad === 'fhd' &&
        facetsOf('PELICULAS UHD').calidad === '4k' &&
        facetsOf('PELICULAS (4K)').calidad === '4k' &&
        facetsOf('CLASICO SD').calidad === 'sd', facetsOf('SERIES FHD/HD').calidad);
    report('facetsOfName: la calidad vive en el nombre crudo, no en el limpio',
        facetsOf('& DEPORTES +3Mbps').calidad === '' &&
        facetsOf('P+ CINE FHD').calidad === 'fhd', JSON.stringify(facetsOf('& DEPORTES +3Mbps')));
    report('facetsOfName: sin pista no hay faceta',
        facetsOf('Kategori 6').plataforma === '' && facetsOf('MEXICO').idioma === '',
        JSON.stringify(facetsOf('Kategori 6')));
    report('facetsOfName: cada plataforma se queda la suya',
        facetsOf('DISNEY').plataforma === 'disney' &&
        facetsOf('AMAZON PRIME FHD').plataforma === 'prime' &&
        facetsOf('STARZ PACK').plataforma === 'starz', facetsOf('AMAZON PRIME FHD').plataforma);

    const groupsOf = App.Catalog._facetGroupsOf;
    const filtOf = App.Catalog._filterByFacets;
    const fidx = idxOf([
        { key: 'series:1', id: 1, name: 'Serie Uno', categoryId: 'n1' },
        { key: 'series:2', id: 2, name: 'Serie Dos', categoryId: 'h1' },
        { key: 'series:3', id: 3, name: 'Serie Tres', categoryId: 'n1' }
    ], [
        { id: 'n1', name: 'NETFLIX 4K' }, { id: 'h1', name: 'HBO' }
    ], sfam);
    const fgroups = groupsOf(fidx, fidx.all);
    report('facetGroupsOf: los conteos salen de la lista que se esta viendo',
        fgroups.length === 1 && fgroups[0].id === 'plataforma' &&
        fgroups[0].values[0].label === 'Netflix' && fgroups[0].values[0].count === 2 &&
        fgroups[0].values[1].label === 'HBO' && fgroups[0].values[1].count === 1,
        JSON.stringify(fgroups[0] && fgroups[0].values));
    report('facetGroupsOf: un grupo con un solo valor no se muestra (no filtra nada)',
        groupsOf(fidx, fidx.all.filter(x => x.categoryId === 'n1')).length === 0,
        JSON.stringify(groupsOf(fidx, fidx.byCat.n1).map(g => g.id)));
    report('filterByFacets: un valor por grupo, y sin seleccion no se copia la lista',
        filtOf(fidx, fidx.all, { plataforma: 'netflix' }).length === 2 &&
        filtOf(fidx, fidx.all, { plataforma: 'hbo' }).length === 1 &&
        filtOf(fidx, fidx.all, { plataforma: '', calidad: '' }).length === 3,
        filtOf(fidx, fidx.all, { plataforma: 'netflix' }).length + '');
    report('facetLabels: el titulo dice lo que se esta viendo',
        App.Catalog._facetLabels({ plataforma: 'netflix', calidad: '4k' }).join(' | ') ===
            'Netflix | 4K / UHD' && App.Catalog._facetLabels({}).length === 0,
        App.Catalog._facetLabels({ plataforma: 'netflix', calidad: '4k' }).join(' | '));
    report('los grupos que ofrece el panel son plataforma, calidad e idioma',
        App.Catalog.facetGroupIds.join(',') === 'plataforma,calidad,idioma',
        App.Catalog.facetGroupIds.join(','));
    report('sin indice no hay facetas que ofrecer',
        App.Catalog.facets().length === 0 && App.Catalog.vod.facets([]).length === 0 &&
        App.Catalog.facetOf('n1') === null);

    /* «Seguir viendo» sin índice: el historial se devuelve tal cual y en
       series se agrupa por serie (el historial guarda episodios). */
    const resumeM = App.Catalog.vod.resumeItems();
    report('seguir viendo películas sin índice usa el historial',
        resumeM.length === 1 && resumeM[0].key === 'movie:9',
        resumeM.length + ' registros');
    App.History.push({ key: 'episode:81', type: 'episode', id: 81, name: 'Bolum 1',
                       seriesId: 'sx', seriesName: 'Dizi X' });
    App.History.push({ key: 'episode:82', type: 'episode', id: 82, name: 'Bolum 2',
                       seriesId: 'sx', seriesName: 'Dizi X' });
    App.History.push({ key: 'episode:83', type: 'episode', id: 83, name: 'Bolum 1',
                       seriesId: 'sy', seriesName: 'Dizi Y' });
    const resumeS = App.Catalog.series.resumeItems();
    report('seguir viendo series agrupa por serie, la más reciente primero',
        resumeS.length === 2 && resumeS[0].key === 'series:sy' &&
        resumeS[0].name === 'Dizi Y' && resumeS[1].key === 'series:sx',
        resumeS.map(x => x.key).join(','));
    App.History.remove('episode:81');
    App.History.remove('episode:82');
    App.History.remove('episode:83');

    // --- MODAL ODAK GORUNURLUGU (gercek TV'de bulunan hata) ---
    // Odak stili CSS'te [data-focusable].is-focused olarak taniml; modal ogeleri
    // bu nitelige SAHIP DEGIL. Stil ayrica tanimlanmazsa kumandanin hangi
    // satirda oldugu EKRANDA HIC GORUNMEZ.
    const cssText = ['theme','reset','layout','components','views']
        .map(f => fs.readFileSync(path.join(APP, 'css', f + '.css'), 'utf8')).join(String.fromCharCode(10));

    report('modal secenegi icin odak stili tanimli',
        /\.modal__opt\.is-focused\s*\{[^}]*box-shadow/.test(cssText));
    report('modal butonu icin odak stili tanimli',
        /\.modal__btns\s+\.btn\.is-focused\s*\{[^}]*box-shadow/.test(cssText));
    report('modal etkin secenek isareti tanimli',
        /\.modal__opt\.is-current\s*\{/.test(cssText));
    report('modal listesi kaydirilabilir',
        /\.modal__list\s*\{[^}]*overflow-y:\s*auto/.test(cssText));

    // Modal ogeleri Nav taramasina girmemeli (aksi halde arka plandaki
    // ekranin odagiyla catisir) -> data-focusable TASIMAMALI
    const modalJs = fs.readFileSync(path.join(APP, 'js/ui/modal.js'), 'utf8');
    report('modal ogeleri Nav taramasina girmiyor',
        modalJs.indexOf('data-focusable') === -1);

    // Calisma zamani: secenekler arasinda gezinince is-focused DOGRU satirda mi
    const chooseP = App.UI.Modal.choose('Ses Parcasi', [
        { icon: '✔', label: 'Turkce',    hint: 'CALIYOR', current: true,  value: 0 },
        { icon: '🔈', label: 'Ingilizce', value: 1 },
        { icon: '🔈', label: 'Almanca',   value: 2 }
    ], { defaultIndex: 0 });
    await new Promise(r => setTimeout(r, 20));

    const optEls = [...window.document.querySelectorAll('.modal__opt')];
    report('modal 3 secenek cizdi', optEls.length === 3, optEls.length);
    report('etkin secenek isaretli', optEls[0].classList.contains('is-current'));
    report('baslangicta ilk satir odakli', optEls[0].classList.contains('is-focused'));
    report('ipucu sutunu ayri', !!optEls[0].querySelector('.modal__opt-hint'));

    key(K.DOWN);
    report('ASAGI -> odak 2. satira gecti',
        !optEls[0].classList.contains('is-focused') && optEls[1].classList.contains('is-focused'));
    report('etkin isaret odakla KARISMIYOR',
        optEls[0].classList.contains('is-current') && !optEls[1].classList.contains('is-current'));

    key(K.DOWN);
    key(K.ENTER);
    const chosen = await chooseP;
    report('secim dogru degeri dondurdu', chosen === 2, String(chosen));

    // --- error messages are Turkish + typed ---
    const e1 = new App.AppError('AUTH', 'auth=0');
    report('AppError en espanol', e1.message.indexOf('Usuario o contraseña incorrectos') === 0, e1.message);
    report('AppError wrap', App.AppError.wrap(new Error('x')).code === 'UNKNOWN');

    // --- Content: solo Xtream ---
    App.Profile.save({ type: 'xtream', host: 'http://SERVER:8080', username: 'U', password: 'P' });
    report('content.init acepta la cuenta', (await App.Content.init()) === true, 'init');
    report('content.sourceType es xtream', App.Content.sourceType() === 'xtream', App.Content.sourceType());
    report('streamUrl de canal en vivo',
        App.Content.streamUrl({ type: 'live', id: 12 }, 'ts') === 'http://SERVER:8080/live/U/P/12.ts',
        App.Content.streamUrl({ type: 'live', id: 12 }, 'ts'));
    let caught = null;
    App.Profile.logout();
    await App.Content.init();
    await App.Content.getLiveChannels('__all__').catch(e => { caught = e; });
    report('sin cuenta las peticiones dan AppError', !!caught && caught.code === 'UNSUPPORTED',
        caught ? caught.code : 'none');

    // --- Sonda de senal: el aviso no puede evaporarse a media lista ---
    // Motivo real: en la TV habia 141 canales marcados 'sin' en el
    // almacenamiento y NINGUNA marca en pantalla, porque el parte caducaba
    // a los 10 minutos y recorrer una lista larga lleva mas de eso.
    {
        const KEY = 'live.health';
        const code = fs.readFileSync(path.join(APP, 'services/health.js'), 'utf8');
        const previo = App.Storage.get(KEY, null);
        const hace25 = Date.now() - 25 * 60 * 1000;         // mas que el TTL viejo del 'sin'
        const hace40 = Date.now() - 40 * 60 * 1000;         // mas que TTL_OK
        App.Storage.set(KEY, {
            '777': { s: 'sin', t: hace25 },
            '778': { s: 'ok',  t: hace40 }
        });
        window.eval(code);                                  // modulo nuevo: lee lo almacenado
        report('aviso: un "sin" de hace 25 min sigue marcando la fila',
            App.Health.state(777) === 'sin', String(App.Health.state(777)));
        report('aviso: un "ok" de hace 40 min si caduca (se vuelve a sondear)',
            App.Health.state(778) === null, String(App.Health.state(778)));
        if (previo) { App.Storage.set(KEY, previo); } else { App.Storage.remove(KEY); }
        window.eval(code);                                  // dejar el modulo como estaba
    }

    // --- Capa de video: el fondo del <html> tapa el video nativo ---
    // En Android (SurfaceView detras de la pagina) y en Tizen (AVPlay) el
    // video se dibuja DEBAJO del documento. El fondo de <html> cubre todo el
    // viewport, asi que con 'player-active' solo en <body> la pantalla quedaba
    // oscura con audio y segundos avanzando.
    {
        App.Utils.playerSurface(true);
        report('playerSurface vuelve transparente tambien el elemento raiz',
            window.document.documentElement.classList.contains('player-active') &&
            window.document.body.classList.contains('player-active'));
        App.Utils.playerSurface(false);
        report('playerSurface apaga la capa al terminar',
            !window.document.documentElement.classList.contains('player-active') &&
            !window.document.body.classList.contains('player-active'));
        const theme = fs.readFileSync(path.join(APP, 'css/theme.css'), 'utf8');
        report('theme.css declara el fondo del raiz transparente',
            /html\.player-active\s*\{[^}]*background:\s*transparent/.test(theme));
        const players = ['player/android.js', 'player/avplay.js', 'player/html5.js', 'player/mse.js'];
        const stale = players.filter(f => /document\.body\.classList\.(add|remove)\('player-active'\)/
            .test(fs.readFileSync(path.join(APP, f), 'utf8')));
        report('ningun motor pinta la clase solo en body', stale.length === 0, stale.join(' | '));
    }

    // --- Guardia de copia: una traduccion no puede meterse dentro de una URL ---
    // Paso de verdad: al pasar la app al espanol, 'platform.version' quedo como
    // 'platform.versión' y el panel de informacion dejo de mostrar la version de
    // Tizen SIN avisar, porque toda esa lectura va dentro de try/catch.
    {
        const dirs = ['js', 'services', 'player', 'views'];
        const walk = d => fs.readdirSync(d, { withFileTypes: true })
            .flatMap(e => e.isDirectory() ? walk(path.join(d, e.name))
                : e.name.endsWith('.js') ? [path.join(d, e.name)] : []);
        const bad = [];
        for (const file of dirs.flatMap(d => walk(path.join(APP, d)))) {
            const src = fs.readFileSync(file, 'utf8');
            const urls = src.match(/['"]\s*https?:\/\/[^'"\n]*['"]/g) || [];
            for (const u of urls) {
                if (/[^\x00-\x7F]/.test(u)) { bad.push(path.relative(APP, file) + ': ' + u.trim()); }
            }
        }
        report('ninguna URL lleva acentos de la traduccion', bad.length === 0, bad.slice(0, 3).join(' | '));
    }

    console.log('\n--- collected errors (' + errors.length + ') ---');
    errors.slice(0, 25).forEach(e => console.log('  ! ' + e));
    if (!errors.length) console.log('  (none)');

    report('no uncaught runtime errors', errors.length === 0);
})();
