#!/usr/bin/env python3
"""Fail-fast check: any Turkish word left in the widget is reported."""
import os, re, sys

SKIP = {".git", "tests", "tools", "node_modules"}
EXT = {".js", ".html", ".css"}
WORDS = """ayar ayarlar kanal kanallar film filmler dizi diziler ara geri tamam
iptal ekle sil silinsin kaydet kayitli yukle yukleniyor yuklendi indir indirilen
hesap hesabi kullanici sifre sunucu baglan baglanti baglantisi hata uyari
basarili basarisiz lutfen secim secili secin liste listesi icerik bolum
sezon oynat oynatici durdur ses altyazi altyazilar dil giris cikis kapat kapali
acik devam yenile yenilendi guncelle temizle duzenle tarih sure kalite kaynak
profil yedek favori favoriler gecmis arama sonuc bos dolu toplam adet sayfa
onceki sonraki tumu hepsi hicbiri varsayilan otomatik kaldigin yerden izleme
onbellek uygulama televizyon gosterilemedi bulunamadi kullanilamaz
desteklenmiyor aciliyor acilirken baslat basladigi duzenle acmak secilebilir
parcasi degistirilemedi ayarlanmamis goruntu tabanli bilinmeyen olustu
edildi reddedildi sinirlari zamaninda yanit vermedi dondurdu hatali kontrol
edip deneyin iletisime gecin dolmus depolama alani doldu temizleyebilirsiniz
beklenmeyen istek kanallarin olarak ancak kadar kac defa boyle sonra
gerekir girmeniz gunluk kota kalan gorsel dosyasi degistirin onerilir
jenerik tahmin bildirmez yuzden atlama uzunlugu uzunlugu seridi
oturum kapandi silinir korunur alinamaz geri_yukle kaydedildi
gizle goster daha az cok buyuk kucuk""".split()
WORD_RE = re.compile(r"[^\W\d_]+", re.UNICODE)

hits = {}
for dp, dns, fns in os.walk("."):
    dns[:] = [d for d in dns if d not in SKIP]
    for fn in fns:
        if os.path.splitext(fn)[1] not in EXT:
            continue
        p = os.path.join(dp, fn)
        for i, line in enumerate(open(p, encoding="utf-8"), 1):
            for w in WORD_RE.findall(line.lower()):
                if w in WORDS:
                    hits.setdefault(p, []).append((i, w, line.strip()[:120]))
                    break

for p in sorted(hits, key=lambda k: -len(hits[k])):
    print(f"--- {p} ({len(hits[p])}) ---")
    for ln, w, txt in hits[p][:400]:
        print(f"{ln:5d} [{w}] {txt}")
print(f"# {sum(len(v) for v in hits.values())} lines with turkish in {len(hits)} files", file=sys.stderr)
