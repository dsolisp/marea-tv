/* ============================================================
   services/backup.js
   YEDEKLE / GERI YUKLE

   NEDEN GEREKLI?
   Tizen bir .wgt paketini yeniden kurarken uygulamanin localStorage
   verisini SILER. Bu yuzden her yeni build sonrasi kaydedilmis
   playlistler, favoriler ve gecmis kayboluyordu.

   COZUM: Veriler uygulama disindaki bir klasore JSON olarak yazilir.
   Bu klasorler uygulama kaldirilsa bile silinmez:

     removable/<USB>   -> USB bellek        (EN GUVENILIR, TV'ler arasi tasinir)
     downloads         -> TV indirilenler klasoru
     documents         -> TV belgeler klasoru

   KULLANILAN TIZEN API'SI: tizen.filesystem
     tizen.filesystem.listStorages(cb)          -> baglı depolamalari listeler
     tizen.filesystem.resolve(root, cb, err, 'rw')
     dir.createFile(name) / file.openStream('w'|'r', cb, err, 'UTF-8')
   Gerekli privilege'lar config.xml'de tanimlidir:
     http://tizen.org/privilege/filesystem.read
     http://tizen.org/privilege/filesystem.write

   PC tarayicisinda tizen.filesystem yoktur; bu durumda yedek metni
   ekranda gosterilir/kopyalanabilir bicimde dondurulur.
   ============================================================ */
(function (App) {
    'use strict';

    var log = App.Logger.get('Backup');
    var U = App.Utils;

    var FILE_NAME = 'marea-tv-respaldo.json';
    var FORMAT_VERSION = 1;

    function fsApi() {
        return (window.tizen && tizen.filesystem) ? tizen.filesystem : null;
    }

    /* ---------------- Yedek icerigi ---------------- */

    /**
     * Yedeklenecek her seyi tek bir nesnede toplar.
     * Sifreler DUZ METIN olarak yazilir; yedek dosyasi kullanicinin
     * kendi USB bellegindedir ve baska bir cihaza tasinabilmesi icin
     * cozulmus olmasi gerekir. Bu, ekranda acikca uyarilir.
     */
    function collect() {
        var profiles = App.Profiles.list();
        var full = [];
        for (var i = 0; i < profiles.length; i++) {
            var p = App.Profiles.get(profiles[i].id);
            if (p) { full.push(p); }
        }

        return {
            app: 'IPTV Player',
            version: FORMAT_VERSION,
            createdAt: new Date().toISOString(),
            profiles: full,
            activeId: App.Profiles.activeId(),
            favorites: App.Favorites.list(),
            history: App.History.list(),
            settings: App.Settings.get()
        };
    }

    /**
     * Yedegi uygular.
     * @param {object} data
     * @param {object} opts {profiles, favorites, history, settings} (hepsi varsayilan true)
     * @returns {object} ozet
     */
    function apply(data, opts) {
        opts = opts || {};
        if (!data || data.app !== 'IPTV Player' || !data.version) {
            throw new App.AppError(App.ERR.PARSE, 'no es una copia válida de Marea TV');
        }

        var summary = { profiles: 0, favorites: 0, history: 0, settings: false };

        /* --- Playlistler (kopyalari birlestir) --- */
        if (opts.profiles !== false && data.profiles && data.profiles.length) {
            var existing = App.Profiles.list();
            for (var i = 0; i < data.profiles.length; i++) {
                var p = data.profiles[i];
                /* Copias viejas pueden traer listas de formatos que ya no
                   existen: solo se restauran cuentas Xtream. */
                if (!p || p.type !== 'xtream') { continue; }

                /* Si la cuenta ya esta guardada, no se duplica */
                var dup = false;
                for (var j = 0; j < existing.length; j++) {
                    var e = existing[j];
                    if (e.host === p.host && e.username === p.username) { dup = true; break; }
                }
                if (dup) { continue; }

                App.Profiles.save({
                    name: p.name, host: p.host, username: p.username,
                    password: p.password, epgUrl: p.epgUrl
                });
                summary.profiles++;
            }
        }

        /* --- Favoriler --- */
        if (opts.favorites !== false && data.favorites && data.favorites.length) {
            for (var f = 0; f < data.favorites.length; f++) {
                if (App.Favorites.add(data.favorites[f])) { summary.favorites++; }
            }
        }

        /* --- Izleme gecmisi --- */
        if (opts.history !== false && data.history && data.history.length) {
            /* En eskiden yeniye ekle ki siralama korunsun */
            for (var h = data.history.length - 1; h >= 0; h--) {
                var rec = data.history[h];
                App.History.push(rec);
                if (rec.position) {
                    App.History.updatePosition(rec.key, rec.position, rec.duration);
                }
                summary.history++;
            }
        }

        /* --- Ayarlar --- */
        if (opts.settings !== false && data.settings) {
            for (var k in data.settings) {
                if (Object.prototype.hasOwnProperty.call(data.settings, k) &&
                    Object.prototype.hasOwnProperty.call(App.Settings.DEFAULTS, k)) {
                    App.Settings.set(k, data.settings[k]);
                }
            }
            summary.settings = true;
        }

        log.info('copia aplicada', JSON.stringify(summary));
        return summary;
    }

    /* ---------------- Dosya sistemi ---------------- */

    /**
     * Yazilabilir hedef klasorleri sirayla dener.
     * @returns {Promise<Array<{label, dir}>>}
     */
    function listTargets() {
        var fs = fsApi();
        if (!fs) {
            return Promise.reject(new App.AppError(App.ERR.UNSUPPORTED,
                'no hay tizen.filesystem (modo navegador de PC)'));
        }

        var candidates = [];

        return new Promise(function (resolve) {
            /* Once takili USB bellekleri bul */
            try {
                fs.listStorages(function (storages) {
                    for (var i = 0; i < storages.length; i++) {
                        var st = storages[i];
                        if (st.type === 'EXTERNAL' && st.state === 'MOUNTED') {
                            candidates.push({ label: 'USB: ' + st.label, root: st.label });
                        }
                    }
                    resolve(candidates);
                }, function () { resolve(candidates); });
            } catch (e) {
                resolve(candidates);
            }
        }).then(function (usb) {
            /* Ardindan TV'nin standart klasorleri */
            var roots = usb.concat([
                { label: 'Descargas', root: 'downloads' },
                { label: 'Documentos', root: 'documents' },
                /* Carpeta compartida de la TV: en estos televisores no hay
                   "Descargas" ni "Documentos" como carpeta real, pero esta si
                   existe y queda a mano (y se puede leer por SSH). */
                { label: 'Compartida', root: 'file:///home/owner/share' }
            ]);

            var resolved = [];
            var chain = Promise.resolve();

            roots.forEach(function (r) {
                chain = chain.then(function () {
                    return new Promise(function (res) {
                        try {
                            fs.resolve(r.root, function (dir) {
                                resolved.push({ label: r.label, dir: dir });
                                res();
                            }, function () { res(); }, 'rw');
                        } catch (e2) { res(); }
                    });
                });
            });

            return chain.then(function () {
                if (!resolved.length) {
                    throw new App.AppError(App.ERR.UNSUPPORTED,
                        'no se encontró una carpeta escribible (¿está el USB conectado?)');
                }
                return resolved;
            });
        });
    }

    function writeFile(dir, text) {
        return new Promise(function (resolve, reject) {
            var file;
            try {
                /* Si ya existe, lo sobrescribe */
                try { file = dir.resolve(FILE_NAME); }
                catch (e) { file = dir.createFile(FILE_NAME); }
            } catch (e2) {
                return reject(new App.AppError(App.ERR.STORAGE, 'no se pudo crear el archivo: ' + (e2 && e2.message)));
            }

            try {
                file.openStream('w', function (stream) {
                    try {
                        stream.write(text);
                        stream.close();
                        resolve(file.toURI ? file.toURI() : FILE_NAME);
                    } catch (e3) {
                        reject(new App.AppError(App.ERR.STORAGE, 'fallo al escribir: ' + (e3 && e3.message)));
                    }
                }, function (err) {
                    reject(new App.AppError(App.ERR.STORAGE, 'no se pudo abrir el archivo: ' + (err && err.name)));
                }, 'UTF-8');
            } catch (e4) {
                reject(new App.AppError(App.ERR.STORAGE, (e4 && e4.message) || 'fallo al escribir'));
            }
        });
    }

    function readFile(dir) {
        return new Promise(function (resolve, reject) {
            var file;
            try {
                file = dir.resolve(FILE_NAME);
            } catch (e) {
                return reject(new App.AppError(App.ERR.NOT_FOUND, FILE_NAME + ' no encontrado'));
            }
            try {
                file.openStream('r', function (stream) {
                    try {
                        var text = stream.read(file.fileSize || 5000000);
                        stream.close();
                        resolve(text);
                    } catch (e2) {
                        reject(new App.AppError(App.ERR.STORAGE, 'fallo al leer'));
                    }
                }, function (err) {
                    reject(new App.AppError(App.ERR.STORAGE, 'no se pudo abrir el archivo: ' + (err && err.name)));
                }, 'UTF-8');
            } catch (e3) {
                reject(new App.AppError(App.ERR.STORAGE, (e3 && e3.message) || 'fallo al leer'));
            }
        });
    }

    function validateAndroidBackup(data) {
        function invalid() { throw new App.AppError(App.ERR.PARSE, 'La copia no tiene el formato esperado.'); }
        if (!data || data.app !== 'IPTV Player' || data.version !== FORMAT_VERSION) { invalid(); }
        ['profiles', 'favorites', 'history'].forEach(function (k) {
            if (data[k] !== undefined && (!Array.isArray(data[k]) || data[k].length > 20000)) { invalid(); }
        });
        function object(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
        function text(value, max, required) {
            if (typeof value !== 'string' || value.length > max || (required && !value.trim())) { invalid(); }
        }
        function number(value, max) {
            if (typeof value !== 'number' || !isFinite(value) || value < 0 || value > max) { invalid(); }
        }
        function url(value) {
            text(value, 8192, true);
            var a = document.createElement('a'); a.href = value;
            if (!/^https?:\/\/[^\/?#]/i.test(value) || !a.hostname || a.username || a.password || /[\x00-\x20\x7f]/.test(value)) { invalid(); }
        }
        function item(rec) {
            if (!object(rec) || ['live', 'movie', 'series', 'episode'].indexOf(rec.type) === -1) { invalid(); }
            if (typeof rec.id === 'number') { number(rec.id, 9007199254740991); }
            else { text(rec.id, 512, true); }
            text(rec.key, 1024, true);
            if (rec.key !== rec.type + ':' + rec.id) { invalid(); }
            ['name', 'logo', 'url', 'categoryName', 'containerExtension', 'epgChannelId', 'seriesName'].forEach(function (k) {
                if (rec[k] !== undefined) { text(rec[k], k === 'logo' || k === 'url' ? 8192 : 4096, false); }
            });
            ['categoryId', 'seriesId'].forEach(function (k) {
                if (rec[k] === undefined) { return; }
                if (typeof rec[k] === 'number') { number(rec[k], 9007199254740991); }
                else { text(rec[k], 512, false); }
            });
            ['num', 'season', 'episodeNum', 'addedAt', 'watchedAt', 'duration', 'position'].forEach(function (k) {
                if (rec[k] !== undefined) { number(rec[k], 9007199254740991); }
            });
            if (rec.finished !== undefined && typeof rec.finished !== 'boolean') { invalid(); }
        }
        (data.profiles || []).forEach(function (p) {
            if (!object(p) || typeof p.type !== 'string') { invalid(); }
            // Legacy non-Xtream accounts are ignored by apply(), never activated.
            if (p.type !== 'xtream') { return; }
            url(p.host); text(p.username, 4096, true); text(p.password, 4096, false);
            if (p.name !== undefined) { text(p.name, 4096, false); }
            if (p.epgUrl !== undefined && p.epgUrl !== '') { url(p.epgUrl); }
        });
        (data.favorites || []).forEach(item);
        (data.history || []).forEach(item);
        if (data.settings !== undefined) {
            if (!object(data.settings)) { invalid(); }
            var enums = {
                displayMode: ['PLAYER_DISPLAY_MODE_LETTER_BOX', 'PLAYER_DISPLAY_MODE_FULL_SCREEN', 'PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO'],
                preferredFormat: ['m3u8', 'ts'], vodPlayer: ['auto', 'mse'], startupView: ['home', 'live'],
                epgSource: ['auto', 'xmltv', 'off'], logLevel: ['debug', 'info', 'warn', 'error', 'none']
            };
            Object.keys(App.Settings.DEFAULTS).forEach(function (k) {
                if (!Object.prototype.hasOwnProperty.call(data.settings, k)) { return; }
                var value = data.settings[k], expected = typeof App.Settings.DEFAULTS[k];
                if (typeof value !== expected) { invalid(); }
                if (expected === 'number') { number(value, 86400); }
                if (expected === 'string') { text(value, k === 'userAgent' ? 4096 : 128, false); }
                if (enums[k] && enums[k].indexOf(value) === -1) { invalid(); }
                if (k === 'userAgent' && /[\r\n\x00]/.test(value)) { invalid(); }
            });
        }
    }

    function textFallback(exporting, text) {
        App.UI.Loading.hide(true);
        return App.UI.Modal.promptText(exporting ? 'Copia como texto' : 'Restaurar desde texto',
            'Este TV no tiene selector de archivos. No se guardó ningún archivo.\n' +
            (exporting ? 'Copiá este JSON a un lugar seguro. Incluye contraseñas sin cifrar.' :
                'Pegá el JSON de una copia. Cancelar conserva tus datos.'),
            { value: exporting ? text : '', readOnly: exporting,
                copy: exporting ? function (value) { return App.Android.command('backup.copy', { text: value }); } : null }
        ).then(function (value) {
            if (value === undefined) { throw new App.AppError(App.ERR.ABORTED, 'Cancelaste la copia.'); }
            return exporting ? { textOnly: true, label: 'Texto mostrado; ningún archivo guardado', bytes: 0 } :
                { text: value, label: 'Texto pegado' };
        });
    }

    var B = {
        FILE_NAME: FILE_NAME,

        isAvailable: function () { return !!fsApi() || !!(App.Android && App.Android.available()); },

        collect: collect,
        apply: apply,

        /** Yedegi metin olarak dondurur (dosyaya yazmadan) */
        toText: function () { return JSON.stringify(collect(), null, 1); },

        listTargets: listTargets,

        /**
         * Yedegi diske yaz.
         * @returns {Promise<{path, label, bytes}>}
         */
        save: function () {
            var text = B.toText();
            if (App.Android && App.Android.available()) {
                return App.Android.request('backup.save', { text: text }, { timeout: 600000 }).catch(function (e) {
                    if (e.code !== App.ERR.UNSUPPORTED) { throw e; }
                    return textFallback(true, text);
                });
            }
            return listTargets().then(function (targets) {
                var t = targets[0];    /* USB varsa o, yoksa Indirilenler */
                return writeFile(t.dir, text).then(function (path) {
                    log.info('copia escrita:', t.label, path);
                    return { path: path, label: t.label, bytes: text.length };
                });
            });
        },

        /**
         * Diskteki yedegi oku ve uygula.
         * @returns {Promise<object>} ozet
         */
        restore: function (opts) {
            if (App.Android && App.Android.available()) {
                return App.Android.request('backup.open', {}, { timeout: 600000 }).catch(function (e) {
                    if (e.code !== App.ERR.UNSUPPORTED) { throw e; }
                    return textFallback(false);
                }).then(function (found) {
                    var data;
                    try { data = JSON.parse(found.text); }
                    catch (e) { throw new App.AppError(App.ERR.PARSE, 'La copia está dañada.'); }
                    validateAndroidBackup(data);
                    var summary = apply(data, opts); summary.label = found.label; summary.createdAt = data.createdAt;
                    return summary;
                });
            }
            return listTargets().then(function (targets) {
                /* Dosyayi bulana kadar hedefleri sirayla dene */
                var idx = 0;
                function tryNext() {
                    if (idx >= targets.length) {
                        throw new App.AppError(App.ERR.NOT_FOUND,
                            FILE_NAME + ' no se encontró en ninguna carpeta');
                    }
                    var t = targets[idx++];
                    return readFile(t.dir).then(function (text) {
                        return { text: text, label: t.label };
                    }, function () { return tryNext(); });
                }
                return tryNext();
            }).then(function (found) {
                var data;
                try { data = JSON.parse(found.text); }
                catch (e) { throw new App.AppError(App.ERR.PARSE, 'la copia está dañada'); }
                var summary = apply(data, opts);
                summary.label = found.label;
                summary.createdAt = data.createdAt;
                return summary;
            });
        }
    };

    App.Backup = B;
})(window.App = window.App || {});
