#!/usr/bin/env python3
"""Apply the es dictionary to widget string literals.

Matches whole literals only, so identifiers, regexes and comments are left
untouched. Trailing escape sequences and surrounding whitespace are kept from
the original literal; only the text itself is replaced.
"""
import os, re, sys

SKIP_DIRS = {".git", "tests", "tools", "node_modules"}
EXT = {".js", ".html"}
SQ = re.compile(r"'(?P<body>(?:[^'\\\n]|\\.){1,400})'")
DQ = re.compile(r'"(?P<body>(?:[^"\\\n]|\\.){1,400})"')
TEXT = re.compile(r">(?P<body>[^<>{}]{2,400})<")
TAIL = re.compile(r"(?:\\[nrt]|\s)+$")


def key(text):
    """Lookup key: escaped quotes folded away, trailing escapes dropped."""
    flat = text.replace("\\'", "'").replace('\\"', '"')
    flat = re.sub(r"(?:\\[nrt])+$", "", flat)
    return re.sub(r"\s+", " ", flat).strip()


def load_map(path="tools/i18n-es.tsv"):
    table = {}
    for raw in open(path, encoding="utf-8"):
        line = raw.rstrip("\n")
        if not line or line.startswith("#") or "\t" not in line:
            continue
        tr, es = line.split("\t", 1)
        table[key(tr)] = es
    return table


MAP = load_map()


def swap(body, quote="'"):
    if quote == ">":
        core, lead, tail = key(body), "", ""
    else:
        core = key(body)
        lead = body[: len(body) - len(body.lstrip())]
        tail = TAIL.search(body)
        tail = tail.group(0) if tail else ""
    if not core:
        return None
    es = MAP.get(core)
    if es is None:
        return None
    if quote == '"' and '"' in es:
        es = es.replace('"', '\\"')
    return lead + es + tail


def run(write=False):
    total = files = 0
    for dp, dns, fns in os.walk("."):
        dns[:] = [d for d in dns if d not in SKIP_DIRS]
        for fn in fns:
            if os.path.splitext(fn)[1] not in EXT:
                continue
            p = os.path.join(dp, fn)
            src = open(p, encoding="utf-8").read()
            hits = [0]

            def repl(m, q):
                out = swap(m.group("body"), q)
                if out is None:
                    return m.group(0)
                hits[0] += 1
                return m.group(0)[:1] + out + m.group(0)[-1:] if q == ">" else q + out + q

            new = SQ.sub(lambda m: repl(m, "'"), src)
            new = DQ.sub(lambda m: repl(m, '"'), new)
            new = TEXT.sub(lambda m: repl(m, ">"), new)
            if hits[0]:
                total += hits[0]
                files += 1
                if write:
                    open(p, "w", encoding="utf-8").write(new)
                print(f"{hits[0]:4d}  {p}")
    print(f"# {total} replacements in {files} files", file=sys.stderr)


if __name__ == "__main__":
    run(write="--write" in sys.argv)
