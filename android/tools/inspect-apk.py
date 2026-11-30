#!/usr/bin/env python3
"""Verify packaged shared assets/privacy and deliver the debug-signed sideload APK."""
from pathlib import Path
import hashlib
import json
import os
import re
import shutil
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[2]
APK = ROOT / 'android/app/build/outputs/apk/debug/app-debug.apk'
SDK = Path(os.environ.get('ANDROID_HOME', str(Path.home() / 'Library/Android/sdk')))
TOOLS = SDK / 'build-tools/36.1.0'
assert APK.is_file(), 'Run assembleDebug first'
with zipfile.ZipFile(APK) as archive:
    names = archive.namelist()
    assets = sorted(n for n in names if n.startswith('assets/'))
    expected = set()
    excluded_js = {'diag.js', 'avplay.js', 'seekcheck.js', 'mkv.js', 'fmp4.js', 'mse.js'}
    for folder in ('css', 'js', 'views', 'services', 'player'):
        ext = '*.css' if folder == 'css' else '*.js'
        iterator = (ROOT / folder).rglob(ext) if folder == 'js' else (ROOT / folder).glob(ext)
        expected.update('assets/web/' + p.relative_to(ROOT).as_posix() for p in iterator if p.name not in excluded_js)
    expected.update('assets/web/' + p for p in ('index.html', 'assets/icon.png', 'assets/icon.svg', 'assets/splash.jpg', 'assets/splash.svg'))
    assert set(assets) == expected, 'APK asset allowlist differs: ' + str(set(assets) ^ expected)
    native_libs = sorted(n for n in names if n.startswith('lib/'))
    allowed_so = {'libffmpegJNI.so'}
    unexpected_libs = [n for n in native_libs if Path(n).name not in allowed_so]
    assert not unexpected_libs, 'Unexpected native ABI libraries: ' + str(unexpected_libs)
    for name in assets:
        if name.endswith('index.html'):
            entry = archive.read(name).decode('utf-8')
            assert not re.search(r'<script\b[^>]*\bsrc\s*=\s*[\"\x27]\$WEBAPIS', entry, re.I)
            assert 'width=1920' in entry and 'width=device-width' not in entry and "frame-src 'none'" in entry
            assert entry == (ROOT / 'android/app/build/generated/marea/assets/web/index.html').read_text()
        else:
            assert archive.read(name) == (ROOT / name.removeprefix('assets/web/')).read_bytes(), 'Stale asset: ' + name
    assert not any(re.search(r'(cuentas\.txt|presets\.json|synthetic|androidTest|node_modules|\.git/)', n) for n in assets)
    # Runtime strings may contain placeholder URLs, but never credential-bearing account records.
    for name in assets:
        if not name.endswith(('.js', '.html')): continue
        content = archive.read(name).decode('utf-8')
        assert not re.search(r'"host"\s*:\s*"https?://[^\"]+"\s*,\s*"username"\s*:', content), 'Account record in ' + name

signature = subprocess.check_output([str(TOOLS / 'apksigner'), 'verify', '--verbose', '--print-certs', str(APK)], text=True)
assert 'CN=Android Debug' in signature and 'Verified using v2 scheme (APK Signature Scheme v2): true' in signature
badging = subprocess.check_output([str(TOOLS / 'aapt'), 'dump', 'badging', str(APK)], text=True)
# La version esperada se lee del gradle, no de un literal: un literal aqui fue
# lo que permitio publicar un APK viejo diciendo ser el nuevo.
gradle_src = (ROOT / 'android/app/build.gradle').read_text()
decl = re.search(r"versionCode\s+(\d+)[^\n]*\n\s*versionName\s+'([^']+)'", gradle_src)
assert decl, 'versionCode/versionName not declared in android/app/build.gradle'
expected_badge = "name='tv.marea.app' versionCode='%s' versionName='%s'" % (decl.group(1), decl.group(2))
assert expected_badge in badging, 'APK version differs from build.gradle: ' + expected_badge
assert "sdkVersion:'24'" in badging and "targetSdkVersion:'35'" in badging
assert "leanback-launchable-activity: name='tv.marea.app.MainActivity'" in badging
assert "uses-feature-not-required: name='android.hardware.touchscreen'" in badging
assert 'READ_EXTERNAL_STORAGE' not in badging and 'WRITE_EXTERNAL_STORAGE' not in badging
manifest = subprocess.check_output([str(TOOLS / 'aapt'), 'dump', 'xmltree', str(APK), 'AndroidManifest.xml'], text=True)
assert re.search(r'allowBackup.*0x0', manifest) and re.search(r'hardwareAccelerated.*0xffffffff', manifest)
sha = hashlib.sha256(APK.read_bytes()).hexdigest()
dest = ROOT / 'dist/marea-tv-android.apk'
dest.parent.mkdir(exist_ok=True)
shutil.copyfile(APK, dest)
assert hashlib.sha256(dest.read_bytes()).hexdigest() == sha
report = ROOT / 'android/build/reports/apk-inspection'
report.mkdir(parents=True, exist_ok=True)
for name, text in [('signature.txt', signature), ('manifest.txt', manifest), ('badging.txt', badging)]:
    (report / name).write_text(text)
badge = re.search(r"versionCode='(\d+)' versionName='([^']+)'", badging)
result = dict(package='tv.marea.app', version=badge.group(2), versionCode=int(badge.group(1)), signing='debug',
              bytes=dest.stat().st_size, sha256=sha, assets=len(assets), nativeAbiLibraries=len(native_libs),
              artifact=str(dest), checked='asset allowlist, exact shared bytes, entry, privacy, manifest, v2 debug signature')
(report / 'summary.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result, indent=2))
