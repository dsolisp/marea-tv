#!/usr/bin/env python3
"""Generate credential-free fixtures in androidTest assets only. Requires ffmpeg."""
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'app/src/androidTest/assets'
OUT.mkdir(parents=True, exist_ok=True)
ffmpeg = shutil.which('ffmpeg')
if not ffmpeg:
    raise SystemExit('Install ffmpeg to regenerate instrumentation fixtures.')
spanish = OUT / 'synthetic.es.srt'
english = OUT / 'synthetic.en.srt'
spanish.write_text('1\n00:00:01,000 --> 00:00:09,000\nSubtítulo sintético\n\n2\n00:00:11,000 --> 00:00:18,000\nSegunda escena\n', encoding='utf-8')
english.write_text('1\n00:00:01,000 --> 00:00:09,000\nSynthetic subtitle\n\n2\n00:00:11,000 --> 00:00:18,000\nSecond scene\n', encoding='utf-8')
subprocess.run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000',
    '-i', str(spanish), '-i', str(english),
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s', '-map', '4:s',
    '-t', '20', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32',
    '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-b:a', '32k', '-c:s', 'srt',
    '-metadata:s:a:0', 'language=spa', '-metadata:s:a:1', 'language=eng',
    '-metadata:s:s:0', 'language=spa', '-metadata:s:s:1', 'language=eng',
    str(OUT / 'synthetic.mkv')], check=True)
print('Generated androidTest-only synthetic.mkv:', (OUT / 'synthetic.mkv').stat().st_size, 'bytes')
