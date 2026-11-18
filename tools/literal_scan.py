#!/usr/bin/env python3
"""Collect JS string literals (comments and regex literals excluded).

Usage: literal-scan.py <dir>
Prints one literal per line. Reused by check-strings.py and extract-tr.py.
"""
import os, re, sys

REGEX_PREV = set("=(,:![&|?{;+-*%<>~")
REGEX_WORDS = ("return", "typeof", "case", "in", "of", "delete", "void")


def regex_here(src, i):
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


def literals(src):
    """Yield (line, body)."""
    i, n, line = 0, len(src), 1
    while i < n:
        c = src[i]
        if c == "\n":
            line += 1
            i += 1
        elif src[i:i + 2] == "//":
            while i < n and src[i] != "\n":
                i += 1
        elif src[i:i + 2] == "/*":
            j = src.find("*/", i + 2)
            j = n if j < 0 else j + 2
            line += src.count("\n", i, j)
            i = j
        elif c == "/" and re.match(r"/[/*=]", src[i:i + 2]) is None and regex_here(src, i):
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


def walk(root):
    for dp, dns, fns in os.walk(root):
        dns[:] = [d for d in dns if d not in {".git", "tests", "tools", "node_modules", "build", ".gradle", "dist"}]
        for fn in sorted(fns):
            if not fn.endswith(".js"):
                continue
            p = os.path.join(dp, fn)
            src = open(p, encoding="utf-8").read()
            for line, body in literals(src):
                yield p, line, body


if __name__ == "__main__":
    root = sys.argv[1] if len(sys.argv) > 1 else "."
    for p, line, body in walk(root):
        print(f"{p}:{line}\t{body}")
