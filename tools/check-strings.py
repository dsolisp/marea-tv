#!/usr/bin/env python3
"""Report Turkish left in string literals and HTML text (user-visible surface).

Uses a real scanner (comments, escapes, template literals) instead of one regex,
because an apostrophe inside a comment shifts regex matching for the rest of the
file and silently hides literals.
"""
import os, re, sys

SKIP = {".git", "tests", "tools", "node_modules"}
EXT = {".js", ".html"}
WORDS = set(open("tools/tr-words.txt", encoding="utf-8").read().split())
WORD_RE = re.compile(r"[^\W\d_]+", re.UNICODE)
TR_CHARS = "çğıöşüÇĞİŞÖÜ"
TEXT = re.compile(r">(?P<body>[^<>{}<\n]{2,400})<")


REGEX_PREV = set("=(,:![&|?{;+-*%<>~")
REGEX_WORDS = ("return", "typeof", "case", "in", "of", "delete", "void")


def regex_here(src, i):
    """True when the slash at i opens a regex literal, not a division."""
    k = i - 1
    while k >= 0 and src[k] in " \t":
        k -= 1
    if k < 0:
        return True
    if src[k] in REGEX_PREV:
        return True
    if src[k].isalpha():
        word = ""
        while k >= 0 and (src[k].isalnum() or src[k] in "_$"):
            word = src[k] + word
            k -= 1
        return word in REGEX_WORDS
    return False



def turkish(s):
    if any(c in TR_CHARS for c in s):
        return True
    return any(w in WORDS for w in (t.lower() for t in WORD_RE.findall(s)))


def literals(src):
    """Yield (line, body) for every JS string literal, skipping comments."""
    i, n, line = 0, len(src), 1
    while i < n:
        c = src[i]
        if c == "\n":
            line += 1
            i += 1
        elif c == "/" and src[i:i + 2] == "//":
            while i < n and src[i] != "\n":
                i += 1
        elif c == "/" and src[i:i + 2] == "/*":
            j = src.find("*/", i + 2)
            j = n if j < 0 else j + 2
            line += src.count("\n", i, j)
            i = j
        elif c == "/" and re.match(r"/[/*=]", src[i:i + 2]) is None and regex_here(src, i):
            # regex literal: consume to the closing slash, honouring classes
            j, cls = i + 1, False
            while j < n:
                ch = src[j]
                if ch == "\\":
                    j += 2
                    continue
                if ch == "\n":
                    break
                if ch == "[":
                    cls = True
                elif ch == "]":
                    cls = False
                elif ch == "/" and not cls:
                    break
                j += 1
            i = j + 1
        elif c in "'\"`":
            q, j, start_line, buf = c, i + 1, line, []
            while j < n:
                ch = src[j]
                if ch == "\\":
                    buf.append(src[j:j + 2])
                    j += 2
                    continue
                if ch == q:
                    break
                if ch == "\n":
                    line += 1
                buf.append(ch)
                j += 1
            yield start_line, "".join(buf)
            i = j + 1
        else:
            i += 1


hits = []
for dp, dns, fns in os.walk("."):
    dns[:] = [d for d in dns if d not in SKIP]
    for fn in sorted(fns):
        ext = os.path.splitext(fn)[1]
        if ext not in EXT:
            continue
        p = os.path.join(dp, fn)
        src = open(p, encoding="utf-8").read()
        if ext == ".js":
            for line, body in literals(src):
                if len(body.strip()) >= 2 and turkish(body):
                    hits.append((p, line, body))
        else:
            for m in TEXT.finditer(src):
                body = m.group("body")
                if len(body.strip()) >= 2 and turkish(body):
                    line = src.count("\n", 0, m.start("body")) + 1
                    hits.append((p, line, body))

seen = set()
for p, line, body in hits:
    if (p, body.strip()) in seen:
        continue
    seen.add((p, body.strip()))
    print(f"{p}:{line}\t{body[:160]}")

by_file = {}
for p, _l, _b in hits:
    by_file[p] = by_file.get(p, 0) + 1
print(f"# {len(seen)} unique / {len(hits)} hits in {len(by_file)} files", file=sys.stderr)
