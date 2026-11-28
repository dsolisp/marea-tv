/* Captura de referencia para la comparación §54 (no se empaqueta en el APK).
 * Renderiza la UI compartida en Chromium headless contra el proveedor simulado
 * y guarda ref-*.png junto a las capturas Android.
 * Uso: node tests/mock-provider-server.js 8090   (en otra terminal)
 *      node tests/capture-reference.mjs          (capturas ref-*)
 *      node tests/capture-reference.mjs sheet    (foto de contact-sheet.html)
 */
'use strict';
const path = require('path');
const { createRequire } = require('module');
/* PLAYWRIGHT_PKG apunta a un package.json con Playwright instalado. */
const req = createRequire(process.env.PLAYWRIGHT_PKG || path.join(__dirname, 'package.json'));
const { chromium } = req('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'android/build/reports/side-by-side');
const URL = 'http://127.0.0.1:8090/';

async function main() {
    const mode = process.argv[2] || 'refs';
    const ctx = await chromium.launchPersistentContext(path.join(ROOT, 'android/build/.chrome-profile'), {
        headless: true,
        viewport: { width: 1920, height: 1080 },
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required']
    });
    const page = ctx.pages()[0] || await ctx.newPage();
    page.on('pageerror', (e) => console.log('PAGEERROR: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') { console.log('CONSOLE: ' + m.text().slice(0, 300)); } });
    const shot = (n) => page.screenshot({ path: path.join(OUT, n) });

    if (mode === 'sheet') {
        await page.goto(URL + 'android/build/reports/side-by-side/contact-sheet.html');
        await page.waitForTimeout(1200);
        await page.screenshot({ path: path.join(OUT, 'side-by-side.png'), fullPage: true });
        console.log('sheet ok');
        await ctx.close();
        return;
    }

    await page.goto(URL, { waitUntil: 'commit' });
    await page.waitForTimeout(600);
    await shot('ref-splash.png');
    console.log('splash ok');

    await page.waitForSelector('input[placeholder="USUARIO"]', { timeout: 20000 });
    await shot('ref-login.png');
    console.log('login ok');

    await page.fill('input[placeholder="http://SERVIDOR:PUERTO"]', URL.replace(/\/$/, ''));
    await page.fill('input[placeholder="USUARIO"]', 'demo');
    await page.fill('input[placeholder="CONTRASEÑA"]', 'demo');
    await page.locator('text=Conectar').first().click();
    try {
        await page.waitForSelector('text=TV en vivo', { timeout: 30000 });
    } catch (e) {
        await shot('ref-debug.png');
        console.log('BODY: ' + (await page.evaluate(() => document.body.innerText)).slice(0, 900).replace(/\n+/g, ' | '));
        throw e;
    }
    await page.waitForTimeout(1200);
    await shot('ref-home.png');
    console.log('home ok');

    await page.locator('text=TV en vivo').first().click();
    try {
        await page.waitForSelector('text=Canal Deportes 1', { timeout: 4000 });
    } catch (e) {
        await page.locator('text=Deportes').first().click();
        await page.waitForSelector('text=Canal Deportes 1', { timeout: 10000 });
    }
    await page.waitForTimeout(800);
    await shot('ref-live.png');
    console.log('live ok');

    await page.locator('text=Canal Deportes 1').first().click();
    await page.waitForTimeout(4500);
    await shot('ref-player.png');
    console.log('player ok');

    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    await page.keyboard.press('Escape');
    await page.waitForSelector('text=Ajustes', { timeout: 10000 });
    await page.locator('text=Ajustes').first().click();
    await page.waitForTimeout(1200);
    await shot('ref-settings.png');
    console.log('settings ok');

    await ctx.close();
}

main().catch((e) => { console.error('FALLO: ' + e.message); process.exit(1); });