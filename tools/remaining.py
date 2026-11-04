#!/usr/bin/env python3
"""List unique literals that still look Turkish. Union of two heuristics so short
labels ("Ac", "Izle") and long prose are both caught."""
import os, re, sys

SKIP = {".git", "tests", "tools", "node_modules"}
EXT = {".js", ".html"}
SQ = re.compile(r"'(?P<body>(?:[^'\\\n]|\\.){1,500})'")
DQ = re.compile(r'"(?P<body>(?:[^"\\\n]|\\.){1,500})"')
TEXT = re.compile(r">(?P<body>[^<>{}<\n]{1,500})<")
WORD = re.compile(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+", re.UNICODE)
TR_CHARS = "çğıöşüÇĞİŞÖÜ"

TR = set("""ac izle sar gez sec sil silinir silindi hepsi ayni tekrar dahil icerir duz metin
alinir nasil girin yapistir basin ardindan secip acilir tek ust alt orta sag sol tus
tusu tusuyla renk kanal film dizi ayar kapali acik yok var bir bu ne ya ama veya icin
ile degil gibi kadar daha sonra once henuz cok az fazla her sey seyi bunu sunu onu
kullan kullanici sifre sunucu baglanti hata uyari basarili basarisiz lutfen secim
secili liste listesi icerik bolum sezon oynat oynatici durdur ses altyazi dil giris
cikis kapat kapali devam yenile guncelle temizle duzenle tarih sure kalite kaynak
profil yedek favori gecmis arama sonuc bos dolu toplam adet sayfa onceki sonraki tumu
hicbiri varsayilan otomatik onbellek uygulama televizyon gosterilemedi bulunamadi
kullanilamaz baslat basladigi acmak parcasi degistirilemedi bilinmeyen olustu edildi
reddedildi zamaninda dondurdu hatali kontrol edip deneyin iletisime gecin dolmus
depolama alani doldu beklenmeyen istek ancak defa boyle gerekir girmeniz gunluk kota
kalan gorsel dosyasi degistirin onerilir jenerik tahmin yuzden atlama uzunlugu
seridi oturum kapandi korunur alinamaz kaydedildi gizle goster buyuk kucuk dogrula
olmaz olamaz eklendi eklendi degil basis adim basmayi birakinca seferde atlanir tek
empezar empezar""".split())
ES = set("""de la el los las que con para una uno del al por se su sus tu tus no es en
y o a un como mas muy sin si lo le les esta este esto estos estas ese esa eso hay ya
te me mi cuando donde pero tambien también puede puedes todo todos toda todas tiene
tienen ser son esta estan estar haz hacer ver usa usar si""".split())


def looks_tr(body):
    if any(c in TR_CHARS for c in body):
        return True
    words = [w.lower() for w in WORD.findall(body)]
    if not words:
        return False
    hits = sum(1 for w in words if w in TR)
    if any(w in ES for w in words):
        return False
    if len(words) >= 3:
        return True
    return hits >= 1


found = {}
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
                if len(b.strip()) < 2 or not looks_tr(b):
                    continue
                found.setdefault(b.strip(), []).append(
                    "%s:%d" % (p, src.count("\n", 0, m.start("body")) + 1))

for b in sorted(found, key=lambda k: (-len(k), k)):
    print("%s\t%s" % (b[:200], found[b][0]))
print("# %d unique" % len(found), file=sys.stderr)
