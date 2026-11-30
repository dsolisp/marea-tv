/* ============================================================
   js/ui/modal.js - Onay / uyari / secim pencereleri
   Acikken TUM kumanda tuslarini kendisi isler (app.js once
   Modal.isOpen() kontrol eder). Boylece arka plandaki ekran
   yanlislikla tepki vermez.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;
    App.UI = App.UI || {};

    var backdrop = null;
    var currentState = null;   /* {items:[el], index:int, resolve:fn} */

    function build() {
        if (backdrop) { return; }
        backdrop = U.el('div', 'modal-back hidden');
        document.getElementById('overlay-root').appendChild(backdrop);
    }

    function paintFocus() {
        if (!currentState) { return; }
        for (var i = 0; i < currentState.items.length; i++) {
            U.toggleClass(currentState.items[i], 'is-focused', i === currentState.index);
        }
        ensureVisible(currentState.items[currentState.index]);

        /* Uzun listede "kacinci secenek" bilgisi (ornek: 7 / 20) */
        if (currentState.countEl && currentState.optionCount) {
            var n = Math.min(currentState.index + 1, currentState.optionCount);
            currentState.countEl.textContent = n + ' / ' + currentState.optionCount;
        }
    }

    /**
     * Uzun seceneklerde odakli satiri kaydirilabilir listede gorunur tut.
     *
     * ONCEKI HATA: .modal__list konumlandirilmamisti; offsetTop listeye
     * degil tum arka plana gore olculuyordu (modalin ekrandaki konumu kadar
     * fazla). Asagi inildikce liste gereginden cok kayiyor, secili satir
     * bir anda en uste firlayip ustten kesiliyordu. CSS'te liste artik
     * position:relative; burada da bir satirlik on izleme birakilir ki
     * secili satir kenara yapismasin.
     */
    function ensureVisible(el) {
        if (!el) { return; }
        var p = el.parentNode;
        if (!p || !p.classList || !p.classList.contains('modal__list')) { return; }
        var top = el.offsetTop;
        var h = el.offsetHeight;
        var bottom = top + h;
        var view = p.clientHeight;
        var pad = Math.min(h, Math.max(0, Math.floor((view - h) / 2)));

        if (top - pad < p.scrollTop) {
            p.scrollTop = Math.max(0, top - pad);
        } else if (bottom + pad > p.scrollTop + view) {
            p.scrollTop = bottom + pad - view;
        }
        U.toggleClass(p, 'has-more-above', p.scrollTop > 2);
        U.toggleClass(p, 'has-more-below', p.scrollTop + view < p.scrollHeight - 2);
    }

    function close(result) {
        if (!currentState) { return; }
        var res = currentState.resolve;
        if (currentState.field) { currentState.field.stopEdit(); }
        currentState = null;
        backdrop.classList.add('hidden');
        U.empty(backdrop);
        /* Modal kapaninca arka plandaki view odagini geri kazanir */
        App.Bus.emit('modal:close');
        if (res) { res(result); }
    }

    /**
     * Genel modal olusturucu.
     * @param {object} cfg {title, message, buttons:[{text, value, className}], defaultIndex, vertical}
     * @returns {Promise} secilen buton value'su
     */
    function open(cfg) {
        build();
        /* Ust uste modal acilmasin: oncekini iptal et */
        if (currentState) { close(undefined); }

        return new Promise(function (resolve) {
            var box = U.el('div', 'modal');

            if (cfg.title) { box.appendChild(U.el('div', 'modal__title', cfg.title)); }
            if (cfg.message) { box.appendChild(U.el('div', 'modal__msg', cfg.message)); }

            var items = [];
            var countEl = null, field = null;
            if (cfg.field) {
                field = App.UI.Field.create(cfg.field);
                box.appendChild(field.root); items.push(field.box);
            }

            if (cfg.options) {
                /* Dikey secim listesi */
                var listWrap = U.el('div', 'modal__list');
                for (var i = 0; i < cfg.options.length; i++) {
                    (function (opt) {
                        var row = U.el('div', 'modal__opt');
                        /* Simge / etiket / ipucu ayri sutunlarda dursun ki
                           ✔ isareti tum satirlarda ayni hizada olsun. */
                        row.appendChild(U.el('span', 'modal__opt-icon', opt.icon || '•'));
                        row.appendChild(U.el('span', 'modal__opt-label', opt.label));
                        row.appendChild(U.el('span', 'modal__opt-hint', opt.hint || ''));
                        /* Su an etkin olan secenek (odaktan bagimsiz isaret) */
                        if (opt.current) { row.classList.add('is-current'); }
                        row.__value = opt.value;
                        listWrap.appendChild(row);
                        items.push(row);
                    })(cfg.options[i]);
                }
                box.appendChild(listWrap);
                if (cfg.options.length > 6) {
                    countEl = U.el('div', 'modal__count', '');
                    box.appendChild(countEl);
                }
            }

            if (cfg.buttons && cfg.buttons.length) {
                var btns = U.el('div', 'modal__btns');
                for (var j = 0; j < cfg.buttons.length; j++) {
                    (function (b) {
                        var el = U.el('button', 'btn ' + (b.className || ''), b.text);
                        el.__value = b.value;
                        btns.appendChild(el);
                        items.push(el);
                    })(cfg.buttons[j]);
                }
                box.appendChild(btns);
            }

            backdrop.appendChild(box);
            backdrop.classList.remove('hidden');

            currentState = {
                items: items,
                index: U.clamp(cfg.defaultIndex || 0, 0, Math.max(0, items.length - 1)),
                resolve: resolve,
                field: field, copy: cfg.copy,
                horizontal: !cfg.options && !cfg.field,     /* butonlar yatay, secenekler dikey */
                cancelValue: cfg.cancelValue,
                countEl: countEl,
                optionCount: cfg.options ? cfg.options.length : 0
            };
            paintFocus();
            App.Bus.emit('modal:open');
        });
    }

    App.UI.Modal = {
        isOpen: function () { return !!currentState; },

        /** @returns {Promise<void>} */
        alert: function (title, message, okText) {
            return open({
                title: title,
                message: message,
                buttons: [{ text: okText || 'Aceptar', value: true, className: 'btn--primary' }],
                cancelValue: true
            });
        },

        /** @returns {Promise<boolean>} */
        confirm: function (title, message, opts) {
            opts = opts || {};
            return open({
                title: title,
                message: message,
                buttons: [
                    { text: opts.okText || 'Sí', value: true,
                      className: opts.danger ? 'btn--danger' : 'btn--primary' },
                    { text: opts.cancelText || 'No', value: false }
                ],
                defaultIndex: opts.defaultIndex !== undefined ? opts.defaultIndex : 1,
                cancelValue: false
            }).then(function (v) { return v === true; });
        },

        /**
         * Dikey secim listesi.
         * @param {string} title
         * @param {Array<{label,value,icon,hint}>} options
         * @returns {Promise} secilen value veya undefined (iptal)
         */
        choose: function (title, options, opts) {
            opts = opts || {};
            return open({
                title: title,
                message: opts.message,
                options: options,
                defaultIndex: opts.defaultIndex || 0,
                cancelValue: undefined
            });
        },

        /** Hata + "Reintentar" kalibi */
        retry: function (title, message, opts) {
            opts = opts || {};
            return open({
                title: title,
                message: message,
                buttons: [
                    { text: 'Reintentar', value: 'retry', className: 'btn--primary' },
                    { text: opts.secondText || 'Volver', value: 'back' }
                ],
                cancelValue: 'back'
            });
        },

        promptText: function (title, message, opts) {
            opts = opts || {};
            var buttons = [];
            if (opts.copy) { buttons.push({ text: 'Copiar texto', value: 'copy', className: 'btn--primary' }); }
            buttons.push({ text: opts.readOnly ? 'Listo' : 'Restaurar', value: 'text', className: 'btn--primary' });
            buttons.push({ text: 'Cancelar', value: undefined });
            return open({ title: title, message: message,
                field: { label: 'Copia JSON', value: opts.value || '', multiline: true, readOnly: !!opts.readOnly,
                    maxLength: 16 * 1024 * 1024, hint: 'OK para seleccionar o editar. Atrás cierra el teclado.' },
                copy: opts.copy, buttons: buttons, cancelValue: undefined });
        },

        /**
         * PIN de una carpeta protegida. Campo oculto y teclado numerico si la
         * TV lo ofrece. @returns {Promise<string|undefined>} undefined = cancelo
         */
        promptPin: function (title, message) {
            return open({
                title: title,
                message: message,
                field: { label: 'PIN', value: '', type: 'password', inputMode: 'numeric',
                         maxLength: 8, hint: 'OK para escribir el PIN. Atrás cancela.' },
                buttons: [
                    { text: 'Entrar', value: 'text', className: 'btn--primary' },
                    { text: 'Cancelar', value: undefined }
                ],
                cancelValue: undefined
            });
        },

        close: close,

        /** app.js tarafindan cagrilir. @returns {boolean} tus tuketildi mi */
        onKey: function (code) {
            if (!currentState) { return false; }
            var s = currentState;

            switch (code) {
                case KEY.UP:
                case KEY.LEFT:
                    if ((code === KEY.LEFT) !== s.horizontal) { return true; }
                    s.index = (s.index - 1 + s.items.length) % s.items.length;
                    paintFocus();
                    return true;

                case KEY.DOWN:
                case KEY.RIGHT:
                    if ((code === KEY.RIGHT) !== s.horizontal) { return true; }
                    s.index = (s.index + 1) % s.items.length;
                    paintFocus();
                    return true;

                case KEY.ENTER:
                case KEY.PLAY_PAUSE:
                    var el = s.items[s.index];
                    if (el && el.__field) { el.__field.startEdit(); return true; }
                    if (el && el.__value === 'copy' && s.copy && s.field) {
                        Promise.resolve(s.copy(s.field.getValue())).then(function (ok) {
                            if (ok !== false) { App.UI.Toast.info('Texto copiado. Incluye contraseñas sin cifrar.'); }
                            else { App.UI.Toast.error('No se pudo copiar el texto.'); }
                        }); return true;
                    }
                    close(el && el.__value === 'text' && s.field ? s.field.getValue() : el ? el.__value : undefined);
                    return true;

                case KEY.BACK:
                case KEY.EXIT:
                    close(s.cancelValue);
                    return true;

                default:
                    return true;   /* Con modal abierto ninguna tecla pasa detrás */
            }
        }
    };

    /* Gestión centralizada del PIN de la carpeta «Adultos» (en vivo, películas,
       series y Ajustes). Un único estado de sesión y una sola clave local. */
    var K_ADULT_PIN = 'live.adultPin';
    var adultUnlocked = false;

    function promptNewPin(title) {
        return App.UI.Modal.promptPin(title || 'Adultos', 'Crea un PIN de 4 a 8 dígitos para esta carpeta.')
            .then(function (first) {
                if (first === undefined) { return false; }
                var pin = String(first).trim();
                if (!/^\d{4,8}$/.test(pin)) {
                    App.UI.Toast.error('El PIN debe tener de 4 a 8 dígitos');
                    return false;
                }
                return App.UI.Modal.promptPin(title || 'Adultos', 'Repite el PIN para confirmarlo.')
                    .then(function (again) {
                        if (again === undefined) { return false; }
                        if (String(again).trim() !== pin) {
                            App.UI.Toast.error('Los PIN no coinciden');
                            return false;
                        }
                        App.Storage.set(K_ADULT_PIN, pin);
                        App.UI.Toast.success('PIN de Adultos guardado');
                        return true;
                    });
            });
    }

    App.UI.Modal.adultPin = {
        isOpen: function () { return adultUnlocked; },
        hasPin: function () { return !!String(App.Storage.get(K_ADULT_PIN, '') || ''); },
        lock: function () { adultUnlocked = false; },

        unlock: function () {
            if (adultUnlocked) { return Promise.resolve(true); }
            var saved = String(App.Storage.get(K_ADULT_PIN, '') || '');
            if (!saved) {
                return promptNewPin('Adultos').then(function (ok) {
                    if (ok) { adultUnlocked = true; }
                    return ok;
                });
            }
            return App.UI.Modal.promptPin('Adultos', 'Introduce el PIN para ver esta carpeta.')
                .then(function (pin) {
                    if (pin === undefined) { return false; }
                    if (String(pin).trim() !== saved) {
                        App.UI.Toast.error('PIN incorrecto');
                        return false;
                    }
                    adultUnlocked = true;
                    return true;
                });
        },

        manage: function (onDone) {
            var saved = String(App.Storage.get(K_ADULT_PIN, '') || '');
            var finish = function () { if (onDone) { onDone(); } };
            if (!saved) { return promptNewPin('PIN de Adultos').then(finish); }
            return App.UI.Modal.choose('PIN de Adultos', [
                { label: 'Cambiar PIN', value: 'change', icon: '🔑' },
                { label: 'Quitar PIN', value: 'remove', icon: '🗑' }
            ]).then(function (choice) {
                if (!choice) { return; }
                return App.UI.Modal.promptPin('PIN actual', 'Introduce el PIN actual para continuar.')
                    .then(function (cur) {
                        if (cur === undefined) { return; }
                        if (String(cur).trim() !== saved) {
                            App.UI.Toast.error('PIN incorrecto');
                            return;
                        }
                        if (choice === 'remove') {
                            App.Storage.remove(K_ADULT_PIN);
                            adultUnlocked = false;
                            App.UI.Toast.info('PIN de Adultos eliminado');
                            finish();
                            return;
                        }
                        return promptNewPin('PIN de Adultos').then(finish);
                    });
            });
        }
    };
})(window.App = window.App || {});
