#!/usr/bin/env python3
"""List every Turkish UI literal in the widget so the es dictionary can be audited."""
import os, re, sys, json

SKIP_DIRS = {".git", "tests", "tools", "node_modules"}
EXT = {".js", ".html"}
TR_CHARS = set("çğışöüÇĞİŞÖÜ")
TR_WORDS = set("""ayar kanal film dizi ara geri tamam iptal ekle sil kaydet yukle indir
hesap kullanici sifre sunucu baglan baglanti hata uyari basarili yukleniyor
lutfen secim secili liste icerik bolum sezon oynat durdur ses altyazi dil
giris cikis kapat devam yenile guncelle temizle duzenle tarih sure kalite
kaynak profil yedek favori gecmis arama sonuc bos dolu toplam adet sayfa
onceki sonraki tumu hepsi hicbiri varsayilan otomatik oynatici kaldigin
yerden izleme onbellek uygulama televizyon gosterilemedi bulunamadi
kullanilamaz desteklenmiyor yeniden aciliyor baslat duzenle acmak
secilebilir parcasi degistirilemedi ayarlanmamis goruntu tabanli
bilinmeyen olustu iptal edildi reddedildi sinirlari zamaninda yanit
vermedi dondurdu hatali kontrol edip deneyin iletisime gecin dolmus
depolama alani doldu temizleyebilirsiniz beklenmeyen istek

kanallar filmler diziler favoriler ayarlar hakkinda yardim""".split())

LIT = re.compile(r"""(?:'((?:[^'\\\n]|\\.){2,200})'|"((?:[^"\\\n]|\\.){2,200})")""")

def turkish(s):
    if any(c in TR_CHARS for c in s):
        return True
    for w in re.findall(r"[a-zA-ZçğıöşüÇĞİŞÖÜ]+", s):
        if w.lower() in TR_WORDS:
            return True
    return False

found = {}
for dp, dns, fns in os.walk("."):
    dns[:] = [d for d in dns if d not in SKIP_DIRS]
    for fn in fns:
        if os.path.splitext(fn)[1] not in EXT:
            continue
        p = os.path.join(dp, fn).lstrip("./")
        src = open(p, encoding="utf-8").read()
        for m in LIT.finditer(src):
            s = m.group(1) if m.group(1) is not None else m.group(2)
            if len(s.strip()) < 2 or not turkish(s):
                continue
            found.setdefault(s, []).append(p)

out = sorted(found)
if "--json" in sys.argv:
    print(json.dumps({k: sorted(set(v)) for k, v in sorted(found.items())}, ensure_ascii=False, indent=1))
else:
    for s in out:
        files = ",".join(sorted(set(found[s])))
        print(f"{s}\t{files}")
print(f"# {len(out)} unique literals", file=sys.stderr)
