/* Shared regression gate. Test-only dependencies never enter the APK allowlist. */
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const acorn = require('acorn');
const ROOT = path.resolve(__dirname, '..');
const REPORT = path.join(ROOT, 'android/build/reports/shared-tests');
const runtimeDirs = ['js', 'services', 'player', 'views'];
const suites = ['unit', 'nav', 'e2e', 'qr', 'subtitles', 'android'];

if (process.argv.includes('--coverage')) {
    const args = [require.resolve('c8/bin/c8.js'), '--cwd=' + ROOT, '--all',
        ...runtimeDirs.map(dir => '--include=' + dir + '/**/*.js'),
        '--report-dir=' + path.join(ROOT, 'android/build/reports/shared-coverage'),
        '--reporter=text', '--reporter=json-summary', '--reporter=html',
        '--check-coverage', '--lines=80', '--statements=80', '--functions=80', '--branches=80',
        process.execPath, __filename, '--covered'];
    process.exit(spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' }).status || 0);
}
function files(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const p = path.join(dir, entry.name);
        return entry.isDirectory() ? files(p) : p.endsWith('.js') ? [p] : [];
    });
}
let syntaxErrors = 0, sources = runtimeDirs.flatMap(dir => files(path.join(ROOT, dir)));
for (const file of sources) {
    try { acorn.parse(fs.readFileSync(file, 'utf8'), { ecmaVersion: 5 }); }
    catch (e) { syntaxErrors++; console.error(path.relative(ROOT, file) + ': ' + e.message); }
}
console.log('ES5 syntax: ' + (sources.length - syntaxErrors) + '/' + sources.length + ' sources passed');
if (syntaxErrors) process.exit(1);
fs.mkdirSync(REPORT, { recursive: true });
function run(name) {
    return new Promise(resolve => {
        const child = spawn(process.execPath, ['-r', path.join(__dirname, 'coverage-runtime.cjs'), path.join(__dirname, name + '.test.js')], { cwd: ROOT });
        let output = '', timedOut = false;
        const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, 120000);
        child.stdout.on('data', data => { output += data; });
        child.stderr.on('data', data => { output += data; });
        child.on('error', e => { output += e.stack; });
        child.on('close', code => {
            clearTimeout(timer);
            const result = { name, passed: (output.match(/^PASS\s/gm) || []).length,
                failed: (output.match(/^FAIL\s/gm) || []).length, exit: code, timedOut };
            fs.writeFileSync(path.join(REPORT, name + '.log'), output);
            console.log(name + ': ' + result.passed + ' passed, ' + result.failed + ' failed, exit=' + code);
            if (code !== 0 || timedOut) console.error(output);
            resolve(result);
        });
    });
}
(async () => {
    const results = await Promise.all(suites.map(run));
    const copy = spawnSync('python3', [path.join(ROOT, 'tools/check-leftovers.py')], { cwd: ROOT, encoding: 'utf8' });
    fs.writeFileSync(path.join(REPORT, 'leftovers.log'), (copy.stdout || '') + (copy.stderr || ''));
    console.log((copy.stdout || '').trim());
    const summary = { syntax: { passed: sources.length, failed: 0 }, results,
        leftoversExit: copy.status, date: new Date().toISOString() };
    fs.writeFileSync(path.join(REPORT, 'summary.json'), JSON.stringify(summary, null, 2));
    if (copy.status !== 0 || results.some(r => r.exit !== 0 || r.failed || r.timedOut)) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
