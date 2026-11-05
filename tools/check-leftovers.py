#!/usr/bin/env python3
"""Lista los literales turcos del upstream que siguen igual en este arbol.

Uso: python3 tools/check-leftovers.py [/tmp/upcheck]
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import literal_scan as ls

BASE = sys.argv[1] if len(sys.argv) > 1 else "/tmp/upcheck"
HERE = os.path.dirname(os.path.abspath(__file__))

TR_CHARS = set("çğıöşüÇĞİŞÖÜ")
words = set()
with open(os.path.join(HERE, "tr-words.txt"), encoding="utf-8") as fh:
    for raw in fh:
        w = raw.strip()
        if w:
            words.add(w.lower())


def looks_turkish(body):
    if any(c in TR_CHARS for c in body):
        return True
    clean = body.replace("\\n", " ").replace("\\'", " ").replace('\\"', " ")
    for chunk in clean.replace(",", " ").split():
        tok = "".join(c for c in chunk.lower() if c.isalpha())
        if tok in words:
            return True
    return False


now = {}
for p, line, body in ls.walk("."):
    now.setdefault(body.strip(), (p, line))

left = []
for p, line, body in ls.walk(BASE):
    key = body.strip()
    if len(key) < 2 or not looks_turkish(key) or key not in now:
        continue
    left.append((now[key][0], now[key][1], key))

left.sort()
for p, line, key in left:
    print("%s:%d\t%s" % (p, line, key.replace("\n", "\\n")))
print("# %d literales turcos siguen en el arbol" % len(left), file=sys.stderr)
