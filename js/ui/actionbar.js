/* ============================================================
   js/ui/actionbar.js
   Barra de acciones accesible con FLECHAS + OK.

   POR QUE EXISTE: las acciones tipicas de television (favorito,
   audio, subtitulos, borrar) se colocaban en las teclas de color.
   Los mandos modernos de Samsung no traen teclas de color ni
   numeros: llegar a ellas cuesta ~10 toques pasando por el panel
   de ajustes. Aqui la misma accion es un boton enfocable: un toque
   (▶ o ▼ segun pantalla) abre la barra, ◀ ▶ te mueve, OK ejecuta.
   Las teclas de color siguen funcionando: son un atajo, no la
   unica puerta.

   CONTRATO:
     var bar = App.UI.ActionBar.render(contenedor, [{
         label: 'Favorito'            (string o funcion -> texto vivo)
         key:   App.Keys.KEY.YELLOW   (tecla de color, solo se muestra como chip)
         run:   function () {...}     (OK)
         visible: function () {...}   (opcional, oculta el boton)
         enabled: function () {...}   (opcional, lo atenua)
         backup: function () {...}    (opcional, se llama al volver de la barra)
     }], { help: '▼  Abrir acciones   ◀ ▶  Mover   OK  Elegir' });

     bar.focus(i) / App.UI.ActionBar.focus(i)   -> llevar el foco a la barra
     App.UI.ActionBar.isFocused()               -> la vista debe cederle las flechas
     bar.destroy()                              -> al desmontar la vista

   El texto se recalcula en cada cambio de foco (App.Bus 'nav:focus'),
   asi "Favorito" se convierte en "Quitar de favoritos" sin que cada
   vista tenga que acordarse de pintar otra vez.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;

    /* Nombre y color del chip fisico (el mando del usuario todavia los tiene) */
    var CHIP = {};
    CHIP[KEY.RED] = { text: 'ROJO', cls: 'actionbar__key--red' };
    CHIP[KEY.GREEN] = { text: 'VERDE', cls: 'actionbar__key--green' };
    CHIP[KEY.YELLOW] = { text: 'AMARILLO', cls: 'actionbar__key--yellow' };
    CHIP[KEY.BLUE] = { text: 'AZUL', cls: 'actionbar__key--blue' };

    var current = null;

    function textOf(item) {
        var t = (typeof item.label === 'function') ? item.label() : item.label;
        return t == null ? '' : String(t);
    }

    function visibleOf(item) {
        return item.visible ? !!item.visible() : true;
    }

    function enabledOf(item) {
        return item.enabled ? !!item.enabled() : true;
    }

    /* Un boton atenuado tiene que explicar por que lo esta; el silencio se
       lee como «la app no responde». */
    function explainDisabled(item) {
        var msg = (typeof item.disabledHelp === 'function')
            ? item.disabledHelp() : item.disabledHelp;
        if (msg) { App.UI.Toast.info(msg); }
    }

    function paint(handle, silent) {
        if (!handle || handle.painting || !handle.el || !handle.el.parentNode) { return; }
        handle.painting = true;
        var items = handle.items, buttons = handle.buttons;
        var anyVisible = false, firstVisible = -1, focusedGone = false;
        var f = App.Nav.get();

        for (var i = 0; i < items.length; i++) {
            var item = items[i], btn = buttons[i];
            var shown = visibleOf(item);
            var txt = textOf(item);
            var en = enabledOf(item);

            U.toggleClass(btn, 'hidden', !shown);
            U.toggleClass(btn, 'is-disabled', shown && !en);
            if (shown) {
                anyVisible = true;
                if (firstVisible < 0) { firstVisible = i; }
                if (btn.__barText !== txt) {
                    btn.childNodes[btn.childNodes.length - 1].textContent = txt;
                    btn.__barText = txt;
                }
            }
            if (f === btn && (!shown || !en)) { focusedGone = true; }
        }

        U.toggleClass(handle.el, 'hidden', !anyVisible);
        handle.painting = false;

        /* Quedo sin ninguna accion visible (buscador sin resultados): el foco no
           puede quedarse en un boton invisible; vuelve a la lista de la vista. */
        if (!anyVisible && f && handle.el.contains(f)) {
            if (handle.onEmpty) { handle.onEmpty(); }
            else if (!handle.upSel || !App.Nav.focusSelector(handle.upSel)) { App.Nav.clear(); }
        }

        /* Si el boton enfocado desaparecio (o se desactiva) salta al primero vivo,
           excepto en el pintado inicial para no robarle el foco a la lista. */
        if (focusedGone && !silent) {
            if (firstVisible >= 0) { App.Nav.focus(buttons[firstVisible]); }
            else if (handle.onEmpty) { handle.onEmpty(); }
        }
    }

    function buildButton(handle, item, index) {
        var btn = U.el('button', 'actionbar__btn');
        btn.setAttribute('type', 'button');
        /* No puede heredar el foco con el que se abre una pantalla: solo se
           entra en la barra cuando el usuario lo pide (▶ / ▼). */
        btn.setAttribute('data-no-auto-focus', 'true');

        var chip = item.key != null ? CHIP[item.key] : null;
        if (chip) {
            var d = U.el('span', 'actionbar__key ' + chip.cls, chip.text);
            btn.appendChild(d);
        } else if (item.keyText) {
            btn.appendChild(U.el('span', 'actionbar__key', item.keyText));
        }
        var label = U.el('span', 'actionbar__label', '');
        btn.appendChild(label);

        if (handle.upSel) { btn.setAttribute('data-nav-up', handle.upSel); }

        App.Nav.bind(btn, function () {
            if (!enabledOf(item)) { explainDisabled(item); return; }
            if (typeof item.run === 'function') { item.run(); }
            /* Ejecutar cambia el estado vivo (favorito, temporada...): el texto
               del boton tiene que decir la verdad sin esperar otro movimiento. */
            paint(handle, true);
        }, {
            onFocus: function () { if (item.onFocus) { item.onFocus(); } },
            onBlur: function () { if (item.onBlur) { item.onBlur(); } }
        });
        /* Clic real (modo navegador de PC / puntero de la TV) */
        btn.addEventListener('click', function (ev) {
            ev.preventDefault();
            App.Nav.focus(btn);
            if (!enabledOf(item)) { explainDisabled(item); return; }
            if (typeof item.run === 'function') { item.run(); }
            paint(handle, true);
        }, false);

        handle.buttons[index] = btn;
        return btn;
    }

    function render(container, items, opts) {
        opts = opts || {};
        destroy();                      /* una sola barra a la vez */

        var handle = {
            items: items || [],
            buttons: [],
            onEmpty: opts.onEmpty || null,
            /* En el OSD del reproductor la barra vive dentro de otro panel:
               ahi no se desplaza el cuerpo de la aplicacion. */
            inBody: opts.inBody !== false,
            /* ▲ desde la barra devuelve el foco a la lista principal.
               opts.up = null desactiva el atajo (OSD del reproductor: ahi la
               vista misma decide con ▲ que se cierra la barra). */
            upSel: ('up' in opts) ? opts.up : '[data-focus-default]'
        };

        var bar = U.el('div', 'actionbar');
        if (opts.className) { bar.classList.add(opts.className); }

        var row = U.el('div', 'actionbar__row');
        for (var i = 0; i < handle.items.length; i++) {
            row.appendChild(buildButton(handle, handle.items[i], i));
        }
        bar.appendChild(row);

        if (opts.help) {
            bar.appendChild(U.el('div', 'actionbar__help', opts.help));
        }

        container.appendChild(bar);
        handle.el = bar;
        if (handle.inBody) { document.body.classList.add('has-actionbar'); }

        /* Texto vivo: se recalcula con cada cambio de foco (al pasar de un canal
           a otro, el boton "Favorito" tiene que decir la verdad). */
        App.Bus.on('nav:focus', repaintBound);
        /* ... y cada vez que cambia el contenido de una lista: los datos
           llegan despues de pintar la pantalla, asi que «Filtrar» o «Saltar a
           la letra» nacen atenuados y tienen que despertarse solos. */
        App.Bus.on('list:change', repaintBound);
        handle.detach = function () {
            App.Bus.off('nav:focus', repaintBound);
            App.Bus.off('list:change', repaintBound);
        };

        current = handle;
        paint(handle, true);
        return handle;
    }

    function repaintBound() {
        if (current) { paint(current, true); }
    }

    function focusEl(handle, index) {
        /* Repintar ANTES de elegir: la vista pudo cargar datos despues del
           ultimo cambio de foco y el boton sigue pintado como si no hubiera. */
        paint(handle, true);
        var n = handle.buttons.length;
        var dim = null;
        for (var step = 0; step < n; step++) {
            var i = ((index || 0) + step) % n;
            var b = handle.buttons[i];
            if (!b || !visibleOf(handle.items[i])) { continue; }
            if (enabledOf(handle.items[i])) { return App.Nav.focus(b); }
            dim = dim || b;      /* todo atenuado: enfoca igual, para que se vea */
        }
        return dim ? App.Nav.focus(dim) : false;
    }

    function destroy() {
        if (!current) { return; }
        if (current.detach) { current.detach(); }
        var f = App.Nav.get();
        if (f && current.el && current.el.contains(f)) { App.Nav.clear(); }
        if (current.el && current.el.parentNode) { current.el.parentNode.removeChild(current.el); }
        if (current.inBody) { document.body.classList.remove('has-actionbar'); }
        current = null;
    }

    App.UI = App.UI || {};
    App.UI.ActionBar = {
        /** Pintar la barra dentro de una vista; devuelve el asa de esa barra */
        render: render,
        current: function () { return current; },

        /** El foco esta en la barra: la vista debe ceder flechas y OK a Nav */
        isFocused: function () {
            return !!(current && current.el && App.Nav.get() && current.el.contains(App.Nav.get()));
        },

        focus: function (index) {
            if (!current || !current.el || current.el.classList.contains('hidden')) { return false; }
            return focusEl(current, index || 0);
        },

        /** Devolver el foco a donde estaba la vista (salir de la barra) */
        blur: function () {
            if (!current) { return false; }
            var f = App.Nav.get();
            if (f && current.el.contains(f)) { App.Nav.clear(); }
            if (current.onBack) { current.onBack(); }
            return true;
        },

        onBack: function (fn) { if (current) { current.onBack = fn; } },
        refresh: function () { if (current) { paint(current, true); } },
        destroy: destroy
    };
})(window.App = window.App || {});
