#!/usr/bin/env python3
"""Report Turkish left in string literals and HTML text (user-visible surface).

Single-line only, and prints file:line so hits are easy to act on.
"""
import os, re, sys

SKIP = {".git", "tests", "tools", "node_modules"}
EXT = {".js", ".html"}
SQ = re.compile(r"'(?P<body>(?:[^'\\\n]|\\.){1,400})'")
DQ = re.compile(r'"(?P<body>(?:[^"\\\n]|\\.){1,400})"')
TEXT = re.compile(r">(?P<body>[^<>{}<\n]{2,400})<")
WORDS = set(open("tools/tr-words.txt", encoding="utf-8").read().split())
WORD_RE = re.compile(r"[^\W\d_]+", re.UNICODE)
TR_CHARS = "çğıöşüÇĞİŞÖÜ"


def turkish(s):
    if any(c in TR_CHARS for c in s):
        return True
    return any(w in WORDS for w in (t.lower() for t in WORD_RE.findall(s)))


hits = []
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
                if len(b.strip()) < 2 or not turkish(b):
                    continue
                line = src.count("\n", 0, m.start("body")) + 1
                hits.append((p, line, b))

seen = set()
for p, line, b in hits:
    if (p, b.strip()) in seen:
        continue
    seen.add((p, b.strip()))
    print(f"{p}:{line}\t{b[:150]}")

by_file = {}
for p, _l, _b in hits:
    by_file[p] = by_file.get(p, 0) + 1
print(f"# {len(seen)} unique turkish strings / {len(hits)} hits in {len(by_file)} files", file=sys.stderr)
