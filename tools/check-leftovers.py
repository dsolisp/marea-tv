#!/usr/bin/env python3
"""Caza turco que sigue en la superficie visible del widget.

Uso:
    python3 tools/check-leftovers.py              # solo literales (lo que ve el usuario)
    python3 tools/check-leftovers.py <dir>        # revisar otro arbol (por ejemplo el HEAD)
    python3 tools/check-leftovers.py --comments    # tambien los comentarios
    python3 tools/check-leftovers.py --quiet        # solo el recuento; exit 1 si hay restos

Por que no basta un diccionario de palabras con tildes: el upstream escribe su
interfaz plegada al ASCII ("Canli TV", "SONUCLAR", "ETKIN", "saniye"), asi que
cualquier lista basada en c g  6 u  se pierde. Aqui se compara token por token
contra tools/tr-words.txt, vocabulario turco derivado del propio upstream
(lexicas del upstream menos los token tecnicos que tambien son identificadores
nuestros, menos el ingles comun).

Los literales se extraen con una maquina de estados, no con una expresion
regular por linea: una coma o un apostrofo dentro de un comentario descoloca
el emparejamiento y esconde literales de verdad (asi se nos col6 "Canli TV"
tres barridos seguidos).
"""
import os, re, sys, unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
TARGETS = [a for a in sys.argv[1:] if not a.startswith('--')]
ROOT = os.path.abspath(TARGETS[0]) if TARGETS else os.path.dirname(HERE)
SKIP = {'.git', 'node_modules', 'tests', 'tools', 'docs', '.qoder', '__pycache__', 'build', '.gradle', 'dist'}
EXT = {'.js', '.html', '.css'}
TOKEN = re.compile(r"[a-z]{4,}")

# Cosas que no son prosa de interfaz: nombres de clase, etiquetas, claves.
NOT_UI = re.compile(r'^[\w .#/:-]+$')

# Tokens que compartimos con el ingles tecnico (o con el espanol) y que el
# vocabulario turco toma prestados: no son restos de traduccion.
DENY = {
    'accept', 'agent', 'assets', 'authorization', 'bearer', 'blocked', 'cannot',
    'components', 'consumer', 'consumers', 'convert', 'core', 'css', 'disable',
    'disabled', 'drm', 'edge', 'event', 'events', 'example', 'expired', 'firmware',
    'haber', 'handler', 'hostname', 'initial', 'iptv', 'keystore', 'layout',
    'localhost', 'lowest', 'media', 'metin', 'motor', 'mpeg', 'navigation', 'normal',
    'platform', 'polyfill', 'post', 'provider', 'recovering', 'render', 'resize',
    'runtime', 'samsung', 'samsungone', 'scalable', 'screen', 'scroll', 'second',
    'secure', 'segoe', 'skipbitrate', 'smartthings', 'sourcebuffer', 'sourceopen',
    'span', 'startbitrate', 'studio', 'stylesheet', 'theme', 'timeupdate', 'tizen',
    'und', 'updateend', 'useries', 'videohandler', 'soundhandler', 'waiting',
    'webvtt', 'with', 'without',
}

WORDS = set()
with open(os.path.join(HERE, 'tr-words.txt'), encoding='utf-8') as fh:
    for raw in fh:
        w = raw.strip().lower()
        if len(w) >= 4:
            WORDS.add(w)


def fold(s):
    s = unicodedata.normalize('NFD', s)
    return ''.join(c for c in s if not unicodedata.combining(c)).lower()


def scan(text):
    """Devuelve (literales, comentarios) como listas de (linea, texto)."""
    lits, coms = [], []
    i, line = 0, 1
    n = len(text)
    while i < n:
        c = text[i]
        if c == '\n':
            i, line = i + 1, line + 1
            continue
        if text.startswith('/*', i) or text.startswith('<!--', i):
            end = text.find('-->' if text.startswith('<!--', i) else '*/', i)
            end = n if end < 0 else end + (3 if text.startswith('<!--', i) else 2)
            chunk = text[i:end]
            base = line
            for k, part in enumerate(chunk.split('\n')):
                coms.append((base + k, part))
            line += chunk.count('\n')
            i = end
            continue
        if text.startswith('//', i) and not text.startswith('://', max(0, i - 1)):
            end = text.find('\n', i)
            end = n if end < 0 else end
            coms.append((line, text[i:end]))
            i = end
            continue
        if c in "'\"":
            j = i + 1
            buf = []
            while j < n and text[j] != c:
                if text[j] == '\\':
                    buf.append(text[j:j + 2]); j += 2; continue
                if text[j] == '\n':
                    break                      # literal sin cerrar: no es un string
                buf.append(text[j]); j += 1
            if j < n and text[j] == c:
                lits.append((line, ''.join(buf)))
                line += 1 - 1                  # la linea no cambia dentro del literal
                i = j + 1
                continue
            i += 1
            continue
        i += 1
    return lits, coms


def main():
    want_comments = '--comments' in sys.argv
    quiet = '--quiet' in sys.argv
    hits = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in SKIP]
        for f in filenames:
            if os.path.splitext(f)[1] not in EXT:
                continue
            p = os.path.join(dirpath, f)
            rel = os.path.relpath(p, ROOT)
            try:
                text = open(p, encoding='utf-8', errors='replace').read()
            except OSError:
                continue
            lits, coms = scan(text)
            items = (coms + lits) if want_comments else lits
            for ln, body in items:
                if NOT_UI.match(body.strip()) and ' ' not in body:
                    continue
                toks = set(TOKEN.findall(fold(body)))
                found = sorted((toks & WORDS) - DENY)
                if found:
                    hits.append((rel, ln, found, body.strip()[:110]))

    hits.sort()
    if not quiet:
        for rel, ln, found, body in hits:
            print('%s:%d\t[%s]\t%s' % (rel, ln, ','.join(found), body))
    print('# %d lineas con posible turco (%s)' % (
        len(hits), 'literales y comentarios' if want_comments else 'solo literales'),
        file=sys.stderr)
    return 1 if hits else 0


if __name__ == '__main__':
    sys.exit(main())
