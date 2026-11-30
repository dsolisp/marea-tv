/* ============================================================
   player/controller.js
   Oynatma oturumu yoneticisi.

   SORUMLULUKLARI
   - Dogru motoru secmek (AVPlay varsa AVPlay, yoksa HTML5)
   - Yayin acilmazsa KURTARMA denemeleri:
       1) Canli + Xtream ise formati degistir (.m3u8 <-> .ts)
       2) Kisa bir bekleme sonrasi tekrar dene (max RETRY_LIMIT)
       3) Hepsi basarisizsa kullaniciya Turkce hata + "Reintentar"
   - Kanal degistirme (zapping) icin liste baglami tutmak
   - Film/bolumde izleme konumunu kaydetmek (kaldigi yerden devam)
   - Sarma hata verir, yanit vermez veya ardindan goruntu donarsa
     yayini kalinan yerden yeniden acmak (bkz. seekFailed)
   - Durum degisikliklerini App.Bus uzerinden yayinlamak:
       'player:state'  {state, item}
       'player:time'   {position, duration}
       'player:error'  {code, message, item}
       'player:item'   {item, index, total}
   ============================================================ */
(function (App) {
    'use strict';

    var log = App.Logger.get('Player');
    var U = App.Utils;

    var STATE = {
        IDLE: 'idle',
        LOADING: 'loading',
        BUFFERING: 'buffering',
        PLAYING: 'playing',
        PAUSED: 'paused',
        ERROR: 'error'
    };

    var RETRY_LIMIT = 2;
    var RETRY_DELAY = 1500;
    /* Live: si el motor no pasa a PLAYING, cortar (evita cuelgue infinito). */
    var LIVE_OPEN_MS = 15000;
    var POSITION_SAVE_MS = 15000;
    /* Basarili gorunen bir sarmadan sonra oynatma bu sure icinde hic
       ilerlemezse goruntu donmus sayilir. Tampon zaman asimi 10 sn
       (avplay.js setTimeoutForBuffering); arti pay. */
    var STALL_MS = 20000;
    /* Sarma HATA dondurduyse AVPlay eski konumda oynamaya devam etmeli;
       tampon beklenmez. Bu surede ilerlemezse takilmistir (gercek TV'de
       olculdu: bazi MKV'lerde reddedilen sarmadan sonra sure donup kalir,
       duraklat/devam da kurtarmaz). */
    var STALL_AFTER_ERROR_MS = 4000;

    var engine = null;            /* etkin motor */
    var baseEngine = null;        /* AVPlay (TV) veya HTML5 (PC) */
    var mseEngine = null;         /* sarma dizini okunamayan MKV'ler (player/mse.js) */
    var state = STATE.IDLE;
    var current = null;           /* {item, url, ext, isLive} */
    var context = { items: [], index: -1 };
    var attempt = 0;
    var triedAlt = false;
    var lastError = null;
    var position = 0;             /* ms */
    var duration = 0;             /* ms */
    var saveTimer = null;
    var startAtMs = 0;
    var seekPending = 0;
    /* Secili ses/altyazi parcasi. AVPlay hangi parcanin secili oldugunu
       geri SORMAYA izin vermez; bu yuzden secimi biz hatirlariz ve
       menude isaretleriz. Yeni yayin acilinca sifirlanir. */
    var selectedTrack = { AUDIO: null, TEXT: null };
    var subtitleHidden = true;
    var prefTimer = null;
    /* Kullanici bu yayinda parcayi ELLE sectiyse, 900 ms sonra calisan
       otomatik dil tercihi onun secimini EZMEMELIDIR. */
    var manualPick = { AUDIO: false, TEXT: false };

    /* Her startStream cagrisinda artar. Hizli kanal degistirmede ESKI
       yayinin gec gelen basari/hata sonucu yeni yayini bozmasin diye
       sonuclar bu numarayla dogrulanir. */
    var streamGen = 0;

    /* Sarma durumu.
       busy   : motorda bekleyen sarma sayisi
       target : gidilen konum (ms). Sarma surerken AVPlay eski konumu
                bildirmeye devam edebilir; ilerleme cubugu geri ziplamasin
                ve ardisik basislar dogru noktadan devam etsin diye
                konum olarak bu deger kullanilir.
       settleUntil : sarma bittikten hemen sonra gelebilecek eski
                konum bildirimlerini yok saymak icin kisa pencere. */
    var seekState = { busy: 0, target: -1, settleUntil: 0, settleTarget: 0, resume: false };

    /* Oynatmanin GERCEKTEN ulastigi son konum (ms). Gecmise ve "kaldigi
       yerden devam"a bu yazilir, sarma hedefi degil: onceden hedef
       yaziliyordu; sarilamayan bir noktada goruntu donunca bolum her
       acilista (ve MAVI tusla yeniden baslatinca) ayni noktaya sarip
       yine donuyordu. */
    var goodPos = 0;
    var androidPausedStart = false;
    /* Hay un prepare en curso: el PAUSED que el motor nativo emite al
       detener el stream viejo NO es una pausa del usuario. Sin esto, el
       zapping mostraba el cartel "En pausa" mientras abria el canal nuevo. */
    var preparing = false;
    /* Kaldigi yerden devam sarmasi bekleniyor: o ana kadar 0'dan oynayan
       ilk kareler konum sayilmaz. */
    var resumeHold = false;
    /* Sarma bekcisi: sarma "correcto" donduktan sonra oynatma gercekten
       ilerliyor mu? {target, resume, lastMs, since, timer} */
    var watch = null;
    /* Bu oturumda sarmada sorun cikan icerikler.
       key -> {fails, noSeek: kullanici sarmasi kapali,
               noResume: kaldigi yere de gidilemiyor -> bastan oynat} */
    var seekTrouble = {};
    /* Yayin kurtarma icin yeniden acildi: elle secilen parcalar yeni
       oturumda varsayilana dondu, tekrar secilmeli. */
    var reselect = false;
    var startNotice = '';
    var liveOpenTimer = null;
    var previewMode = false;

    function clearLiveOpen() {
        if (liveOpenTimer) { clearTimeout(liveOpenTimer); liveOpenTimer = null; }
    }

    /** Si el vivo no llega a PLAYING a tiempo, recuperar (corta cuelgues). */
    function armLiveOpen(gen) {
        clearLiveOpen();
        if (!current || !current.isLive) { return; }
        liveOpenTimer = setTimeout(function () {
            liveOpenTimer = null;
            if (gen !== streamGen || !current || !current.isLive) { return; }
            if (state === STATE.PLAYING || state === STATE.PAUSED) { return; }
            log.warn('apertura en vivo agotada tras', LIVE_OPEN_MS, 'ms');
            recover(new App.AppError(App.ERR.PLAYER, 'El canal no respondió a tiempo'));
        }, LIVE_OPEN_MS);
    }

    function setState(s) {
        if (state === s) { return; }
        state = s;
        if (s === STATE.PLAYING || s === STATE.PAUSED) { clearLiveOpen(); }
        if (s === STATE.IDLE || s === STATE.ERROR) { clearLiveOpen(); }
        App.Bus.emit('player:state', { state: s, item: current ? current.item : null });
    }

    function chooseEngine() {
        if (!engine) { engine = defaultEngine(); }
        return engine;
    }

    function defaultEngine() {
        if (!baseEngine) {
            if (App.AndroidPlayer && App.AndroidPlayer.isAvailable()) {
                baseEngine = new App.AndroidPlayer();
                log.info('motor: Android Media3');
            } else if (App.AvPlayer && App.AvPlayer.isAvailable()) {
                baseEngine = new App.AvPlayer();
                log.info('motor: AVPlay (reproductor del hardware Samsung)');
            } else {
                baseEngine = new App.Html5Player();
                log.warn('motor: HTML5 <video> (no hay webapis.avplay - modo navegador de PC)');
            }
            baseEngine.setHandlers(handlers);
        }
        return baseEngine;
    }

    function mseUsable() {
        return !!(App.MsePlayer && App.MsePlayer.isAvailable());
    }

    /**
     * Bu yayin icin motoru sec. Sarma dizini TV'nin okuyamayacagi MKV'ler
     * Media Source oynaticisiyla (player/mse.js) acilir; digerleri AVPlay.
     * Motor degisirken eskisi durdurulur (iki video katmani ayni anda
     * calismasin).
     */
    function engineFor(rec) {
        var want;
        if (rec.useMse) {
            if (!mseEngine) {
                mseEngine = new App.MsePlayer();
                mseEngine.setHandlers(handlers);
            }
            want = mseEngine;
        } else {
            want = defaultEngine();
        }
        if (engine && engine !== want) {
            try { engine.stop(); } catch (e) { log.warn('no se pudo detener el motor anterior', e && e.message); }
        }
        engine = want;
        return engine;
    }

    var handlers = {
        onReady: function () {
            duration = engine.getDuration();
        },
        onBufferingStart: function () {
            if (state === STATE.PLAYING || state === STATE.LOADING) { setState(STATE.BUFFERING); }
        },
        onBuffering: function (percent) {
            App.Bus.emit('player:buffering', { percent: percent });
        },
        onBufferingComplete: function () {
            if (state === STATE.BUFFERING || state === STATE.LOADING) { setState(STATE.PLAYING); }
            /* El canal emitiendo es la senal mas fiable que hay: queda
               marcado como vivo para no volver a comprobarlo. */
            if (current && current.isLive) {
                App.Health.mark(current.item.id, 'ok');
            }
        },
        onState: function (s) {
            if (!current || chooseEngine().name !== 'android') { return; }
            /* Tras un error fatal el cartel de error (Reintentar / Siguiente
               canal) debe quedarse: los snapshots tardios del motor nativo
               (PAUSED/PLAYING al apagarse) no pueden borrarlo. */
            if (state === STATE.ERROR) { return; }
            if (s === 'PAUSED' && !preparing && state !== STATE.LOADING && state !== STATE.IDLE) {
                androidPausedStart = true; setState(STATE.PAUSED);
            } else if (s === 'PLAYING') {
                androidPausedStart = false; setState(STATE.PLAYING);
            }
        },
        onMediaCommand: function (e) {
            if (!current || chooseEngine().name !== 'android') { return Promise.resolve(false); }
            switch (e.action) {
                case 'play': if (state === STATE.PAUSED) { P.togglePause(); } return state === STATE.PLAYING;
                case 'pause': if (P.isPlaying()) { P.togglePause(); } return state === STATE.PAUSED;
                case 'stop': P.stop(); return true;
                case 'seek': return P.seekTo(e.position);
                case 'next': return current.isLive ? P.zap(1) : P.playNext();
                case 'previous': return P.zap(-1);
                default: return false;
            }
        },
        onTime: function (ms) {
            /* Sarma surerken gelen konumlar ESKI konumdur - yok say */
            if (seekState.busy || resumeHold) { return; }
            if (Date.now() < seekState.settleUntil &&
                Math.abs((ms || 0) - seekState.settleTarget) > 10000) { return; }

            position = ms || 0;
            noteProgress(position);
            if (!duration) { duration = engine.getDuration(); }
            if (state === STATE.BUFFERING && (engine.name !== 'android' || engine.getState() === 'PLAYING')) { setState(STATE.PLAYING); }
            App.Bus.emit('player:time', { position: position, duration: duration });
        },
        onComplete: function () {
            log.info('contenido terminado');
            /* Otomatik sonraki bolum kararini views/player.js verir
               (geri sayim gosterip kullaniciya iptal sansi tanir). */
            App.Bus.emit('player:complete', {
                item: current ? current.item : null,
                hasNext: hasNext()
            });
            setState(STATE.IDLE);
        },
        onError: function (code, message) {
            lastError = { code: code, message: message };
            /* Sarma sirasinda veya hemen ardindan gelen hata bir sarma
               sorunudur: kalinan yerden kurtarilir (hedeften degil). */
            if (current && !current.isLive && (seekState.busy || watch)) {
                var t = seekState.busy ? seekState.target : watch.target;
                var res = seekState.busy ? seekState.resume : watch.resume;
                seekFailed(t, 'error ' + code, res, true);
                return;
            }
            recover(new App.AppError(App.ERR.PLAYER, code));
        },
        onSubtitle: function (text, duration) {
            if (subtitleHidden) { return; }          /* kapaliyken cizme */
            App.Bus.emit('player:subtitle', {
                text: text || '',
                duration: U.toInt(duration, 0)
            });
        }
    };

    /**
     * KAYITLI DIL TERCIHINI UYGULA
     *
     * Parca INDEKSLERI her dosyada farklidir (bir bolumde Turkce ses 0,
     * digerinde 2 olabilir). Bu yuzden indeks degil DIL KODU hatirlanir ve
     * her yeni yayinda eslesen parca bulunup secilir.
     *
     * getTotalTrackInfo() ancak prepare tamamlandiktan sonra dolu doner;
     * bu yuzden oynatma basladiktan kisa bir sure sonra calistirilir.
     */
    function applyTrackPreferences() {
        var eng = chooseEngine();
        var tracks;

        /* Kaldigi yerden devam sarmasi suruyorsa AVPlay'e parca listesi
           SORULAMAZ (goruntu donar). Sarma bitince tekrar dene. */
        if (eng.isBusy && eng.isBusy()) {
            schedulePrefs(500);
            return;
        }

        /* Yayin yeniden acildiysa elle secilen parcalari geri yukle
           (ayni dosya -> ayni indeksler). */
        if (reselect) {
            reselect = false;
            if (manualPick.AUDIO && selectedTrack.AUDIO !== null) {
                eng.selectTrack('AUDIO', selectedTrack.AUDIO);
            }
            if (manualPick.TEXT) {
                eng.setSubtitleHidden(subtitleHidden);
                if (!subtitleHidden && selectedTrack.TEXT !== null) {
                    eng.selectTrack('TEXT', selectedTrack.TEXT);
                }
            }
        }

        try { tracks = eng.getTracks(); } catch (e) { return; }
        if (!tracks || !tracks.length) { return; }

        function langFamily(raw) {
            var s = U.normalize(raw || '');
            if (!s || s === 'und' || s === 'unknown' || s === 'none') { return ''; }
            /* Primer token o etiqueta conocida: es-419, es_mx, spa, latino, espanol -> es */
            var first = s.split(' ')[0];
            if (first === 'es' || first === 'spa' || first === 'esp' || first === 'lat' ||
                s.indexOf('espanol') !== -1 || s.indexOf('spanish') !== -1 ||
                s.indexOf('latino') !== -1 || s.indexOf('castellano') !== -1) { return 'es'; }
            if (first === 'en' || first === 'eng' || s.indexOf('english') !== -1 ||
                s.indexOf('ingles') !== -1) { return 'en'; }
            if (first === 'pt' || first === 'por' || s.indexOf('portug') !== -1) { return 'pt'; }
            if (first === 'fr' || first === 'fra' || first === 'fre' || s.indexOf('franc') !== -1) { return 'fr'; }
            if (first === 'de' || first === 'deu' || first === 'ger' || s.indexOf('aleman') !== -1 || s.indexOf('german') !== -1) { return 'de'; }
            if (first === 'it' || first === 'ita' || s.indexOf('ital') !== -1) { return 'it'; }
            if (first === 'ja' || first === 'jpn' || s.indexOf('japon') !== -1 || s.indexOf('japan') !== -1) { return 'ja'; }
            if (first === 'ko' || first === 'kor' || s.indexOf('corean') !== -1 || s.indexOf('korean') !== -1) { return 'ko'; }
            return first;
        }

        function findByLang(type, lang) {
            var want = String(lang || '').toLowerCase();
            var wantFam = langFamily(lang);
            if (!want && !wantFam) { return null; }
            var fallback = null;
            for (var i = 0; i < tracks.length; i++) {
                var t = tracks[i];
                if (t.type !== type) { continue; }
                var tl = String(t.language || '').toLowerCase();
                if (want && tl === want) { return t; }
                if (!fallback && wantFam) {
                    var tf = langFamily(t.language) || langFamily(t.label);
                    if (tf && tf === wantFam) { fallback = t; }
                }
            }
            return fallback;
        }

        /* --- Ses --- */
        var wantAudio = manualPick.AUDIO ? '' : App.Settings.get('preferredAudioLang');
        if (wantAudio) {
            var at = findByLang('AUDIO', wantAudio);
            if (at && at.index !== selectedTrack.AUDIO) {
                if (eng.selectTrack('AUDIO', at.index)) {
                    selectedTrack.AUDIO = at.index;
                    log.info('idioma de audio guardado aplicado:', wantAudio);
                }
            }
        }

        /* --- Altyazi --- */
        if (manualPick.TEXT) { App.Bus.emit('player:tracks', { tracks: tracks }); return; }
        var wantSub = App.Settings.get('preferredSubtitleLang');
        if (wantSub === 'off' || !wantSub) {
            subtitleHidden = true;
            eng.setSubtitleHidden(true);
        } else {
            var st = findByLang('TEXT', wantSub);
            if (st) {
                subtitleHidden = false;
                eng.setSubtitleHidden(false);
                if (eng.selectTrack('TEXT', st.index)) {
                    selectedTrack.TEXT = st.index;
                    log.info('idioma de subtítulos guardado aplicado:', wantSub);
                }
            } else {
                /* Bu icerikte o dil yok -> altyaziyi kapali tut */
                subtitleHidden = true;
                eng.setSubtitleHidden(true);
            }
        }

        App.Bus.emit('player:tracks', { tracks: tracks });
    }

    function schedulePrefs(ms) {
        if (prefTimer) { clearTimeout(prefTimer); }
        var gen = streamGen;
        prefTimer = setTimeout(function () {
            prefTimer = null;
            if (gen !== streamGen || !current) { return; }
            try { applyTrackPreferences(); }
            catch (e) { log.warn('no se pudo aplicar la preferencia de idioma', e && e.message); }
        }, ms);
    }

    /**
     * Tum sarmalar buradan gecer: konumu hemen hedefe ceker (arayuz
     * gecikmesiz tepki versin), motor sarmayi sirayla uygular.
     */
    function engineSeek(ms, isResume) {
        if (!current || current.isLive) { return Promise.resolve(false); }
        if (!isResume && !canSeek()) { return Promise.resolve(false); }
        var eng = chooseEngine();
        var max = duration > 0 ? Math.max(0, duration - 3000) : Math.max(0, ms);
        var target = U.clamp(Math.floor(ms), 0, max);

        var gen = streamGen;
        disarmWatch();
        seekState.busy++;
        seekState.target = target;
        seekState.resume = !!isResume;
        position = target;
        App.Bus.emit('player:time', { position: position, duration: duration, seeking: true });

        return eng.seekTo(target).then(function (ok) {
            if (gen !== streamGen) { return false; }   /* yayin degismis */
            if (isResume) { resumeHold = false; }
            seekState.busy = Math.max(0, seekState.busy - 1);
            if (seekState.busy) { return ok; }         /* daha yeni hedef yolda */

            seekState.target = -1;
            seekState.settleUntil = Date.now() + 1500;
            seekState.settleTarget = position;
            if (ok) {
                if (eng.name === 'android') {
                    // Media3 confirms a completed seek with the actual native position.
                    position = eng.getCurrentTime(); goodPos = position;
                    seekState.settleTarget = position;
                    App.Bus.emit('player:time', { position: position, duration: duration });
                } else { armWatch(target, seekState.resume); }
            } else {
                var stuck = eng.lastSeekFail === 'timeout';
                seekFailed(target, stuck ? 'sin respuesta' : 'error', seekState.resume, stuck);
            }
            return ok;
        });
    }

    /* ---------------- Sarma sorunlari ---------------- */

    function trouble() {
        var key = current && current.item && current.item.key;
        if (!key) { return { fails: 0, noSeek: false, noResume: false, reason: '', useMse: false, verdict: '', kind: '' }; }
        if (!seekTrouble[key]) {
            seekTrouble[key] = { fails: 0, noSeek: false, noResume: false, reason: '', useMse: false, verdict: '', kind: '' };
        }
        return seekTrouble[key];
    }

    function canSeek() {
        return !!(current && !current.isLive && !trouble().noSeek);
    }

    function notice(text) { App.Bus.emit('player:notice', { text: text }); }

    /** Konum bildirimi geldi: oynatma ilerliyorsa bu konum "gercek"tir. */
    function noteProgress(ms) {
        if (watch) {
            if (watch.lastMs < 0) { watch.lastMs = ms; return; }
            if (Math.abs(ms - watch.lastMs) < 400) { return; }
            disarmWatch();                 /* ilerliyor: sarma tuttu */
        }
        goodPos = ms;
    }

    /** @param {number} [limitMs] ilerleme beklenecek sure (varsayilan STALL_MS) */
    function armWatch(target, isResume, limitMs) {
        disarmWatch();
        if (!current || current.isLive) { return; }
        var gen = streamGen;
        var limit = limitMs || STALL_MS;
        var w = { target: target, resume: !!isResume, lastMs: -1, since: Date.now(), timer: null };
        watch = w;
        w.timer = setInterval(function () {
            if (watch !== w || gen !== streamGen || !current ||
                state === STATE.ERROR || state === STATE.IDLE) {
                clearInterval(w.timer);
                if (watch === w) { watch = null; }
                return;
            }
            if (state === STATE.PAUSED) { w.since = Date.now(); return; }
            if (Date.now() - w.since < limit) { return; }
            disarmWatch();
            seekFailed(w.target, 'congelado', w.resume, true);
        }, 1000);
    }

    function disarmWatch() {
        if (watch) { clearInterval(watch.timer); watch = null; }
    }

    /** Ayni yayini bastan ac (motor takildi); startMs > 5 sn ise oraya sar */
    function reload(startMs) {
        if (!current) { return; }
        var item = current.item;
        var url = current.url;
        seekPending = (!current.isLive && startMs > 5000) ? startMs : 0;
        App.Bus.emit('player:recovering', { reason: 'seek' });
        chooseEngine().stop();
        startStream(item, url, true);
    }

    /**
     * Sarma hata verdi, yanit vermedi veya ardindan goruntu dondu.
     * Oynatici hicbir durumda donuk birakilmaz:
     *  - kullanici sarmasi: gercekten oynatilan son konuma donulur;
     *    oynatici takildiysa yayin o noktadan yeniden acilir
     *  - ayni icerikte ikinci sorun: bu oturumda sarma kapatilir
     *  - kaldigi yerden devam sarmasi (yeni acilan yayinda bile)
     *    basarisiz: icerik sarilamiyor -> bastan oynatilir
     * @param {boolean} stuck oynatici takili, yayin yeniden acilmali
     */
    function seekFailed(target, reason, isResume, stuck) {
        if (!current || current.isLive) { return; }
        var rec = trouble();
        rec.fails++;
        if (rec.fails >= 2) { rec.noSeek = true; }
        if (isResume) { rec.noSeek = true; rec.noResume = true; }
        log.warn('problema al adelantar (' + reason + '): destino ' + Math.round(target / 1000) + ' s' +
                 ' | se quedó en ' + Math.round(goodPos / 1000) + ' s | fallos ' + rec.fails +
                 (rec.noSeek ? ' | adelanto desactivado' : ''));

        disarmWatch();
        resumeHold = false;
        seekState = { busy: 0, target: -1, settleUntil: 0, settleTarget: 0, resume: false };

        if (isResume) {
            /* Yeni acilan yayinda bile sarilamadi. Gercek TV'de reddedilen
               sarmadan sonra oynatici takili kalir (duraklat/devam da
               kurtarmaz): beklemeden bastan ac. */
            notice('No se pudo volver al punto donde ibas; se reinicia desde el principio. ' +
                   'Este contenido no permite adelantar ni retroceder.');
            reload(0);
            return;
        }

        position = goodPos;
        App.Bus.emit('player:time', { position: position, duration: duration });
        if (stuck && rec.noResume) {
            /* Kaldigi yere sarmak da calismiyor: tek secenek bastan acmak */
            notice('La imagen se congeló; la transmisión vuelve a empezar.');
            reload(0);
        } else if (stuck) {
            notice(rec.noSeek
                ? 'Este contenido no permite adelantar ni retroceder; sigue desde donde quedaste.'
                : 'El avance se trabó; la transmisión vuelve desde donde estabas.');
            reload(goodPos);
        } else {
            notice(rec.noSeek ? 'Este contenido no permite adelantar ni retroceder.' : 'No se pudo saltar a ese punto.');
            /* goruntu takildiysa kisa surede yeniden acilir */
            armWatch(goodPos, false, STALL_AFTER_ERROR_MS);
        }
    }

    /**
     * Oynaticinin SU ANKI konumu. "position" yarim saniyede bir gelen
     * bildirimle guncellenir; sarma hesabinda onu kullanmak 10 sn'lik
     * sarmayi ~9,5 sn yapiyordu. Sarma surerken veya hemen sonrasinda
     * (oynatici eski konumu bildirebilir) ve devam sarmasi beklenirken
     * bilinen konum kullanilir.
     */
    function livePosition() {
        if (!current || current.isLive || seekState.busy || resumeHold ||
            Date.now() < seekState.settleUntil || (state !== STATE.PLAYING && state !== STATE.PAUSED)) {
            return position;
        }
        var eng = chooseEngine();
        if (eng.isBusy && eng.isBusy()) { return position; }
        var t = 0;
        try { t = eng.getCurrentTime(); } catch (e) { t = 0; }
        /* Mantiksiz deger (0 veya bildirilenden cok farkli) -> bildirileni kullan */
        if (!(t > 0) || Math.abs(t - position) > 3000) { return position; }
        return t;
    }

    function hasNext() {
        return context.items.length > 0 && context.index >= 0 && context.index < context.items.length - 1;
    }

    /** Konum kaydediciyi baslat (yalnizca VOD icin) */
    function startPositionSaver() {
        stopPositionSaver();
        if (!current || current.isLive) { return; }
        saveTimer = setInterval(function () {
            if (!current || state !== STATE.PLAYING) { return; }
            App.History.updatePosition(current.item.key,
                Math.floor(goodPos / 1000), Math.floor(duration / 1000));
        }, POSITION_SAVE_MS);
    }

    function stopPositionSaver() {
        if (saveTimer) { clearInterval(saveTimer); saveTimer = null; }
    }

    /**
     * Hata sonrasi kurtarma stratejisi.
     */
    function recover(err) {
        if (!current) { setState(STATE.ERROR); return; }

        var item = current.item;
        var gen = streamGen;
        log.warn('intento de recuperación', 'attempt=' + attempt, 'triedAlt=' + triedAlt, err.detail);

        /* 1) Canli yayin + Xtream: alternatif format dene (.m3u8 <-> .ts) */
        if (!triedAlt && current.isLive) {
            var alt = App.Content.altStreamUrl(item, current.url);
            if (alt && alt !== current.url) {
                triedAlt = true;
                log.info('probando un formato alternativo');
                App.Bus.emit('player:recovering', { reason: 'format' });
                setTimeout(function () {
                    /* Kullanici bu arada kanal degistirdiyse eskisini acma */
                    if (gen === streamGen && current) { startStream(item, alt, true); }
                }, 400);
                return;
            }
        }

        /* 2) Reintentos: solo VOD. En vivo ya se probó el formato
           alterno; repetir alarga el cuelgue en canales muertos. */
        if (!current.isLive && attempt < RETRY_LIMIT) {
            attempt++;
            if (goodPos > 5000) { seekPending = goodPos; }
            log.info('reintento', attempt + '/' + RETRY_LIMIT);
            App.Bus.emit('player:recovering', { reason: 'retry', attempt: attempt });
            setTimeout(function () {
                if (gen === streamGen && current) { startStream(current.item, current.url, true); }
            }, RETRY_DELAY);
            return;
        }

        /* 3) Uygulama oynaticisi (MSE) tekrar tekrar hata verdiyse bu icerigi
              Samsung oynaticisiyla dene */
        var rec = trouble();
        if (engine === mseEngine && rec.useMse && !rec.noMse) {
            rec.noMse = true;
            attempt = 0;
            if (!current.isLive && goodPos > 5000) { seekPending = goodPos; }
            log.warn('El reproductor MSE falló, se reabre con AVPlay');
            App.Bus.emit('player:recovering', { reason: 'retry', attempt: 1 });
            setTimeout(function () {
                if (gen === streamGen && current) { startStream(current.item, current.url, true); }
            }, RETRY_DELAY);
            return;
        }

        /* 4) Pes et */
        setState(STATE.ERROR);
        /* Agotados el formato alterno y los reintentos: este canal no
           emite. Queda marcado para no repetir la espera al abrirlo. */
        if (item && item.type === 'live') {
            App.Health.mark(item.id, 'sin');
        }
        var msg = (lastError && lastError.message) || err.message;
        App.Bus.emit('player:error', {
            code: err.code,
            message: msg,
            detail: err.detail || (lastError && lastError.code) || '',
            item: item
        });
    }

    /** Dusuk seviyeli baslatma */
    function startStream(item, url, isRetry) {
        var isLive = (item.type === 'live');
        var gen = ++streamGen;
        preparing = true;

        current = { item: item, url: url, isLive: isLive };
        if (!isRetry) { attempt = 0; triedAlt = false; lastError = null; }

        position = 0;
        duration = 0;
        disarmWatch();
        armLiveOpen(gen);
        resumeHold = false;
        startNotice = '';
        seekState = { busy: 0, target: -1, settleUntil: 0, settleTarget: 0, resume: false };
        if (!isRetry) {
            selectedTrack = { AUDIO: null, TEXT: null };
            subtitleHidden = true;
            manualPick = { AUDIO: false, TEXT: false };
            reselect = false;
            /* Oynatma baslayana kadar "kaldigi yer" baslangic noktasidir */
            goodPos = isLive ? 0 : seekPending;
        } else {
            /* Yeniden acilan yayinda parcalar varsayilana doner: otomatik
               secilenler yeniden secilsin, elle secilenler geri yuklensin. */
            if (!manualPick.AUDIO) { selectedTrack.AUDIO = null; }
            if (!manualPick.TEXT) { selectedTrack.TEXT = null; }
            reselect = true;
        }

        setState(STATE.LOADING);

        var opts = {
            isLive: isLive,
            displayMode: App.Settings.get('displayMode'),
            use4K: App.Settings.get('mode4K') !== false,
            userAgent: App.Settings.get('userAgent') || '',
            androidPaused: androidPausedStart
        };

        log.info('iniciando:', item.name, '|', U.truncate(url, 100));

        return precheck(item, url).then(function () {
            if (gen !== streamGen) { return false; }

            /* Bu icerikte kaldigi yere sarilamiyorsa (dosya yapisi veya daha
               once basarisiz oldu) tekrar denenmez - goruntu donardi. */
            var rec = trouble();
            decideEngine(rec, item, url);
            if (!isLive && seekPending > 0 && rec.noResume) {
                seekPending = 0;
                startNotice = (rec.reason === 'index')
                    ? 'El archivo de este episodio no permite adelantar ni retroceder; se reproduce desde el inicio.'
                    : 'Este contenido no permite volver al punto donde ibas; se reinicia desde el principio.';
            }
            /* MSE oynaticisi kaldigi yerden dogrudan baslar (AVPlay yok sayar) */
            opts.startMs = (!isLive && seekPending > 0) ? seekPending : 0;
            return prepareAndPlay(engineFor(rec), item, url, opts, isLive, isRetry, gen);
        });
    }

    /**
     * MKV'de sarma dizini TV'nin okuyamayacagi bicimdeyse sarma ve
     * kaldigi yerden devam oynatmadan ONCE kapatilir (player/seekcheck.js).
     * Hesap tek baglantili olsa da sorun olmaz: istek AVPlay acilmadan
     * biter. Sonuc belirsizse hicbir sey degismez.
     */
    function precheck(item, url) {
        if (App.AndroidPlayer && App.AndroidPlayer.isAvailable()) { return Promise.resolve(); }
        var rec = trouble();
        if (!App.SeekCheck || !current || current.isLive || rec.verdict) {
            return Promise.resolve();
        }
        return App.SeekCheck.check(item, url).then(function (v) {
            rec.verdict = v || 'unknown';
        }, function () { rec.verdict = 'unknown'; /* belirsiz: engelleme */ });
    }

    /**
     * Motor karari (her acilista; ayar degisirse bir sonraki acilista gecerli):
     *  - sarma dizini TV tarafindan okunamayan MKV -> MSE (zorunlu)
     *  - Ayarlar > Film/Dizi Oynaticisi = Uygulama oynaticisi -> tum MKV'ler MSE
     *  - digerleri, canli yayin ve MSE'nin acamadigi dosyalar -> AVPlay
     */
    function decideEngine(rec, item, url) {
        if (App.AndroidPlayer && App.AndroidPlayer.isAvailable()) {
            if (rec.kind !== 'android') { rec.fails = 0; rec.noSeek = false; rec.noResume = false; rec.reason = ''; }
            rec.useMse = false; rec.kind = 'android';
            return;
        }
        var mse = false;
        if (current && !current.isLive && mseUsable() && !rec.noMse) {
            var mkv = !!(App.SeekCheck && App.SeekCheck.isMkv(item, url));
            mse = rec.verdict === 'noindex' || (mkv && App.Settings.get('vodPlayer') === 'mse');
        }
        var kind = mse ? 'mse' : 'base';
        if (rec.kind && rec.kind !== kind) {
            /* Motor degisti: oncekinin sarma sorunlari bu motor icin gecerli degil */
            rec.fails = 0;
            rec.noSeek = false;
            rec.noResume = false;
            rec.reason = '';
        }
        if (mse && rec.kind !== 'mse') {
            log.info(rec.verdict === 'noindex'
                ? 'el TV no puede leer el índice de avance; se abre con el reproductor MSE:'
                : 'Ajuste: reproductor de la app (MSE):', item.name);
        }
        rec.kind = kind;
        rec.useMse = mse;
        if (!mse && rec.verdict === 'noindex' && rec.reason !== 'index') { disableSeekForIndex(rec, item); }
    }

    function disableSeekForIndex(rec, item) {
        rec.useMse = false;
        rec.noSeek = true;
        rec.noResume = true;
        rec.reason = 'index';
        log.warn('el televisor no puede leer el índice de búsqueda de este archivo; saltos desactivados:', item.name);
    }

    function prepareAndPlay(eng, item, url, opts, isLive, isRetry, gen) {
        return eng.prepare(url, opts).then(function () {
            /* Bu arada baska bir yayin istendiyse bu sonuc gecersizdir */
            if (gen !== streamGen) { return false; }
            preparing = false;

            duration = eng.getDuration();
            if (eng.name === 'android') {
                position = eng.getCurrentTime(); goodPos = position; seekPending = 0;
            }
            if (eng.name === 'android' && opts.androidPaused) { setState(STATE.PAUSED); }
            else { eng.play(); setState(STATE.PLAYING); }

            /* Kaldigi yerden devam */
            if (!isLive && seekPending > 0) {
                var target = seekPending;
                seekPending = 0;
                position = target;
                resumeHold = true;
                setTimeout(function () {
                    if (gen === streamGen) { engineSeek(target, true); }
                }, 600);
            }

            startPositionSaver();

            /* Parca listesi ancak hazirlik bitince dolar; kisa bir gecikmeyle
               kayitli ses/altyazi dilini uygula. */
            schedulePrefs(900);

            App.Bus.emit('player:item', {
                item: item,
                index: context.index,
                total: context.items.length,
                retry: !!isRetry          /* ayni icerik yeniden acildi */
            });
            if (startNotice) { notice(startNotice); startNotice = ''; }
            return true;
        }, function (err) {
            if (gen !== streamGen) { return false; }
            preparing = false;
            var rec = trouble();
            if (eng === mseEngine && rec.useMse) {
                /* MSE acilamadi (desteklenmeyen kodek vb.): normal oynaticiyla ac.
                   Sarma dizini okunamayan dosyada sarma kapali olur (decideEngine). */
                log.warn('No se pudo abrir el reproductor MSE, seguimos con AVPlay:', (err && (err.detail || err.message)) || '');
                rec.noMse = true;
                startStream(item, url, true);
                return false;
            }
            recover(App.AppError.wrap(err, App.ERR.PLAYER));
            return false;
        });
    }

    /* El mismo canal en vivo ya esta abierto (el preview pasa a pantalla
       completa): abrirlo otra vez es una conexion NUEVA al mismo canal, justo
       despues de cerrar la primera. El proveedor tarda en soltar la sesion
       vieja y a veces deja colgada la nueva hasta agotar LIVE_OPEN_MS: el
       preview cargaba y la pantalla completa no. Se conserva el stream que ya
       suena; solo cambian el modo y el contexto de zapping. */
    function canAdopt(item) {
        return !!(current && current.isLive && item && item.type === 'live' &&
            current.item && current.item.key === item.key &&
            (state === STATE.PLAYING || state === STATE.BUFFERING || state === STATE.LOADING));
    }

    function adopt() {
        log.info('se conserva el stream que ya suena:', current.item.name);
        /* La vista que acaba de montarse no vio los eventos anteriores. */
        App.Bus.emit('player:state', { state: state, item: current.item });
        if (!preparing) {
            App.Bus.emit('player:item', {
                item: current.item,
                index: context.index,
                total: context.items.length,
                retry: false
            });
        }
        return Promise.resolve(true);
    }

    var P = {
        STATE: STATE,

        init: function () {
            chooseEngine();
            return P;
        },

        engineName: function () { return chooseEngine().name; },

        /**
         * Icerik oynat.
         * @param {object} item  normalize edilmis icerik
         * @param {object} [opts] {context:{items,index}, resume:boolean, startMs:number,
         *        adopt:boolean (reutiliza el stream si ese canal en vivo ya suena)}
         */
        play: function (item, opts) {
            opts = opts || {};
            androidPausedStart = !!opts.androidPaused;
            previewMode = !!opts.preview;
            if (!item) { return Promise.resolve(false); }

            if (opts.context) {
                context = {
                    items: opts.context.items || [],
                    index: (opts.context.index !== undefined) ? opts.context.index : -1
                };
            }

            if (opts.adopt && canAdopt(item)) { return adopt(); }

            var url = App.Content.streamUrl(item);
            if (!url) {
                setState(STATE.ERROR);
                App.Bus.emit('player:error', {
                    code: App.ERR.NOT_FOUND,
                    message: 'No se pudo armar la dirección de este contenido.',
                    item: item
                });
                return Promise.resolve(false);
            }

            /* Kaldigi yerden devam (film / bolum).
               startMs SAYI olarak verildiyse (0 dahil) o uygulanir: "Bastan
               oynat" 0 gonderir. Onceden 0 "belirtilmemis" sayiliyor, otomatik
               devam acikken yine kayitli konuma sariliyordu. */
            seekPending = 0;
            if (item.type !== 'live') {
                if (typeof opts.startMs === 'number') {
                    seekPending = Math.max(0, opts.startMs);
                } else if (opts.resume !== false) {
                    var sec = App.History.resumeOf(item.key);
                    if (sec > 0) { seekPending = sec * 1000; }
                }
            }

            App.History.push(item);
            return startStream(item, url, false);
        },

        /** Listedeki i. ogeyi oynat */
        playIndex: function (i) {
            if (i < 0 || i >= context.items.length) { return Promise.resolve(false); }
            context.index = i;
            return P.play(context.items[i], { context: context });
        },

        /**
         * Cambia de canal. Salta los marcados sin señal para no encadenar
         * reconexiones muertas. Si todos están 'sin', abre el siguiente igual.
         */
        zap: function (delta) {
            if (!context.items.length) { return Promise.resolve(false); }
            var n = context.items.length;
            var step = delta >= 0 ? 1 : -1;
            var next = context.index + step;
            if (next < 0) { next = n - 1; }
            if (next >= n) { next = 0; }
            var start = next;
            for (var guard = 0; guard < n; guard++) {
                var it = context.items[next];
                if (!it || it.type !== 'live' || App.Health.state(it.id) !== 'sin') {
                    return P.playIndex(next);
                }
                next += step;
                if (next < 0) { next = n - 1; }
                if (next >= n) { next = 0; }
                if (next === context.index) { break; }
            }
            return P.playIndex(start);
        },

        /** Kanal numarasi ile gecis (numpad) */
        zapToNumber: function (num) {
            for (var i = 0; i < context.items.length; i++) {
                if (U.toInt(context.items[i].num, -1) === num) { return P.playIndex(i); }
            }
            /* Numara bulunamadi -> sirasal indeks olarak dene */
            if (num >= 1 && num <= context.items.length) { return P.playIndex(num - 1); }
            return Promise.resolve(false);
        },

        /**
         * Duraklat / devam et.
         * Motor duraklatmayi reddederse (ornek: AVPlay canli yayinda) durum
         * DEGISTIRILMEZ; onceden ekranda "Duraklatildi" yazarken goruntu
         * akmaya devam ediyordu.
         * @returns {string} yeni durum
         */
        togglePause: function () {
            var eng = chooseEngine();
            if (state === STATE.PLAYING || state === STATE.BUFFERING) {
                if (eng.pause()) { setState(STATE.PAUSED); }
            } else if (state === STATE.PAUSED) {
                if (eng.resume()) { setState(STATE.PLAYING); }
            }
            androidPausedStart = state === STATE.PAUSED;
            return state;
        },

        /** Goreli sarma. Suren bir sarma varsa ONUN HEDEFINDEN devam eder. */
        seekBy: function (deltaMs) {
            var base = seekState.busy ? seekState.target : livePosition();
            return engineSeek(base + deltaMs);
        },

        seekTo: function (ms) { return engineSeek(ms); },

        /** Bu icerikte sarma kullanilabilir mi (sorun cikinca kapanir) */
        canSeek: function () { return canSeek(); },

        /** Sarma kapaliyken kullaniciya gosterilecek aciklama */
        noSeekText: function () {
            return trouble().reason === 'index'
                ? 'El archivo de este episodio no permite adelantar ni retroceder'
                : 'Este contenido no permite adelantar ni retroceder';
        },

        /** Sarma suruyor mu (veya az once bitti mi) */
        isSeeking: function () {
            return seekState.busy > 0 || Date.now() < seekState.settleUntil;
        },

        /** Hata ekranindaki "Reintentar" */
        retry: function () {
            if (!current) { return Promise.resolve(false); }
            attempt = 0;
            triedAlt = false;
            lastError = null;
            var item = current.item;
            var url = App.Content.streamUrl(item);
            if (!current.isLive && goodPos > 5000) { seekPending = goodPos; }
            return startStream(item, url || current.url, false);
        },

        /** Ses/goruntu akisini yeniden baslat (donmus yayin icin) */
        restart: function () {
            if (!current) { return Promise.resolve(false); }
            log.info('reiniciando el flujo');
            var item = current.item;
            var url = current.url;
            /* Filmde/bolumde kalinan yerden devam et (gercekten oynatilan
               son konum; donmaya yol acan sarma hedefi degil) */
            if (!current.isLive && goodPos > 5000) { seekPending = goodPos; }
            chooseEngine().stop();
            attempt = 0;
            return startStream(item, url, false);
        },

        suspendAndroid: function (snapshot) {
            if (!current || chooseEngine().name !== 'android') { P.stop(); return null; }
            var saved = { item: current.item, context: context, position: goodPos,
                paused: snapshot.generation === engine.generation && typeof snapshot.playWhenReady === 'boolean' ? !snapshot.playWhenReady : state === STATE.PAUSED,
                account: App.Xtream && App.Xtream.isConfigured() ? JSON.stringify(App.Xtream.getConfig()) : '' };
            if (snapshot.generation === engine.generation && !seekState.busy && !resumeHold && !watch &&
                typeof snapshot.position === 'number' && isFinite(snapshot.position)) {
                goodPos = Math.max(0, snapshot.position); saved.position = goodPos;
                if (snapshot.duration > 0) { duration = snapshot.duration; }
            }
            P.stop();
            return saved;
        },

        stop: function () {
            stopPositionSaver();
            if (prefTimer) { clearTimeout(prefTimer); prefTimer = null; }
            disarmWatch();
            clearLiveOpen();
            if (current && !current.isLive && goodPos > 0) {
                App.History.updatePosition(current.item.key,
                    Math.floor(goodPos / 1000), Math.floor(duration / 1000));
            }
            if (engine) { engine.stop(); }
            streamGen++;          /* bekleyen sonuc/zamanlayicilar gecersiz */
            preparing = false;
            current = null;
            previewMode = false;
            position = 0;
            duration = 0;
            goodPos = 0;
            resumeHold = false;
            seekState = { busy: 0, target: -1, settleUntil: 0, settleTarget: 0, resume: false };
            setState(STATE.IDLE);
        },

        dispose: function () {
            stopPositionSaver();
            disarmWatch();
            clearLiveOpen();
            if (engine) { try { engine.dispose(); } catch (e) { } }
            engine = null;
            baseEngine = null;
            mseEngine = null;
            current = null;
            previewMode = false;
            state = STATE.IDLE;
        },

        /** Recorta el plano de video (preview en panel lateral). */
        setDisplayRect: function (x, y, w, h) {
            var eng = chooseEngine();
            if (eng && eng.setDisplayRect) { eng.setDisplayRect(x, y, w, h); }
        },

        setFullscreen: function () {
            var eng = chooseEngine();
            if (eng && eng.setFullscreen) { eng.setFullscreen(); }
            else if (eng && eng.setDisplayRect) {
                eng.setDisplayRect(0, 0, window.innerWidth, window.innerHeight);
            }
            previewMode = false;
        },

        isPreview: function () { return !!previewMode; },

        /* ---------- Sorgu ---------- */
        getState: function () { return state; },
        isPlaying: function () { return state === STATE.PLAYING || state === STATE.BUFFERING; },
        getItem: function () { return current ? current.item : null; },
        getUrl: function () { return current ? current.url : ''; },
        getPosition: function () { return position; },
        /** Sarma hesabi icin oynaticinin anlik konumu (bkz. livePosition) */
        getLivePosition: function () { return livePosition(); },
        getDuration: function () { return duration; },
        getContext: function () { return context; },
        getIndex: function () { return context.index; },
        getLastError: function () { return lastError; },
        isLive: function () { return !!(current && current.isLive); },

        /* ---------- Parca (ses/altyazi) secimi ---------- */
        getTracks: function (type) {
            var all = chooseEngine().getTracks();
            if (!type) { return all; }
            return all.filter(function (t) { return t.type === type; });
        },

        selectTrack: function (type, index) {
            var eng = chooseEngine(), gen = streamGen;
            function remember(ok) {
                if (gen !== streamGen) { return false; }
                if (ok) { selectedTrack[type] = index; manualPick[type] = true; }
                return ok;
            }
            if (eng.selectTrackAsync) { return eng.selectTrackAsync(type, index).then(remember); }
            return remember(eng.selectTrack(type, index));
        },

        /**
         * Kullanicinin sectigi dili KALICI olarak hatirla.
         * @param {string} type 'AUDIO' | 'TEXT'
         * @param {string} lang dil kodu, altyazi icin 'off' de olabilir
         */
        rememberTrackLang: function (type, lang) {
            var key = (type === 'AUDIO') ? 'preferredAudioLang' : 'preferredSubtitleLang';
            App.Settings.set(key, lang || '');
            log.info('preferencia de idioma guardada:', key, '=', lang || '(ninguno)');
        },

        getPreferredLang: function (type) {
            return App.Settings.get(type === 'AUDIO' ? 'preferredAudioLang' : 'preferredSubtitleLang');
        },

        applyTrackPreferences: applyTrackPreferences,

        /** Menude "elegido" isaretini gosterebilmek icin */
        getSelectedTrack: function (type) { return selectedTrack[type]; },

        /** Altyazi katmanini gizle/goster (AVPlay setSilentSubtitle) */
        setSubtitleHidden: function (hidden) {
            subtitleHidden = !!hidden;
            manualPick.TEXT = true;        /* kullanici karari otomatige baskin */
            chooseEngine().setSubtitleHidden(hidden);
            if (hidden) { selectedTrack.TEXT = null; }
        },

        isSubtitleHidden: function () { return subtitleHidden; },

        /* ---------- Sonraki icerik (dizi bolumu / liste) ---------- */

        hasNext: function () { return hasNext(); },

        nextItem: function () {
            return hasNext() ? context.items[context.index + 1] : null;
        },

        /** Sonraki ogeye gec (otomatik bolum gecisi) */
        playNext: function () {
            if (!hasNext()) { return Promise.resolve(false); }
            return P.playIndex(context.index + 1);
        },

        /** Kalan sure (ms). Canli yayinda 0 doner. */
        remaining: function () {
            if (!duration || (current && current.isLive)) { return 0; }
            return Math.max(0, duration - position);
        },

        setDisplayMode: function (mode) {
            App.Settings.set('displayMode', mode);
            chooseEngine().setDisplayMethod(mode);
        },

        getBandwidth: function () { return chooseEngine().getBandwidth(); },

        setContext: function (items, index) {
            context = { items: items || [], index: (index === undefined ? -1 : index) };
        }
    };

    App.Player = P;
})(window.App = window.App || {});
