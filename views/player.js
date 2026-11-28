/* ============================================================
   views/player.js
   TAM EKRAN OYNATICI

   Bu ekranin arka plani SEFFAFTIR; goruntu AVPlay'in donanim video
   duzleminden gelir (body.player-active sinifi sayfa arka planlarini
   kaldirir).

   OZELLIKLER
     - Hizlanan ileri/geri sarma: ard arda basildikca adim buyur
       (10sn -> 30sn -> 60sn -> 5dk). Tek tek seekTo cagirmak yerine
       hedef birikir ve 450 ms sonra TEK seek yapilir; bu hem cok daha
       hizli hissettirir hem de AVPlay'i yormaz.
     - Sonraki bolum: bolumun son saniyelerinde geri sayimli oneri.
       Ayni sezondaysa otomatik gecer, SEZON DEGISIYORSA sorar.
     - Intro atlama: bolumun basinda "Saltar intro" onerisi.
       (Xtream/M3U intro zaman damgasi vermez; bu yuzden atlama suresi
        Ayarlar'dan belirlenen sabit degerdir - varsayilan 90 sn.)
     - Ses ve altyazi parcasi secimi; SECILI olan menude isaretlenir.

   Kumanda:
     OK             sirasiyla: sonraki bolum -> intro atla -> DURDUR/DEVAM
     INFO           bilgi seridini ac/kapat
     ▲ ▼ / CH+ CH-  kanal degistir (canli yayin)
     ◀ ▶            geri / ileri sar (basili tutunca hizlanir)
     ⏪ ⏩           1 dakika geri / ileri
     PLAY/PAUSE     duraklat / devam
     KIRMIZI        favorilere ekle/cikar
     YESIL          ses parcasi sec
     SARI           altyazi sec
     MAVI           yayini yeniden baslat (donma durumunda)
     0-9            kanal numarasi ile gecis
     RETURN         listeye don
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;
    var log = App.Logger.get('PlayerView');

    App.Views = App.Views || {};

    /* Nombre de la pista: el idioma en espanol (App.Utils.langName traduce
       lo que manda el proveedor: 'Türkçe', 'Turkish', 'eng', 'SPA'...) y el
       dato tecnico del contenedor, si aporta algo (codec, '5.1'). */
    function trackTitle(t, n, kind) {
        var idioma = U.langSpanish(t && t.language) || U.langSpanish(t && t.label);
        var tecnico = (t && t.label && !U.langSpanish(t.label)) ? t.label : '';
        var base = idioma || (kind + '  ' + n);
        return tecnico ? (base + '   (' + U.truncate(tecnico, 18) + ')') : base;
    }

    App.Views.player = function () {
        var root, osd, stateBox, nextUpEl, introEl, seekEl, subEl, subTextEl;
        var subTimer = null;
        var elLogo, elNum, elName, elNow, elNext, elBadges;
        var elBar, elFill, elCur, elDur;
        var osdTimer = null, clockTimer = null;
        var numBuffer = '', numTimer = null, numEl = null;
        var errorButtons = [];
        var destroyed = false;
        var currentItem = null;
        var zapping = false;   /* salto de canal en curso: el cartel es de carga, no de pausa */
        var returnTo = null;

        /* Sarma zinciri: ard arda basislarda adim buyur, tek seek yap */
        var seek = { n: 0, last: 0, target: 0, timer: null, hideTimer: null };

        /* Sonraki bolum onerisi */
        var nextUp = { open: false, timer: null, left: 0, dismissed: false, needsConfirm: false };

        /* Intro atlama onerisi */
        var intro = { visible: false, dismissed: false };

        /* Toplu sezon indirme durumu */
        var batch = { running: false, cancel: false };

        /* Altyazi bekleme gozcusu:
           Bir altyazi parcasi secildikten sonra AVPlay'den metin gelmiyorsa
           bu, parcanin GORUNTU TABANLI (DVB-SUB / PGS / VobSub) olmasindan
           kaynaklanir - AVPlay bu turleri metin olarak vermez. Kullanici
           "puse los subtítulos y no salen" diye takilmasin diye aciklariz. */
        var subWatch = { timer: null, gotAny: false };

        /* ================= OSD ================= */

        function buildOsd() {
            osd = U.el('div', 'osd');

            var top = U.el('div', 'osd__top');
            elLogo = U.el('div', 'osd__logo');
            var head = U.el('div', 'osd__head');
            elNum = U.el('div', 'osd__num', '');
            elName = U.el('div', 'osd__name', '');
            elNow = U.el('div', 'osd__now', '');
            elNext = U.el('div', 'osd__next', '');
            head.appendChild(elNum);
            head.appendChild(elName);
            head.appendChild(elNow);
            head.appendChild(elNext);
            elBadges = U.el('div', 'osd__badges');
            top.appendChild(elLogo);
            top.appendChild(head);
            top.appendChild(elBadges);
            osd.appendChild(top);

            var bottom = U.el('div', 'osd__bottom');
            elBar = U.el('div', 'pbar');
            elFill = U.el('div', 'pbar__fill');
            elBar.appendChild(elFill);
            bottom.appendChild(elBar);

            var times = U.el('div', 'osd__times');
            elCur = U.el('span', '', '0:00');
            elDur = U.el('span', '', '0:00');
            times.appendChild(elCur);
            times.appendChild(elDur);
            bottom.appendChild(times);

            /* --- Acciones del reproductor ---
               Antes vivian solo en las teclas de color. Un mando Samsung sin
               teclado numerico tarda ~10 toques en alcanzar esas teclas, asi
               que aqui son botones enfocables: en vivo se entra con ◀ o ▶ (la
               emisión en directo no se puede avanzar) y en peliculas/series
               con ▼. Dentro: ◀ ▶ mueven, OK ejecuta, ▲ o ATRAS salen. */
            App.UI.ActionBar.render(bottom, [
                {
                    key: KEY.RED,
                    label: function () {
                        var it = App.Player.getItem();
                        return (it && App.Favorites.has(it))
                            ? 'Quitar de favoritos' : 'Poner en favoritos';
                    },
                    enabled: function () { return !!App.Player.getItem(); },
                    visible: barAllowed,
                    run: function () { toggleFav(); }
                },
                { key: KEY.GREEN, label: 'Pista de audio',
                  visible: barAllowed, run: function () { chooseAudioTrack(); } },
                { key: KEY.YELLOW, label: 'Subtítulos',
                  visible: barAllowed, run: function () { chooseSubtitle(); } },
                { key: KEY.BLUE, label: 'Reiniciar',
                  visible: barAllowed, run: function () { restartStream(); } }
            ], {
                inBody: false,
                className: 'actionbar--osd',
                up: null,
                help: '◀ ▶  abrir / mover     OK  elegir     ▲  cerrar'
            });

            osd.appendChild(bottom);
            return osd;
        }

        function showOsd(sticky) {
            if (!osd) { return; }
            if (!osd.classList.contains('is-visible')) {
                osd.classList.add('is-visible');
                paintProgress();
            }
            if (osdTimer) { clearTimeout(osdTimer); osdTimer = null; }
            if (!sticky) {
                var sec = U.toInt(App.Settings.get('osdTimeout'), 6);
                osdTimer = setTimeout(hideOsd, Math.max(2, sec) * 1000);
            }
        }

        /* La barra de acciones vive dentro del OSD: abrirle implica que el
           cartel se quede puesto, y mientras el foco esta ahi el temporizador
           no puede esconder lo que el usuario esta leyendo. */
        function openBar(index) {
            showOsd(true);
            if (!App.UI.ActionBar.focus(index || 0)) { showOsd(); return false; }
            if (osdTimer) { clearTimeout(osdTimer); osdTimer = null; }
            return true;
        }

        function leaveBar() {
            App.UI.ActionBar.blur();
            showOsd();
        }

        function barOpen() { return App.UI.ActionBar.isFocused(); }

        /* Con la caja de error abierta mandan sus botones (Reintentar / Otro
           canal / Volver): la barra de acciones se esconde para no pelear. */
        function barAllowed() { return !errorButtons.length; }

        /* Tecla AZUL y boton de la barra: misma accion, dos caminos */
        function restartStream() {
            App.UI.Toast.info('Reiniciando transmisión...');
            showBuffering('Reiniciando transmisión...');
            App.Player.restart();
        }

        function hideOsd() {
            if (barOpen()) { return; }
            if (osd) { osd.classList.remove('is-visible'); }
            if (osdTimer) { clearTimeout(osdTimer); osdTimer = null; }
        }

        function osdVisible() { return !!(osd && osd.classList.contains('is-visible')); }

        function toggleOsd() {
            if (osdVisible()) { hideOsd(); } else { showOsd(); }
        }

        /* ================= Bilgi ================= */

        function fillItemInfo(item) {
            currentItem = item;
            if (!item) { return; }

            App.UI.ImageLoader.into(elLogo, item.logo, U.initials(item.name));

            var isLive = item.type === 'live';
            elNum.textContent = isLive && item.num ? ('CANAL  ' + item.num) : typeLabel(item);
            elName.textContent = displayName(item);
            elNow.textContent = '';
            elNext.textContent = '';

            U.empty(elBadges);
            if (isLive) { elBadges.appendChild(U.el('span', 'badge badge--live', 'EN VIVO')); }
            if (isLive && App.Health && App.Health.state(item.id) === 'sin') {
                elBadges.appendChild(U.el('span', 'badge badge--warn', 'SIN SEÑAL'));
            }
            /* Dosya turu (MKV, MP4, AVI...): sarma sorunlarinin cogu
               dosya turune baglidir, ariza bildirirken isimize yarar */
            if (!isLive && item.containerExtension) {
                elBadges.appendChild(U.el('span', 'badge', String(item.containerExtension).toUpperCase()));
            }
            if (App.Favorites.has(item)) { elBadges.appendChild(U.el('span', 'badge', '★')); }

            lastProg = null;
            elFill.style.transform = 'scaleX(0)';
            if (isLive) {
                elCur.textContent = '';
                elDur.textContent = '';
                loadEpg(item);
            } else {
                elCur.textContent = '0:00';
                elDur.textContent = '--:--';
            }
        }

        /** Bolumlerde dizi adini da goster */
        function displayName(item) {
            if (item.type === 'episode' && item.seriesName) {
                return item.seriesName + '  —  ' + item.name;
            }
            return item.name;
        }

        function typeLabel(item) {
            if (item.type === 'movie') { return 'PELÍCULA'; }
            if (item.type === 'episode') {
                var s = item.season ? ('TEMPORADA  ' + item.season) : '';
                var e = item.episodeNum ? ('EPISODIO  ' + item.episodeNum) : '';
                return (s + (s && e ? '  •  ' : '') + e) || 'EPISODIO';
            }
            return '';
        }

        function loadEpg(item) {
            App.EPG.forChannel(item).then(function (nn) {
                if (destroyed || !currentItem || currentItem.key !== item.key) { return; }
                if (nn && nn.now) {
                    elNow.textContent = 'Ahora: ' + nn.now.title + '   ' + App.EPG.timeRange(nn.now);
                    var pct = App.EPG.progressOf(nn.now);
                    elFill.style.transform = 'scaleX(' + Math.max(0, Math.min(1, pct)) + ')';
                    elCur.textContent = U.hhmm(nn.now.start);
                    elDur.textContent = nn.now.stop ? U.hhmm(nn.now.stop) : '';
                } else {
                    elNow.textContent = 'No hay información del programa';
                    elFill.style.transform = 'scaleX(0)';
                }
                elNext.textContent = (nn && nn.next) ? ('Siguiente:  ' + nn.next.title) : '';
            });
        }

        /* Son bilinen ilerleme. Bilgi seridi KAPALIYKEN DOM guncellenmez
           (oynatici her ~0.5 sn konum bildirir; gorunmeyen seride yazmak
           TV'de bosuna stil/yerlesim hesabi demektir). Serit acilinca
           bu degerle bir kez cizilir. */
        var lastProg = null;

        function updateProgress(position, duration) {
            if (!currentItem || currentItem.type === 'live') { return; }
            lastProg = { p: position, d: duration || 0 };
            if (osdVisible()) { paintProgress(); }
        }

        function paintProgress() {
            if (!lastProg || !currentItem || currentItem.type === 'live') { return; }
            var d = lastProg.d;
            var cur = U.duration(lastProg.p / 1000);
            var dur = d ? U.duration(d / 1000) : '--:--';
            if (elCur.textContent !== cur) { elCur.textContent = cur; }
            if (elDur.textContent !== dur) { elDur.textContent = dur; }
            elFill.style.transform = d
                ? ('scaleX(' + Math.max(0, Math.min(1, lastProg.p / d)) + ')')
                : 'scaleX(0)';
        }

        /* ================= Hizlanan sarma ================= */

        function seekStepFor(n) {
            var base = Math.max(5, U.toInt(App.Settings.get('seekStep'), 10));
            if (n > 9) { return base * 30; }   /* 5 dk  */
            if (n > 6) { return base * 12; }   /* 2 dk  */
            if (n > 3) { return base * 6; }    /* 1 dk  */
            if (n > 1) { return base * 3; }    /* 30 sn */
            return base;                       /* 10 sn */
        }

        /**
         * @param {number} dir +1 ileri, -1 geri
         * @param {number} [fixedSec] verilirse adim buyumez (⏪ ⏩ tuslari: 1 dk)
         */
        function doSeek(dir, fixedSec) {
            if (App.Player.isLive()) { showOsd(); return; }
            if (!App.Player.canSeek()) {
                noSeekToast();
                showOsd();
                return;
            }

            var dur = App.Player.getDuration();
            if (!dur) { return; }

            var now = Date.now();
            /* 1.2 sn'den uzun aradan sonra zincir sifirlanir.
               Baslangic noktasi oynaticinin konumudur; bir sarma hala
               suruyorsa controller burada o sarmanin HEDEFINI dondurur
               (eski konumdan hesaplayip geri ziplamayiz). */
            if (now - seek.last > 1200) {
                seek.n = 0;
                seek.target = App.Player.getLivePosition();
            }
            seek.last = now;
            seek.n++;

            var stepSec = fixedSec || seekStepFor(seek.n);
            seek.target = U.clamp(seek.target + dir * stepSec * 1000, 0, Math.max(0, dur - 3000));

            showSeekPreview(dir, stepSec);
            showOsd(true);
            updateProgress(seek.target, dur);

            /* Tek tek seekTo cagirmak yerine 450 ms bekleyip TEK atlama yap */
            if (seek.timer) { clearTimeout(seek.timer); }
            seek.timer = setTimeout(function () {
                seek.timer = null;
                App.Player.seekTo(seek.target);
                showOsd();
            }, 450);
        }

        /* Sarma kapaliyken her tus basisinda ayni bildirim ust uste binmesin */
        var noSeekToastAt = 0;
        function noSeekToast() {
            var now = Date.now();
            if (now - noSeekToastAt < 3000) { return; }
            noSeekToastAt = now;
            App.UI.Toast.info(App.Player.noSeekText());
        }

        function showSeekPreview(dir, stepSec) {
            if (!seekEl) {
                seekEl = U.el('div', 'seekpv');
                root.appendChild(seekEl);
            }
            var label = stepSec >= 60
                ? (Math.round(stepSec / 60) + ' dk')
                : (stepSec + ' sn');
            seekEl.textContent = (dir > 0 ? '⏩  +' : '⏪  −') + label +
                                 '   ' + U.duration(seek.target / 1000);
            seekEl.classList.add('is-visible');

            if (seek.hideTimer) { clearTimeout(seek.hideTimer); }
            seek.hideTimer = setTimeout(function () {
                if (seekEl) { seekEl.classList.remove('is-visible'); }
            }, 1100);
        }

        /* ================= Sonraki bolum ================= */

        function nextIsNewSeason() {
            var nx = App.Player.nextItem();
            if (!nx || !currentItem) { return false; }
            return nx.type === 'episode' && currentItem.type === 'episode' &&
                   U.toInt(nx.season, 0) !== U.toInt(currentItem.season, 0);
        }

        function buildNextUp() {
            nextUpEl = U.el('div', 'nextup');
            root.appendChild(nextUpEl);
            return nextUpEl;
        }

        /**
         * @param {number} secondsLeft geri sayim; 0 ise "elle onay" modu
         */
        function showNextUp(secondsLeft) {
            var nx = App.Player.nextItem();
            if (!nx) { return; }

            nextUp.open = true;
            nextUp.left = secondsLeft;
            /* Sezon degisiyorsa VEYA otomatik gecis kapaliysa kullanici
               onaylamadan gecilmez. */
            nextUp.needsConfirm = nextIsNewSeason() ||
                                  !App.Settings.get('autoNextEpisode') ||
                                  secondsLeft <= 0;

            U.empty(nextUpEl);

            var title = nextIsNewSeason()
                ? ('Temporada  ' + U.toInt(currentItem.season, 0) + ' terminó')
                : 'Siguiente episodio';
            nextUpEl.appendChild(U.el('div', 'nextup__label', title));

            var name = nx.type === 'episode'
                ? ('T' + U.pad2(nx.season) + 'E' + U.pad2(nx.episodeNum) + '  ' + nx.name)
                : nx.name;
            nextUpEl.appendChild(U.el('div', 'nextup__name', name));

            var line;
            if (nextIsNewSeason()) {
                line = 'Temporada  ' + U.toInt(nx.season, 0) + ' ¿empezar?   OK: Sí   RETURN: No';
            } else if (nextUp.needsConfirm) {
                line = 'OK: Empezar el siguiente episodio   •   RETURN: Cerrar';
            } else {
                line = secondsLeft + ' segundos para empezar   •   OK: Empezar ahora   RETURN: Cancelar';
            }
            var cd = U.el('div', 'nextup__cd', line);
            cd.setAttribute('data-cd', '1');
            nextUpEl.appendChild(cd);

            nextUpEl.classList.add('is-visible');
        }

        function updateNextUpCountdown(secondsLeft) {
            if (!nextUp.open || nextUp.needsConfirm) { return; }
            nextUp.left = secondsLeft;
            var cd = nextUpEl.querySelector('[data-cd]');
            if (cd) {
                cd.textContent = secondsLeft +
                    ' segundos para empezar   •   OK: Empezar ahora   RETURN: Cancelar';
            }
        }

        function hideNextUp() {
            nextUp.open = false;
            if (nextUpEl) {
                nextUpEl.classList.remove('is-visible');
                U.empty(nextUpEl);
            }
        }

        function playNext() {
            hideNextUp();
            hideIntro();
            nextUp.dismissed = false;
            intro.dismissed = false;
            showBuffering('Abriendo el siguiente episodio...');
            App.Player.playNext();
        }

        /* ================= Altyazi cizimi =================
           AVPlay altyaziyi EKRANA CIZMEZ; yalnizca metni ve gosterim
           suresini onsubtitlechange olayiyla bildirir. Cizim isi burada.  */

        function buildSubtitle() {
            subEl = U.el('div', 'subtitle');
            subTextEl = U.el('span', 'subtitle__text');
            subEl.appendChild(subTextEl);
            root.appendChild(subEl);
            return subEl;
        }

        /**
         * @param {string} text
         * @param {number} durationMs 0 ise otomatik gizleme YAPILMAZ
         *                 (harici altyazida satiri biz yonetiriz)
         * @param {boolean} [persist] true ise zamanlayici kurulmaz
         */
        function showSubtitle(text, durationMs, persist) {
            if (subTimer) { clearTimeout(subTimer); subTimer = null; }

            var clean = String(text || '')
                .replace(/<[^>]+>/g, '')        /* bazi kaynaklar HTML etiketi gonderir */
                .replace(/\\N/g, '\n')           /* ASS/SSA satir sonu */
                .trim();

            if (!clean) { hideSubtitle(); return; }

            /* Ayni metni tekrar yazma: her saniyede DOM guncellemesi olmasin */
            if (subTextEl.textContent !== clean) {
                subTextEl.textContent = clean;
            }
            subEl.classList.add('is-visible');

            if (persist) { return; }

            /* Sure verilmisse o kadar goster; verilmemisse bir sonraki
               olay gelene kadar ekranda kalsin (en fazla 8 sn). */
            var ms = durationMs > 0 ? durationMs : 8000;
            subTimer = setTimeout(hideSubtitle, ms);
        }

        /** Indirilen (harici) altyazi: konuma gore satiri sec ve yaz */
        function renderExternalSubtitle(positionMs) {
            var txt = App.Subtitles.textAt(positionMs);
            if (txt) { showSubtitle(txt, 0, true); }
            else if (subEl && subEl.classList.contains('is-visible')) { hideSubtitle(); }
        }

        function hideSubtitle() {
            if (subTimer) { clearTimeout(subTimer); subTimer = null; }
            if (subEl) {
                subEl.classList.remove('is-visible');
                subTextEl.textContent = '';
            }
        }

        function onSubtitleEvt(d) {
            if (destroyed) { return; }
            subWatch.gotAny = true;
            if (subWatch.timer) { clearTimeout(subWatch.timer); subWatch.timer = null; }
            showSubtitle(d.text, d.duration, App.Player.engineName() === 'android');
        }

        /** Altyazi acildiktan sonra metin gelmezse aciklayici uyari goster */
        function watchSubtitleArrival() {
            if (subWatch.timer) { clearTimeout(subWatch.timer); }
            subWatch.gotAny = false;
            subWatch.timer = setTimeout(function () {
                subWatch.timer = null;
                if (destroyed || subWatch.gotAny) { return; }
                App.UI.Toast.warn(
                    'Puede ser un subtítulo de imagen (DVB/PGS). Este TV no entrega ' +
                    'este tipo como texto, así que no se puede mostrar. Prueba otro idioma si hay.',
                    7000);
            }, 12000);
        }

        /* ================= Intro atlama ================= */

        function buildIntro() {
            introEl = U.el('div', 'introskip');
            introEl.appendChild(U.el('span', '', '⏭'));
            introEl.appendChild(U.el('span', '', ' Saltar intro  '));
            introEl.appendChild(U.el('span', 'introskip__key', 'OK'));
            root.appendChild(introEl);
            return introEl;
        }

        function showIntro() {
            if (intro.visible) { return; }
            intro.visible = true;
            introEl.classList.add('is-visible');
        }

        function hideIntro() {
            intro.visible = false;
            if (introEl) { introEl.classList.remove('is-visible'); }
        }

        function skipIntro() {
            var sec = Math.max(10, U.toInt(App.Settings.get('introSkipSeconds'), 90));
            hideIntro();
            intro.dismissed = true;
            if (!App.Player.canSeek()) {
                noSeekToast();
                return;
            }
            App.Player.seekTo(sec * 1000);
            App.UI.Toast.info('Intro saltado (' + sec + ' s)');
            showOsd();
        }

        /**
         * Intro onerisi yalnizca:
         *   - dizi bolumu ise
         *   - suresi 10 dakikadan uzunsa
         *   - konum 5. saniye ile atlama noktasinin 15 sn oncesi arasindaysa
         * gosterilir.
         */
        function updateIntroPrompt(posSec, durSec) {
            if (!App.Settings.get('showIntroSkip') || intro.dismissed) { return; }
            if (!currentItem || currentItem.type !== 'episode') { return; }
            if (durSec < 600) { return; }

            var target = Math.max(10, U.toInt(App.Settings.get('introSkipSeconds'), 90));
            if (posSec > 5 && posSec < target - 15) { showIntro(); }
            else { hideIntro(); }
        }

        /* ================= Durum kutusu ================= */

        function clearState() {
            U.empty(stateBox);
            stateBox.classList.add('hidden');
            errorButtons = [];
        }

        /**
         * @param {string} text
         * @param {boolean} [compact] sarma sonrasi kisa bekleme: kucuk
         *        gosterge, icerik adi yok (her sarmada ekranin ortasina
         *        buyuk kutu cikmasi "dondu" hissi veriyordu)
         */
        function showBuffering(text, compact) {
            U.empty(stateBox);
            stateBox.classList.remove('hidden');
            errorButtons = [];
            bufCompact = !!compact;
            var box = U.el('div', compact ? 'pstate__wait' : 'pstate__load');
            box.appendChild(U.el('div', compact ? 'spinner spinner--sm' : 'spinner'));
            box.appendChild(U.el('div', 'loading__msg', text || 'Abriendo transmisión...'));
            if (currentItem && !compact) {
                box.appendChild(U.el('div', 'loading__sub', displayName(currentItem)));
            }
            stateBox.appendChild(box);
        }
        var bufCompact = false;

        function showError(info) {
            U.empty(stateBox);
            stateBox.classList.remove('hidden');
            errorButtons = [];

            var box = U.el('div', 'pstate__box');
            box.appendChild(U.el('div', 'pstate__title', 'No se pudo abrir el canal'));

            var msg = info.message || 'Error desconocido.';
            if (currentItem) { msg = displayName(currentItem) + '\n\n' + msg; }
            if (info.detail) { msg += '\n\n(' + info.detail + ')'; }
            box.appendChild(U.el('div', 'pstate__msg', msg));

            var btns = U.el('div', 'pstate__btns');

            var retry = U.el('button', 'btn btn--primary', 'Reintentar');
            App.Nav.bind(retry, function () {
                showBuffering('Reintentando...');
                App.Player.retry();
            }, { isDefault: true });
            btns.appendChild(retry);
            errorButtons.push(retry);

            if (App.Player.getContext().items.length > 1) {
                var next = U.el('button', 'btn', App.Player.isLive() ? 'Siguiente canal' : 'Siguiente episodio');
                App.Nav.bind(next, function () {
                    showBuffering('Abriendo...');
                    App.Player.zap(1);
                });
                btns.appendChild(next);
                errorButtons.push(next);
            }

            var back = U.el('button', 'btn', 'Volver a la lista');
            App.Nav.bind(back, function () { App.Router.back(); });
            btns.appendChild(back);
            errorButtons.push(back);

            box.appendChild(btns);
            stateBox.appendChild(box);

            App.Nav.focus(retry);
        }

        /* ================= Olay dinleyicileri ================= */

        function onState(d) {
            if (destroyed) { return; }
            switch (d.state) {
                case App.Player.STATE.LOADING:
                    showBuffering(zapping ? 'Cambiando de canal...' : 'Abriendo transmisión...');
                    showOsd(true);
                    break;
                case App.Player.STATE.BUFFERING:
                    if (App.Player.isSeeking()) { showBuffering('Cargando...', true); }
                    else { showBuffering(zapping ? 'Cambiando de canal...' : 'Cargando el búfer...'); }
                    break;
                case App.Player.STATE.PLAYING:
                    zapping = false;
                    clearState();
                    showOsd();
                    break;
                case App.Player.STATE.PAUSED:
                    U.empty(stateBox);
                    stateBox.classList.remove('hidden');
                    var p = U.el('div', 'pstate__box');
                    p.appendChild(U.el('div', 'pstate__title', '⏸  En pausa'));
                    stateBox.appendChild(p);
                    showOsd(true);
                    break;
                case App.Player.STATE.IDLE:
                    clearState();
                    break;
            }
        }

        function onTime(d) {
            if (destroyed) { return; }
            /* Sarma sirasinda ilerleme cubugunu hedefe gore gosteriyoruz */
            if (!seek.timer) { updateProgress(d.position, d.duration); }

            if (!d.duration || App.Player.isLive()) { return; }
            /* Hata kutusu acikken oneri kartlari (sonraki bolum / intro) cikmasin */
            if (errorButtons.length) { return; }

            /* Indirilen altyazi etkinse satirlari konuma gore biz yonetiriz */
            if (App.Subtitles.isActive()) { renderExternalSubtitle(d.position); }

            var posSec = d.position / 1000;
            var durSec = d.duration / 1000;
            var remain = Math.ceil(durSec - posSec);

            updateIntroPrompt(posSec, durSec);

            /* Sonraki bolum onerisi */
            var cd = Math.max(3, U.toInt(App.Settings.get('nextEpisodeCountdown'), 10));
            if (App.Player.hasNext() && !nextUp.dismissed && remain > 0 && remain <= cd) {
                if (!nextUp.open) { showNextUp(remain); }
                else { updateNextUpCountdown(remain); }
            } else if (nextUp.open && remain > cd) {
                hideNextUp();
            }
        }

        function onItem(d) {
            if (destroyed) { return; }
            zapping = false;
            /* Ayni icerik kurtarma icin yeniden acildiysa indirilen altyazi
               ve kapatilan oneriler korunur */
            var again = !!(d.retry && currentItem && d.item && currentItem.key === d.item.key);
            /* Yeni icerik -> onerileri sifirla */
            hideNextUp();
            hideIntro();
            hideSubtitle();
            if (!again) {
                /* Indirilen altyazi onceki bolume aitti - yenisinde gecerli degil */
                App.Subtitles.clear();
                nextUp.dismissed = false;
                intro.dismissed = false;
            }
            seek.n = 0;

            fillItemInfo(d.item);
            showOsd();
            if (!again) { autoLoadCachedSubtitle(d.item); }
        }

        /**
         * Bu bolum/film icin daha once altyazi indirilmisse CIHAZDAN yukle.
         * Internete cikilmaz, indirme hakki harcanmaz.
         */
        function autoLoadCachedSubtitle(item) {
            if (!App.Settings.get('autoLoadCachedSubtitle')) { return; }
            if (!item || item.type === 'live') { return; }

            App.SubtitleCache.get(item).then(function (rec) {
                if (destroyed || !rec || !rec.text) { return; }
                var cur = App.Player.getItem();
                if (!cur || cur.key !== item.key) { return; }   /* icerik degismis */

                try {
                    var n = App.Subtitles.load(rec.text, { name: rec.name, language: rec.language });
                    App.Player.setSubtitleHidden(true);   /* gomulu kapali; biz ciziyoruz */
                    App.UI.Toast.info('Subtítulo guardado cargado (' + n + ' líneas)', 4000);
                } catch (e) {
                    App.SubtitleCache.remove(item);       /* bozuksa at */
                }
            });
        }

        function onComplete(d) {
            if (destroyed) { return; }

            if (!d.hasNext) {
                hideNextUp();
                App.UI.Toast.info('Reproducción terminada');
                setTimeout(function () { if (!destroyed) { App.Router.back(); } }, 1500);
                return;
            }

            /* Sezon degisiyorsa kullaniciya sor, ayni sezonda otomatik gec */
            if (!App.Settings.get('autoNextEpisode') || nextUp.dismissed || nextIsNewSeason()) {
                if (!nextUp.open) { showNextUp(0); }
                return;
            }
            playNext();
        }

        function onError(d) {
            if (destroyed) { return; }
            zapping = false;
            log.error('fallo de reproducción', d.code, d.detail);
            hideNextUp();
            hideIntro();
            showError(d);
        }

        function onRecovering(d) {
            if (destroyed) { return; }
            showBuffering(d.reason === 'format' ? 'Probando un formato alternativo...'
                        : d.reason === 'seek' ? 'Reabriendo transmisión...'
                        : 'Reconectando...');
        }

        /* Oynaticinin kullaniciya soylemesi gerekenler (sarma sorunu vb.).
           Kurtarma adim adim ilerlerken bildirimler ust uste yigilmasin:
           yalnizca son durum gorunur. */
        var noticeEl = null;
        function onNotice(d) {
            if (destroyed || !d || !d.text) { return; }
            App.UI.Toast.remove(noticeEl);
            noticeEl = App.UI.Toast.info(d.text, 6000);
        }

        function onBuffering(d) {
            if (destroyed) { return; }
            var msgEl = stateBox.querySelector('.loading__msg');
            if (msgEl && !bufCompact && d.percent !== undefined && d.percent < 100) {
                msgEl.textContent = 'Cargando el búfer... %' + d.percent;
            }
        }

        /* ================= Eylemler ================= */

        function togglePause() {
            var before = App.Player.getState();
            var after = App.Player.togglePause();
            var S = App.Player.STATE;
            if (before === after && App.Player.isLive() &&
                (before === S.PLAYING || before === S.BUFFERING)) {
                App.UI.Toast.info('La señal en vivo no se puede pausar');
            }
            showOsd();
        }

        function zap(delta) {
            var ctx = App.Player.getContext();
            if (!ctx.items.length) { return; }
            /* El prepare puede tardar: el nombre del canal nuevo se pinta
               ya para que el salto se vea inmediato, no al terminar. */
            var n = ctx.items.length;
            var next = ctx.index + delta;
            if (next < 0) { next = n - 1; }
            if (next >= n) { next = 0; }
            zapping = true;
            fillItemInfo(ctx.items[next]);
            showBuffering(App.Player.isLive() ? 'Cambiando de canal...' : 'Abriendo...');
            showOsd();
            App.Player.zap(delta);
        }

        function toggleFav() {
            var item = App.Player.getItem();
            if (!item) { return; }
            var on = App.Favorites.toggle(item);
            App.UI.Toast.info(on ? '★ Agregado a favoritos' : 'Quitado de favoritos');
            fillItemInfo(item);
            showOsd();
        }

        function chooseAudioTrack() {
            var tracks = App.Player.getTracks('AUDIO');
            if (!tracks.length) {
                App.UI.Toast.warn('Esta transmisión no tiene pistas de audio para elegir');
                return;
            }

            var cur = App.Player.getSelectedTrack('AUDIO');
            /* Hicbir secim yapilmadiysa ilk parca calisiyordur */
            if (cur === null || cur === undefined) { cur = tracks[0].index; }

            var opts = [], defaultIndex = 0;
            for (var i = 0; i < tracks.length; i++) {
                var t = tracks[i];
                var isCur = (t.index === cur);
                if (isCur) { defaultIndex = i; }
                opts.push({
                    icon: isCur ? '✔' : '🔈',
                    label: trackTitle(t, i + 1, 'Audio'),
                    hint: isCur ? 'ACTIVA' : '',
                    current: isCur,
                    value: t.index
                });
            }

            App.UI.Modal.choose('Pista de audio', opts, {
                message: 'La pista que suena lleva ✔.',
                defaultIndex: defaultIndex
            }).then(function (idx) {
                if (idx === undefined) { return; }
                var item = App.Player.getItem();
                return Promise.resolve(App.Player.selectTrack('AUDIO', idx)).then(function (ok) {
                if (destroyed || App.Player.getItem() !== item) { return; }
                if (ok) {
                    /* Secilen DILI hatirla: sonraki bolum/filmde otomatik uygulanir.
                       (Indeks degil dil kaydedilir; indeks her dosyada degisir.) */
                    var picked = null;
                    for (var k = 0; k < tracks.length; k++) {
                        if (tracks[k].index === idx) { picked = tracks[k]; }
                    }
                    App.Player.rememberTrackLang('AUDIO', picked && picked.language);
                    App.UI.Toast.success('Audio:  ' +
                        U.langName(picked && picked.language, 'cambiado') +
                        '  (se usará también en los próximos episodios)');
                } else {
                    App.UI.Toast.error('No se pudo cambiar la pista de audio');
                }
                });
            });
        }

        function chooseSubtitle() {
            var tracks = App.Player.getTracks('TEXT');
            var external = App.Subtitles.isActive();

            /* Gomulu altyazi olmasa bile menu ACILIR: internetten indirme
               secenegi tam da bu durum icin vardir. */
            var hidden = App.Player.isSubtitleHidden();
            var cur = App.Player.getSelectedTrack('TEXT');

            var offNow = hidden && !external;
            var opts = [{
                icon: offNow ? '✔' : '🚫',
                label: 'Subtítulos apagados',
                hint: offNow ? 'ELEGIDOS' : '',
                current: offNow,
                value: -1
            }];
            var defaultIndex = 0;

            /* Indirilen altyazi varsa listenin basinda gosterilir */
            if (external) {
                var xi = App.Subtitles.info();
                opts.push({
                    icon: '✔',
                    label: 'Subtítulo descargado' + (xi && xi.name ? ('  —  ' + U.truncate(xi.name, 40)) : ''),
                    hint: 'ELEGIDO',
                    current: true,
                    value: 'external'
                });
                defaultIndex = 1;
                opts.push({
                    icon: '⏱',
                    label: 'Ajustar el retardo' +
                           (xi && xi.offset ? ('   (' + (xi.offset > 0 ? '+' : '') +
                                               (xi.offset / 1000).toFixed(1) + ' sn)') : ''),
                    value: 'offset'
                });
            }

            for (var i = 0; i < tracks.length; i++) {
                var t = tracks[i];
                var isCur = (!hidden && !external && t.index === cur);
                if (isCur) { defaultIndex = opts.length; }
                opts.push({
                    icon: isCur ? '✔' : '💬',
                    label: trackTitle(t, i + 1, 'Subtítulos'),
                    hint: isCur ? 'ACTIVOS' : '',
                    current: isCur,
                    value: t.index
                });
            }

            /* Internetten indirme - canli yayin disinda anlamli */
            var playing = App.Player.getItem();
            if (playing && playing.type !== 'live') {
                opts.push({
                    icon: '🌐',
                    label: 'Descargar subtítulos de internet',
                    hint: App.OpenSubtitles.isConfigured() ? '' : 'FALTA CONFIGURAR',
                    value: 'download'
                });
            }
            /* Dizi izleniyorsa sezonun tamamini bir kerede indir */
            if (playing && playing.type === 'episode' && seasonEpisodes().length > 1) {
                opts.push({
                    icon: '📥',
                    label: 'Descargar todos los subtítulos de la temporada',
                    hint: seasonEpisodes().length + ' episodio',
                    value: 'season'
                });
            }

            var msg = tracks.length
                ? 'El activo lleva ✔.'
                : 'Esta emisión no trae subtítulos incrustados.\nPuedes intentar descargarlos de internet.';

            App.UI.Modal.choose('Subtítulos', opts, {
                message: msg,
                defaultIndex: defaultIndex
            }).then(function (idx) {
                if (idx === undefined) { return; }

                if (idx === 'download') { downloadSubtitleFlow(); return; }
                if (idx === 'season') { downloadSeasonFlow(); return; }
                if (idx === 'offset') { chooseOffset(); return; }
                if (idx === 'external') { return; }   /* zaten etkin */

                if (idx === -1) {
                    App.Player.setSubtitleHidden(true);
                    App.Player.rememberTrackLang('TEXT', 'off');
                    App.Subtitles.clear();
                    hideSubtitle();
                    if (subWatch.timer) { clearTimeout(subWatch.timer); subWatch.timer = null; }
                    App.UI.Toast.info('Subtítulos apagados');
                    return;
                }

                var item = App.Player.getItem();
                var picked = null;
                for (var k = 0; k < tracks.length; k++) {
                    if (tracks[k].index === idx) { picked = tracks[k]; }
                }

                return Promise.resolve(App.Player.selectTrack('TEXT', idx)).then(function (ok) {
                if (destroyed || App.Player.getItem() !== item) { return; }
                if (!ok) { App.UI.Toast.error('No se pudo cambiar la pista de subtítulos'); return; }
                App.Subtitles.clear();
                App.Player.setSubtitleHidden(false);
                /* Bazi firmware'ler parca secimi sonrasi sessiz bayragini geri
                   aciyor; guvenlik icin tekrar kapatiyoruz. */
                App.Player.setSubtitleHidden(false);
                App.Player.rememberTrackLang('TEXT', picked && picked.language);
                hideSubtitle();
                watchSubtitleArrival();
                App.UI.Toast.success('Subtítulos:  ' +
                    U.langName(picked && picked.language, 'activados') +
                    '  (se usará también en los próximos episodios)');
                });
            });
        }

        /* ================= Internetten altyazi ================= */

        /** Baglamdaki bolumlerden dizi adini bul (kayitta eksikse) */
        function seriesTitleFromContext() {
            var ctx = App.Player.getContext();
            for (var i = 0; i < ctx.items.length; i++) {
                if (ctx.items[i] && ctx.items[i].seriesName) { return ctx.items[i].seriesName; }
            }
            return '';
        }

        function downloadSubtitleFlow() {
            var item = App.Player.getItem();

            if (!App.OpenSubtitles.isConfigured()) {
                App.UI.Modal.alert('El servicio de subtítulos no está configurado',
                    'Esta función es gratis. Solo hace falta una clave de API, UNA SOLA VEZ.\n\n' +
                    'El servicio (OpenSubtitles) pide que cada app use su propia clave\n' +
                    'y la cuota queda a nombre de quien la creó. Por eso la clave\n' +
                    'no viene incluida en la app.\n\n\n\n' +
                    'Cómo obtenerla (~3 minutos):\n\n' +
                    '1. Crea una cuenta gratis en opensubtitles.com\n' +
                    '2. Mi cuenta > API Consumers > New Consumer\n\n' +
                    '3. Pega la API Key que aparece en Ajustes > Servicio de subtítulos\n\n' +
                    'Usuario y contraseña son OPCIONALES (si los pones, sube la cuota).');
                return;
            }

            /* Ogede dizi adi yoksa oynatma baglamindaki (ayni dizinin
               diger bolumleri) kayitlardan tamamla. */
            var q = App.OpenSubtitles.queryFor(item, seriesTitleFromContext());

            if (!q) {
                App.UI.Toast.warn('No se puede buscar para este contenido');
                return;
            }
            if (!q.query) {
                App.UI.Modal.alert('No se encontró el nombre de la serie',
                    'En este registro solo hay la etiqueta del episodio ' +
                    '("' + U.truncate(item.name, 40) + '"), sin nombre de serie.\n\n' +
                    'Si abres el episodio desde Series, también se guarda el nombre de la serie y\n' +
                    'la búsqueda de subtítulos funciona.');
                return;
            }

            var label = q.query + (q.season ? ('  T' + U.pad2(q.season) + 'E' + U.pad2(q.episode)) : '');

            /* ONBELLEK: daha once indirildiyse internete hic cikma */
            App.SubtitleCache.get(item).then(function (cached) {
                if (cached && cached.text) {
                    App.UI.Modal.choose('El subtítulo de este episodio está guardado en el televisor', [
                        { icon: '💾', label: 'Usar el subtítulo guardado',
                          hint: 'NO GASTA CUOTA', value: 'cache' },
                        { icon: '🌐', label: 'Descargar otra vez (si falla)',
                          hint: '1 descarga', value: 'fresh' }
                    ], { message: cached.name ? U.truncate(cached.name, 60) : label })
                        .then(function (c) {
                            if (c === 'cache') { loadFromCache(item, cached); }
                            else if (c === 'fresh') { runSearch(q, label, item); }
                        });
                    return;
                }
                runSearch(q, label, item);
            });
        }

        function loadFromCache(item, rec) {
            try {
                var n = App.Subtitles.load(rec.text, { name: rec.name, language: rec.language });
                App.Player.setSubtitleHidden(true);
                hideSubtitle();
                renderExternalSubtitle(App.Player.getPosition());
                App.UI.Toast.success('Subtítulo guardado cargado (' + n + ' líneas)');
            } catch (e) {
                App.SubtitleCache.remove(item);
                App.UI.Toast.error('El subtítulo guardado estaba dañado y se borró. Descárgalo otra vez.');
            }
        }

        function runSearch(q, label, item) {
            App.UI.Loading.show('Buscando subtítulos:  ' + label, { delay: 0 });

            App.OpenSubtitles.search(q).then(function (list) {
                App.UI.Loading.hide(true);

                if (!list.length) {
                    App.UI.Modal.alert('No se encontraron subtítulos',
                        '"' + label + '" no tiene resultados.\n\n' +
                        'El nombre del contenido en la fuente puede no servir para buscar\n' +
                        'y el idioma se elige en Ajustes > Servicio de subtítulos.');
                    return;
                }

                var opts = [];
                for (var i = 0; i < list.length; i++) {
                    var r = list[i];
                    var tags = [];
                    if (r.fromTrusted) { tags.push('confiable'); }
                    if (r.aiTranslated || r.machineTranslated) { tags.push('traducción automática'); }
                    if (r.hearingImpaired) { tags.push('para sordos'); }
                    opts.push({
                        icon: r.fromTrusted ? '⭐' : '💬',
                        label: U.truncate(r.release || r.fileName, 58) +
                               (tags.length ? ('   [' + tags.join(', ') + ']') : ''),
                        hint: r.downloads ? (r.downloads + '↓') : '',
                        value: r.fileId
                    });
                }

                App.UI.Modal.choose('Elegir subtítulo  (' + list.length + ' resultados)', opts, {
                    message: label + '  •  idioma:  ' +
                             (App.Settings.get('subtitleSearchLang') || 'es').toUpperCase()
                }).then(function (fileId) {
                    if (fileId === undefined) { return; }
                    applyDownloaded(fileId, list);
                });
            }, function (err) {
                App.UI.Loading.hide(true);
                var e = App.AppError.wrap(err);
                App.UI.Modal.alert('No se pudo buscar subtítulos',
                    e.message + (e.detail ? '\n\n(' + e.detail + ')' : ''));
            });
        }

        function applyDownloaded(fileId, list) {
            App.UI.Loading.show('Descargando subtítulo...', { delay: 0 });

            App.OpenSubtitles.download(fileId).then(function (res) {
                App.UI.Loading.hide(true);

                var picked = null;
                for (var i = 0; i < list.length; i++) {
                    if (list[i].fileId === fileId) { picked = list[i]; }
                }

                var n = App.Subtitles.load(res.text, {
                    name: (picked && picked.release) || res.fileName,
                    language: picked && picked.language
                });

                /* Cihaza kaydet: ayni bolum tekrar acildiginda hak harcanmasin */
                App.SubtitleCache.put(App.Player.getItem(), picked && picked.language, {
                    text: res.text,
                    name: (picked && picked.release) || res.fileName,
                    language: picked && picked.language
                });

                /* Gomulu altyazi kapatilir; artik biz ciziyoruz */
                App.Player.setSubtitleHidden(true);
                hideSubtitle();

                var extra = (res.remaining !== null && res.remaining !== undefined)
                    ? ('  •  descargas que quedan hoy: ' + res.remaining) : '';
                App.UI.Toast.success('Subtítulo cargado (' + n + ' líneas)' + extra, 6000);

                if (App.Player.getState() === App.Player.STATE.PLAYING) {
                    renderExternalSubtitle(App.Player.getPosition());
                }
            }, function (err) {
                App.UI.Loading.hide(true);
                var e = App.AppError.wrap(err);
                App.UI.Modal.alert('No se pudo descargar el subtítulo',
                    e.message + (e.detail ? '\n\n(' + e.detail + ')' : ''));
            });
        }

        /* ================= Sezonun tamamini indir ================= */

        /** Oynatma baglamindaki AYNI SEZONA ait bolumler */
        function seasonEpisodes() {
            var cur = App.Player.getItem();
            if (!cur || cur.type !== 'episode') { return []; }
            var ctx = App.Player.getContext();
            var out = [];
            for (var i = 0; i < ctx.items.length; i++) {
                var it = ctx.items[i];
                if (it && it.type === 'episode' &&
                    U.toInt(it.season, 0) === U.toInt(cur.season, 0)) {
                    out.push(it);
                }
            }
            return out;
        }

        function downloadSeasonFlow() {
            if (!App.OpenSubtitles.isConfigured()) { downloadSubtitleFlow(); return; }

            var eps = seasonEpisodes();
            if (!eps.length) { App.UI.Toast.warn('No se encontraron episodios de la temporada'); return; }

            var lang = App.Settings.get('subtitleSearchLang') || 'es';

            /* Zaten kayitli olanlari say: onlar icin hak harcanmayacak */
            var checks = [];
            for (var i = 0; i < eps.length; i++) { checks.push(App.SubtitleCache.has(eps[i], lang)); }

            Promise.all(checks).then(function (flags) {
                var todo = [];
                for (var j = 0; j < eps.length; j++) {
                    if (!flags[j]) { todo.push(eps[j]); }
                }
                var already = eps.length - todo.length;

                if (!todo.length) {
                    App.UI.Modal.alert('Ya están descargados',
                        'De esta temporada ' + eps.length + ' el subtítulo está guardado en el televisor.\n' +
                        'Se carga solo cuando abres el episodio.');
                    return;
                }

                App.UI.Modal.confirm('¿Descargar los subtítulos de la temporada?',
                    'Total  ' + eps.length + ' episodio' +
                    (already ? (', ' + already + ' ya estaban guardados') : '') + '.\n' +
                    'Se descargarán: ' + todo.length + ' episodios.\n\n' +
                    'OJO: la cuota diaria de OpenSubtitles se cuenta POR ARCHIVO;\n' +
                    'esto gasta  ' + todo.length + ' de tu cuota. La ventaja:\n\n' +
                    'las descargas quedan en el televisor, así que el mismo episodio\n\n' +
                    'no gastas otra descarga.\n\n' +
                    'Puedes detenerlo con la tecla RETURN.',
                    { okText: 'Descargar' })
                    .then(function (yes) {
                        if (yes) { runBatch(todo, lang); }
                    });
            });
        }

        function runBatch(todo, lang) {
            batch.running = true;
            batch.cancel = false;

            var ok = 0, miss = 0, i = 0;
            var stopReason = '';

            App.UI.Loading.show('Descargando subtítulos de la temporada...', { delay: 0 });

            function step() {
                if (destroyed) { finish(); return; }
                if (batch.cancel) { stopReason = 'Operación detenida.'; finish(); return; }
                if (i >= todo.length) { finish(); return; }

                var ep = todo[i++];
                App.UI.Loading.setProgress(
                    i + ' / ' + todo.length + '   •   T' + U.pad2(ep.season) + 'E' + U.pad2(ep.episodeNum) +
                    '   •   encontrados: ' + ok);

                var q = App.OpenSubtitles.queryFor(ep, seriesTitleFromContext());
                if (!q || !q.query) { miss++; return step(); }

                /* ONEMLI: .then(basarili, hatali) bicimi, "correcto"
                   icindeki indirme hatasini YAKALAMAZ; o durumda dongu
                   sessizce durur ve "Cargando" ekranda kalirdi.
                   Bu yuzden tek bir .catch() ile bitiriyoruz. */
                App.OpenSubtitles.search(q).then(function (list) {
                    if (!list.length) { miss++; return null; }

                    return App.OpenSubtitles.download(list[0].fileId).then(function (res) {
                        return App.SubtitleCache.put(ep, list[0].language, {
                            text: res.text,
                            name: list[0].release || res.fileName,
                            language: list[0].language
                        }).then(function () {
                            ok++;
                            return res;
                        });
                    });
                }).then(function (res) {
                    /* Kota bittiyse devam etmenin anlami yok */
                    if (res && res.remaining !== null && res.remaining !== undefined &&
                        res.remaining <= 0) {
                        stopReason = 'Se acabó tu cuota diaria de descargas.';
                        finish();
                        return;
                    }
                    step();
                })['catch'](function (err) {
                    var e = App.AppError.wrap(err);
                    if (/kota|quota|limit/i.test(String(e.detail || '') + ' ' + String(e.message || ''))) {
                        stopReason = 'Se acabó tu cuota diaria de descargas.';
                        finish();
                        return;
                    }
                    miss++;
                    step();
                });
            }

            function finish() {
                if (!batch.running) { return; }
                batch.running = false;
                App.UI.Loading.hide(true);
                if (destroyed) { return; }

                App.UI.Modal.alert('Subtítulos de la temporada',
                    (stopReason ? (stopReason + '\n\n') : '') +
                    'Descargados: ' + ok + '\n' +
                    'Sin coincidencia: ' + miss + '\n\n' +
                    'Los subtítulos guardados se cargan al abrir la sección.');

                /* Su an oynayan bolume aitse hemen uygula */
                autoLoadCachedSubtitle(App.Player.getItem());
            }

            step();
        }

        var OFFSETS = [-3000, -2000, -1500, -1000, -500, 0, 500, 1000, 1500, 2000, 3000];

        function chooseOffset() {
            var cur = App.Subtitles.getOffset();
            var opts = [], defaultIndex = 5;

            for (var i = 0; i < OFFSETS.length; i++) {
                var v = OFFSETS[i];
                var isCur = (v === cur);
                if (isCur) { defaultIndex = i; }
                opts.push({
                    icon: isCur ? '✔' : (v < 0 ? '⏪' : (v > 0 ? '⏩' : '⏺')),
                    label: v === 0 ? 'Sin desplazamiento'
                                   : ((v > 0 ? '+' : '') + (v / 1000).toFixed(1) + ' segundos'),
                    hint: isCur ? 'ACTIVO' : '',
                    current: isCur,
                    value: v
                });
            }

            App.UI.Modal.choose('Retardo de subtítulos', opts, {
                message: 'Un valor POSITIVO retrasa el subtítulo y uno negativo lo adelanta.\n\n' +
                         'Si el subtítulo aparece antes, usa MÁS; si aparece tarde, MENOS.',
                defaultIndex: defaultIndex
            }).then(function (v) {
                if (v === undefined) { return; }
                App.Subtitles.setOffset(v);
                renderExternalSubtitle(App.Player.getPosition());
                App.UI.Toast.info('Retardo de subtítulos:  ' +
                    (v === 0 ? 'no hay' : ((v > 0 ? '+' : '') + (v / 1000).toFixed(1) + ' sn')));
            });
        }

        function pushNumber(digit) {
            if (!App.Player.isLive()) { return; }
            numBuffer += String(digit);
            if (numBuffer.length > 4) { numBuffer = numBuffer.substr(-4); }
            if (!numEl) {
                numEl = U.el('div', 'numpad');
                root.appendChild(numEl);
            }
            numEl.textContent = numBuffer;
            numEl.classList.remove('hidden');

            if (numTimer) { clearTimeout(numTimer); }
            numTimer = setTimeout(function () {
                var n = U.toInt(numBuffer, -1);
                numBuffer = '';
                if (numEl) { numEl.classList.add('hidden'); }
                if (n > 0) {
                    showBuffering('Canal ' + n + ' abriendo...');
                    App.Player.zapToNumber(n).then(function (ok) {
                        if (ok === false) {
                            App.UI.Toast.warn(n + ' no se encontró el canal número');
                            clearState();
                        }
                    });
                }
            }, 1200);
        }

        /* ================= View ================= */

        return {
            id: 'player',
            title: 'Reproductor',

            mount: function (container, params) {
                root = container;
                destroyed = false;
                returnTo = params && params.returnTo;

                root.classList.add('player');
                root.style.background = 'transparent';

                root.appendChild(buildOsd());

                stateBox = U.el('div', 'pstate hidden');
                root.appendChild(stateBox);

                buildNextUp();
                buildIntro();
                buildSubtitle();

                App.Bus.on('player:state', onState);
                App.Bus.on('player:time', onTime);
                App.Bus.on('player:item', onItem);
                App.Bus.on('player:error', onError);
                App.Bus.on('player:recovering', onRecovering);
                App.Bus.on('player:notice', onNotice);
                App.Bus.on('player:buffering', onBuffering);
                App.Bus.on('player:complete', onComplete);
                App.Bus.on('player:subtitle', onSubtitleEvt);

                /* Canli yayinda EPG'yi dakikada bir tazele */
                clockTimer = setInterval(function () {
                    if (currentItem && currentItem.type === 'live') { loadEpg(currentItem); }
                }, 60000);

                var item = params && params.item;
                if (!item) {
                    App.UI.Modal.alert('Error', 'No se indicó qué contenido reproducir.')
                        .then(function () { App.Router.back(); });
                    return;
                }

                fillItemInfo(item);
                showBuffering('Abriendo transmisión...');
                showOsd(true);

                /* Sale del preview lateral (si venía de live) a pantalla completa. */
                if (App.Player.setFullscreen) { App.Player.setFullscreen(); }

                /* ONEMLI: play() promise'i BILEREK dondurulmuyor.
                   Dondurulseydi router gecisi yayin hazir olana kadar
                   beklerdi ve yayin acilmiyorsa kullanici 30 saniye
                   boyunca RETURN tusuna basamazdi. */
                App.Player.play(item, {
                    context: params.context,
                    startMs: params.startMs,
                    resume: App.Settings.get('autoResume'),
                    adopt: !!params.adopt
                });
            },

            onKey: function (code) {
                /* Con el foco en la barra de acciones, ◀ ▶ y OK son de la
                   barra: la vista se hace a un lado y deja navegar a Nav. */
                if (barOpen() && (code === KEY.LEFT || code === KEY.RIGHT || code === KEY.ENTER)) {
                    return false;
                }

                /* Hata ekrani acikken butonlar arasi gezinme Nav'a birakilir */
                if (errorButtons.length) {
                    if (code === KEY.LEFT || code === KEY.RIGHT ||
                        code === KEY.UP || code === KEY.DOWN || code === KEY.ENTER) {
                        return false;
                    }
                }

                if (App.Keys.isNumberKey(code)) { pushNumber(App.Keys.numberOf(code)); return true; }

                switch (code) {
                    case KEY.ENTER:
                        /* Oncelik sirasi:
                             1) Sonraki bolum onerisi acikssa -> onu baslat
                             2) Intro atlama onerisi acikssa -> introyu atla
                             3) Aksi halde DURDUR / DEVAM ET
                           (Bilgi seridini acmak icin INFO tusu kullanilir;
                            zaten her tus basiminda serit kendiliginden cikar.) */
                        if (nextUp.open) { playNext(); return true; }
                        if (intro.visible) { skipIntro(); return true; }
                        togglePause();
                        return true;

                    case KEY.INFO:
                        toggleOsd();
                        return true;

                    case KEY.UP:
                    case KEY.CH_UP:
                        if (barOpen()) { leaveBar(); return true; }
                        if (App.Player.isLive()) { zap(-1); return true; }
                        showOsd();
                        return true;

                    case KEY.DOWN:
                    case KEY.CH_DOWN:
                        if (barOpen()) { leaveBar(); return true; }
                        if (App.Player.isLive()) { zap(1); return true; }
                        /* En películas y series ▼ no avanza: abre las acciones */
                        return openBar(0);

                    case KEY.LEFT:
                        /* En directo no se puede avanzar: ◀ ▶ abren las acciones */
                        if (App.Player.isLive()) { return openBar(0); }
                        doSeek(-1);
                        return true;

                    case KEY.RIGHT:
                        if (App.Player.isLive()) { return openBar(0); }
                        doSeek(1);
                        return true;

                    /* ⏪ ⏩: 1 dakikalik adimlar. Onceden her basista ayri
                       seekTo gidiyordu; ard arda basinca AVPlay'e ust uste
                       sarma yagiyor ve goruntu donuyordu. Artik ok tuslari
                       gibi birikir ve TEK sarma yapilir. */
                    case KEY.REWIND:
                        doSeek(-1, 60);
                        return true;

                    case KEY.FF:
                        doSeek(1, 60);
                        return true;

                    case KEY.PLAY_PAUSE:
                    case KEY.PLAY:
                    case KEY.PAUSE:
                        togglePause();
                        return true;

                    case KEY.STOP:
                        App.Router.back();
                        return true;

                    case KEY.RED:
                        toggleFav();
                        return true;

                    case KEY.GREEN:
                        chooseAudioTrack();
                        return true;

                    case KEY.YELLOW:
                        chooseSubtitle();
                        return true;

                    case KEY.BLUE:
                        restartStream();
                        return true;

                    default:
                        return false;
                }
            },

            onBack: function () {
                /* Toplu indirme suruyorsa once onu durdur */
                if (batch.running) {
                    batch.cancel = true;
                    App.UI.Loading.setProgress('Deteniendo...');
                    return true;
                }

                /* Sirasiyla: sonraki bolum onerisi -> intro onerisi -> OSD */
                if (nextUp.open) {
                    nextUp.dismissed = true;
                    hideNextUp();
                    return true;
                }
                if (intro.visible) {
                    intro.dismissed = true;
                    hideIntro();
                    return true;
                }
                if (barOpen()) { leaveBar(); return true; }
                if (osdVisible() && !errorButtons.length) {
                    hideOsd();
                    return true;
                }
                return false;   /* Router bir ust ekrana doner */
            },

            unmount: function () {
                destroyed = true;
                App.UI.ActionBar.destroy();
                App.Bus.off('player:state', onState);
                App.Bus.off('player:time', onTime);
                App.Bus.off('player:item', onItem);
                App.Bus.off('player:error', onError);
                App.Bus.off('player:recovering', onRecovering);
                App.Bus.off('player:notice', onNotice);
                App.Bus.off('player:buffering', onBuffering);
                App.Bus.off('player:complete', onComplete);
                App.Bus.off('player:subtitle', onSubtitleEvt);

                if (osdTimer) { clearTimeout(osdTimer); }
                if (clockTimer) { clearInterval(clockTimer); }
                if (numTimer) { clearTimeout(numTimer); }
                if (seek.timer) { clearTimeout(seek.timer); }
                if (seek.hideTimer) { clearTimeout(seek.hideTimer); }
                if (subTimer) { clearTimeout(subTimer); }
                if (subWatch.timer) { clearTimeout(subWatch.timer); }

                App.Player.stop();
                App.Subtitles.clear();
                App.Utils.playerSurface(false);
                errorButtons = [];
                currentItem = null;
                zapping = false;
            }
        };
    };
})(window.App = window.App || {});
