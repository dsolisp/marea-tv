/* ============================================================
   js/ui/letterRail.js
   CARRIL A-Z: columna de letras a la derecha de una lista larga.

   PROBLEMA: en una carpeta con cientos de canales (Deportes → Premier)
   llegar a la «P» con ▼ son cientos de pulsaciones. La tira anterior
   estaba escondida tras «Saltar a la letra» en la barra de acciones: el
   mando tenia que bajar a la barra, buscar el boton y luego moverse.

   QUE HACE: una columna fija a la derecha de la lista, siempre a la vista
   cuando hay MIN_ITEMS o mas elementos.
     ▶ desde la lista entra al carril (en el ultimo elemento de la fila)
     ▲ ▼ cambian de letra
     OK salta a la primera de esa letra y devuelve el foco a la lista
     ◀ vuelve a la lista
   Se reconstruye sola cada vez que la lista cambia (evento App.Bus
   'list:change' que emite VirtualList.setItems).

   USO:
     var rail = App.UI.LetterRail.create({
        column: colEl,            // contenedor con position:relative
        body: listHostEl,         // el host de la lista (col__body)
        list: function () { return chList; }   // api de VirtualList
     });
     rail.paintHere(item);        // opcional: resalta la letra del foco
     rail.focusFor(item);         // ▶ desde la lista
     rail.hasFocus();             // el foco esta en el carril
     rail.back();                 // vuelve a la lista
     rail.destroy();              // al desmontar la vista
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    App.UI = App.UI || {};

    var MIN_ITEMS = 30;
    var seq = 0;

    App.UI.LetterRail = {
        MIN_ITEMS: MIN_ITEMS,

        create: function (opts) {
            var id = ++seq;
            var prefix = 'lr' + id + '-';
            var rail = U.el('div', 'azrail hidden');
            var body = opts.body;
            var chips = [];

            if (!body.id) { body.id = 'lr-body-' + id; }
            opts.column.appendChild(rail);

            function list() { return opts.list ? opts.list() : null; }

            function items() {
                var l = list();
                return (l && l.getItems()) || [];
            }

            function enabled() { return items().length >= MIN_ITEMS; }

            function visible() {
                return chips.length > 0 && !rail.classList.contains('hidden');
            }

            /* Salta a la primera fila de esa letra; el foco vuelve a la lista. */
            function jump(mark) {
                var l = list();
                if (l) { l.setIndex(mark.index, { jump: true }); }
                App.Nav.focus(body);
            }

            function chipFor(mark, i) {
                var chip = U.el('button', 'azrail__chip',
                                mark.letter === '#' ? '#' : mark.letter.toUpperCase());
                chip.setAttribute('type', 'button');
                chip.setAttribute('id', prefix + i);
                chip.setAttribute('data-no-auto-focus', 'true');
                chip.__letter = mark.letter;
                App.Nav.bind(chip, function () { jump(mark); });
                return chip;
            }

            /* Reconstruye las letras presentes en la lista que se ve. */
            function render() {
                var i, marks;
                U.empty(rail);
                chips = [];
                if (!enabled()) {
                    rail.classList.add('hidden');
                    body.classList.remove('col__body--az');
                    return;
                }
                marks = App.Catalog.letters(items());
                for (i = 0; i < marks.length; i++) {
                    chips.push(chipFor(marks[i], i));
                    rail.appendChild(chips[i]);
                }
                /* Cadena explicita: el carril es una columna, y la geometria
                   de Nav no debe saltar a otro boton de la pantalla. */
                for (i = 0; i < chips.length; i++) {
                    chips[i].setAttribute('data-nav-up',
                        i > 0 ? '#' + chips[i - 1].id : 'none');
                    chips[i].setAttribute('data-nav-down',
                        i < chips.length - 1 ? '#' + chips[i + 1].id : 'none');
                    chips[i].setAttribute('data-nav-left', '#' + body.id);
                    chips[i].setAttribute('data-nav-right', 'none');
                }
                rail.classList.remove('hidden');
                body.classList.add('col__body--az');
                paintHere(list() && list().getItem());
            }

            /* Resalta la letra del elemento enfocado en la lista. */
            function paintHere(item) {
                var l = (item && enabled()) ? App.Catalog.letterOfItem(item) : '';
                for (var i = 0; i < chips.length; i++) {
                    U.toggleClass(chips[i], 'is-here', !!l && chips[i].__letter === l);
                }
            }

            /* ▶ desde la lista: cae en la letra del elemento enfocado. */
            function focusFor(item) {
                var want, i;
                if (!visible()) { return false; }
                want = item ? App.Catalog.letterOfItem(item) : '';
                for (i = 0; i < chips.length; i++) {
                    if (chips[i].__letter === want) { App.Nav.focus(chips[i]); return true; }
                }
                App.Nav.focus(chips[0]);
                return true;
            }

            function hasFocus() {
                var el = App.Nav.get();
                return !!el && chips.indexOf(el) !== -1;
            }

            function back() { App.Nav.focus(body); }

            /* Cualquier cambio de la lista propia reconstruye el carril. */
            function onListChange(api) {
                if (api && api === list()) { render(); }
            }

            App.Bus.on('list:change', onListChange);

            return {
                element: rail,
                render: render,
                paintHere: paintHere,
                focusFor: focusFor,
                visible: visible,
                hasFocus: hasFocus,
                back: back,
                destroy: function () {
                    App.Bus.off('list:change', onListChange);
                    U.empty(rail);
                    chips = [];
                    rail.classList.add('hidden');
                    body.classList.remove('col__body--az');
                }
            };
        }
    };
})(window.App = window.App || {});
