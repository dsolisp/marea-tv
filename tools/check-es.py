#!/usr/bin/env python3
"""Inverse check: user-visible literals with >=4 words that contain no Spanish
function word. Catches Turkish leftovers the word list misses (inflected forms)."""
import os, re, sys

SKIP = {".git", "tests", "tools", "node_modules"}
EXT = {".js", ".html"}
SQ = re.compile(r"'(?P<body>(?:[^'\\\n]|\\.){4,400})'")
DQ = re.compile(r'"(?P<body>(?:[^"\\\n]|\\.){4,400})"')
TEXT = re.compile(r">(?P<body>[^<>{}<\n]{4,400})<")
WORD = re.compile(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+", re.UNICODE)
ES = set("""de la el los las que con para una uno del al por se su sus tu tus no es en
y o a un como mas muy sin si lo le les esta este esto estos estas ese esa eso
hay ya te me mi al cuando donde pero también tambien puede puedes todo todos
toda todas tiene tienen ser son está estan estar haz hacer ver""".split())
TRISH = re.compile(r"\b(yok|icin|ile|veya|degil|gibi|kadar|daha|sonra|once|hata|"
                   r"lutfen|kayit|silin|eklen|ayar|kanal|film|dizi|hesap|"
                   r"sunuc|baglan|altyaz|oynat|secim|onbellek|goster|bulun)\w*", re.I)


def suspicious(b):
    words = [w.lower() for w in WORD.findall(b)]
    if len(words) < 4:
        return None
    if any(w in ES for w in words):
        return None
    m = TRISH.search(b)
    return m.group(0) if m else "?"


for dp, dns, fns in os.walk("."):
    dns[:] = [d for d in dns if d not in SKIP]
    for fn in sorted(fns):
        if os.path.splitext(fn)[1] not in EXT:
            continue
        p = os.path.join(dp, fn)
        src = open(p, encoding="utf-8").read()
        for rx in (SQ, DQ, TEXT):
            for m in rx.finditer(src):
                b = m.group("body")
                hit = suspicious(b)
                if hit is None:
                    continue
                line = src.count("\n", 0, m.start("body")) + 1
                print(f"{p}:{line}\t[{hit}]\t{b[:120]}")
