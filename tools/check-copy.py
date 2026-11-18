#!/usr/bin/env python3
"""Busca frases de interfaz que NO parezcan espanol.

Recorre los literales JS y los nodos de texto HTML y avisa de toda frase
con dos o mas palabras que no traiga ninguna palabra funcional del
espanol. Sirve para cazar restos de turco escritos sin tilde (lo que los
diccionarios de palabras acentuadas no ven).
"""
import io, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import literal_scan as ls

STOP = set("""de la el los las un una unos unas que y e o u en con por para sin
se le les lo la te tu tus su sus al del es son esta estan este esto estos
mi me si no ya mas muy aqui hay ser esta tienes puede puedes todo toda
desde hasta entre cuando como donde porque sobre cada otro otra mismo
vamos hace hacer poner quitar ver abrir cerrar guardar borrar ayuda""".split())

# Palabras tecnicas/inglesas que son correctas tal cual
OK_WORDS = set("""http https www com api key id url tv usb mkv mp4 ts hls m3u8 epg
json xml html css js app open tv tv ok return back esc enter avplay samsung
tizen iptv codes xtream opensubtitles smartthings letterbox mpeg kb mb gb
python node px rem em px%%""".split())

def phrase_like(body):
    body = body.strip()
    if len(body) < 6:
        return False
    if not re.search(r"[A-Za-zÁÉÍÓÚÑáéíóúñ]{3}", body):
        return False
    if re.match(r"^(https?|file|assets|css|js|views|services|player|js/|/|\.)", body):
        return False
    if re.search(r"[{}<>=;]|function|\.js|\.css|px\b", body):
        return False
    return len(body.split()) >= 2

def spanish(body):
    for raw in re.split(r"[\s,.;:!?()\[\]/]+", body.lower()):
        w = "".join(c for c in raw if c.isalpha())
        if not w:
            continue
        if w in STOP or w in OK_WORDS:
            return True
        if any(c in "áéíóúñü" for c in w):
            return True
    return False

LOG_CALL = re.compile(r"\b(log|console|Logger)\.\w+\(")

def report(path, line, body, srcline):
    if body.strip() in ("use strict", "use strict;"):
        return
    # Los mensajes de registro no llegan a la pantalla
    if LOG_CALL.search(srcline):
        return
    if not phrase_like(body) or spanish(body):
        return
    print("%s:%d\t%s" % (path, line, body.replace("\n", "\\n")))

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
total = 0
for p, line, body in ls.walk(ROOT):
    try:
        srcline = io.open(p, encoding="utf-8").read().split("\n")[line - 1]
    except Exception:
        srcline = ""
    report(p, line, body, srcline)
    total += 1

# Texto suelto dentro de index.html
src = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
src = re.sub(r"<!--.*?-->", "", src, flags=re.S)
src = re.sub(r"<script.*?</script>", "", src, flags=re.S)
for m in re.finditer(r">([^<>]+)<", src):
    txt = m.group(1).strip()
    if phrase_like(txt) and not spanish(txt):
        print("index.html\t%s" % txt)
