/* Comprobación de geometría del Inicio (no se empaqueta en el APK).
 *
 * Mide en Chromium headless, a 1920x1080 y con el proveedor simulado, las dos
 * reglas que el dueño reportó rotas:
 *   1. El foco de una tarjeta crece (scale) y su halo llega a ~29px; nada de
 *      eso puede quedar cortado por la caja de recorte del body.
 *   2. Con la barra de acciones puesta, la última fila entra completa sin
 *      deslizar, y el historial no puede empujarla debajo de la barra.
 *
 * Uso: node tests/mock-provider-server.js 8090        (en otra terminal)
 *      node tests/home-fit.js
 * Sale con código distinto de cero si alguna regla se rompe.
 */
'use strict';
const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');

/* Playwright es un navegador completo, no una dependencia de las suites ES5, así
 * que no vive en tests/package.json. Se busca aquí y, si no, en el workspace de
 * al lado. Sin navegador no hay nada que medir: se sale con código 2 y un mensaje
 * claro, no con un require ilegible. */
function loadChromium() {
    /* PLAYWRIGHT_PKG apunta a un package.json de otro workspace, si hace falta. */
    const orígenes = [
        path.join(__dirname, 'package.json'),
        process.env.PLAYWRIGHT_PKG,
    ].filter(Boolean);
    for (const g of orígenes) {
        try { return createRequire(g)('playwright').chromium; } catch (e) { /* otro origen */ }
    }
    console.error('Falta Playwright: npm --prefix tests i playwright o corre la '
        + 'comprobación desde un workspace que ya lo tenga.');
    process.exit(2);
}
const chromium = loadChromium();

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'android/build/reports/home-fit');
const URL = 'http://127.0.0.1:8090/';

/* Halo de --focus-glow: 0.22rem de anillo + 1.6rem de desenfoque. */
const HALO_MIN = 26;
/* Colchón mínimo entre la última tarjeta y la barra de acciones. */
const BARRA_MIN = 24;

const fallos = [];
function check(nombre, ok, detalle) {
    console.log((ok ? 'PASS  ' : 'FAIL  ') + nombre + (detalle ? '  :: ' + detalle : ''));
    if (!ok) { fallos.push(nombre + ' ' + detalle); }
}

async function abrirInicio(ctx, conHistorial) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log('PAGEERROR: ' + e.message));
    await page.goto(URL, { waitUntil: 'commit' });
    await page.waitForSelector('.hcard, input[placeholder="USUARIO"]', { timeout: 45000 });

    if (await page.locator('input[placeholder="USUARIO"]').count()) {
        await page.fill('input[placeholder="http://SERVIDOR:PUERTO"]', URL.replace(/\/$/, ''));
        await page.fill('input[placeholder="USUARIO"]', 'demo');
        await page.fill('input[placeholder="CONTRASEÑA"]', 'demo');
        /* El acceso se dispara con la semántica del control (Nav.bind), no con
           un click de DOM. */
        await page.evaluate(() => {
            const b = document.querySelector('.login__actions .btn--primary');
            window.App.Nav.focus(b);
            window.App.Nav.activate();
        });
    }
    await page.waitForSelector('.hcard', { timeout: 45000 });
    await page.waitForTimeout(1200);
    /* Sesión restaurada sin catálogo: el splash sigue montado sobre el Inicio. */
    await page.evaluate(() => {
        const s = document.getElementById('splash');
        if (s && s.parentNode) { s.parentNode.removeChild(s); }
    });

    await page.evaluate((lleno) => {
        window.App.History.clear();
        if (!lleno) { return; }
        const tipos = ['movie', 'episode', 'live'];
        for (let i = 0; i < 12; i++) {
            window.App.History.push({
                key: 'fit-' + i, type: tipos[i % 3], id: 'f' + i,
                name: 'CULTURA HD | DISCOVERY SCIENCE ' + i, logo: '', durationSecs: 3600
            });
            window.App.History.updatePosition('fit-' + i, 900, 3600);
        }
    }, conHistorial);
    await page.waitForTimeout(800);
    return page;
}

(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const ctx = await chromium.launchPersistentContext(path.join(ROOT, 'android/build/.chrome-fit'), {
        headless: true, viewport: { width: 1920, height: 1080 },
        args: ['--no-sandbox', '--disable-dev-shm-usage']
    });

    for (const conHistorial of [true, false]) {
        const etiqueta = conHistorial ? 'con historial' : 'sin historial';
        const page = await abrirInicio(ctx, conHistorial);

        const repo = await page.evaluate(() => {
            const box = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
            const body = document.querySelector('.body--home');
            const bar = document.querySelector('.actionbar');
            const cards = Array.from(document.querySelectorAll('.hcard'));
            return {
                clip: box(body), scrollH: body.scrollHeight, clientH: body.clientHeight,
                barra: bar ? Math.round(bar.getBoundingClientRect().top) : innerHeight,
                ultimaFila: Math.max.apply(null, cards.map((c) => Math.round(c.getBoundingClientRect().bottom))),
                tiles: document.querySelectorAll('.rail__tile').length
            };
        });
        await page.evaluate(() => window.App.Nav.clear());
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(OUT, 'reposo-' + (conHistorial ? 'lleno' : 'vacio') + '.png') });

        check('el Inicio entra sin deslizar (' + etiqueta + ')',
            repo.scrollH <= repo.clientH + 1, 'scrollH=' + repo.scrollH + ' clientH=' + repo.clientH);
        check('la última fila queda encima de la barra (' + etiqueta + ')',
            repo.ultimaFila + BARRA_MIN <= repo.barra, 'fila=' + repo.ultimaFila + ' barra=' + repo.barra);

        /* Foco real tarjeta por tarjeta: cuanto crece fuera de la caja de recorte. */
        const n = await page.evaluate(() => document.querySelectorAll('.hcard').length);
        /* Peor caso por lado: cuanto crece el foco FUERA de la caja de recorte.
           Negativo = holgura dentro de la caja, que es lo que queremos. */
        const peores = [-1e9, -1e9, -1e9, -1e9];
        for (let i = 0; i < n; i++) {
            await page.evaluate((idx) => { window.App.Nav.focus(document.querySelectorAll('.hcard')[idx]); }, i);
            await page.waitForTimeout(320);
            const m = await page.evaluate(() => {
                const f = document.querySelector('.hcard.is-focused');
                const b = document.querySelector('.body--home').getBoundingClientRect();
                const r = f.getBoundingClientRect();
                return [b.left - r.left, b.top - r.top, r.right - b.right, r.bottom - b.bottom].map(Math.round);
            });
            for (let k = 0; k < 4; k++) { peores[k] = Math.max(peores[k], m[k]); }
            if (i === 0 || i === n - 1) {
                await page.screenshot({ path: path.join(OUT, 'foco-' + (i ? 'derecha' : 'izquierda') + '-' + (conHistorial ? 'lleno' : 'vacio') + '.png') });
            }
        }
        const holgura = peores.map((v) => -v);
        check('el halo del foco no se recorta (' + etiqueta + ')',
            peores[0] <= -HALO_MIN && peores[2] <= -HALO_MIN && peores[3] <= -HALO_MIN,
            'holgura izq/arriba/der/abajo=' + holgura.join('/'));

        /* El carrusel tiene que dejar alcanzar el último título. */
        if (repo.tiles > 1) {
            const nombres = await page.evaluate(() => {
                return Array.from(document.querySelectorAll('.rail__name')).map((n) => {
                    const cs = window.getComputedStyle(n);
                    const linea = parseFloat(cs.lineHeight) ||
                        (parseFloat(cs.fontSize) * 1.25);
                    return { caja: n.clientHeight, dosLineas: Math.round(linea * 2) };
                });
            });
            const cortados = nombres.filter((x) => x.caja + 1 < x.dosLineas);
            check('las dos líneas del título del carrusel caben (' + etiqueta + ')',
                !cortados.length,
                nombres.length + ' títulos, caja=' + (nombres[0] ? nombres[0].caja + 'px para ' + nombres[0].dosLineas + 'px' : 'sin títulos'));

            await page.evaluate(() => {
                const t = document.querySelectorAll('.rail__tile');
                window.App.Nav.focus(t[t.length - 1]);
            });
            await page.waitForTimeout(400);
            const ultimo = await page.evaluate(() => {
                const f = document.querySelector('.rail__tile.is-focused').getBoundingClientRect();
                return { derecha: Math.round(f.right), w: Math.round(f.width) };
            });
            check('el último título del carrusel se alcanza (' + etiqueta + ')',
                ultimo.derecha <= 1920, 'borde derecho=' + ultimo.derecha);
            await page.screenshot({ path: path.join(OUT, 'carrusel-ultimo-' + (conHistorial ? 'lleno' : 'vacio') + '.png') });
        }
        await page.close();
    }

    console.log('\n=== ' + (fallos.length ? fallos.length + ' FALLOS' : 'todo en orden') + ' ===');
    await ctx.close();
    process.exit(fallos.length ? 1 : 0);
})().catch((e) => { console.error('FALLO: ' + e.message); process.exit(1); });
