#!/usr/bin/env python3
"""Every original Turkish literal from upstream that is still present verbatim
in the tree is an untranslated string. Definite leftover test."""
import os, sys

SKIP = {".git", "tests", "tools", "node_modules"}
corpus = {}
for raw in open("tools/i18n-tr-strings.tsv", encoding="utf-8"):
    if "\t" not in raw:
        continue
    tr, where = raw.rstrip("\n").split("\t", 1)
    tr = tr.strip()
    if len(tr) >= 3:
        corpus[tr] = where.strip()

# also the extended Spanish dictionary must cover every remaining literal
dico = set()
for raw in open("tools/i18n-es.tsv", encoding="utf-8"):
    if "\t" in raw and not raw.startswith("#"):
        dico.add(raw.split("\t", 1)[0].strip())

alive = []
for dp, dns, fns in os.walk("."):
    dns[:] = [d for d in dns if d not in SKIP]
    for fn in sorted(fns):
        if os.path.splitext(fn)[1] not in (".js", ".html"):
            continue
        p = os.path.join(dp, fn)
        src = open(p, encoding="utf-8").read()
        for tr in corpus:
            if tr in src:
                alive.append((p, tr, src.count("\n", 0, src.find(tr)) + 1))

for p, tr, line in alive:
    print(f"{p}:{line}\t{tr[:140]}")
print(f"# {len(alive)} original Turkish literals still in the tree", file=sys.stderr)
