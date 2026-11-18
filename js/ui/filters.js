/* ============================================================
   js/ui/filters.js
   PANEL DE FILTROS

   Lo que resuelve: la fila «Por plataforma» mezcla Netflix, HBO y Disney
   en la misma rejilla y la unica salida era el cuadro de texto. Con un
   mando de TV escribir no es real, asi que aqui se elige con flechas:
   ◀ ▶ mover, OK aplicar (la lista se estrecha al instante y se ve el
   conteo real), ATRÁS cerrar, AZUL limpiar.

   Un solo panel para en vivo, películas y series: la vista pasa los
   grupos que calcula el indice local, la seleccion actual y una funcion
   de recuento. El panel no guarda nada; persistir la seleccion y estrechar
   la rejilla le toca a la vista que lo abrio.

   Teclas: el panel se queda con ATRÁS y AZUL, deja pasar flechas y OK al
   navegador normal (que es el que mueve el foco y ejecuta el chip) y se
   traga cualquier otra tecla para que la vista de atras no haga cosas
   raras mientras se esta eligiendo.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;

    App.UI = App.UI || {};

    var root = null;
    var cfg = null;
    var rows = [];          /* [{id, chips:[el]}], en el orden visual */
    var countEl = null;
    var isOpen = false;

    /* Lo que hay que decir cuando no hay de donde elegir. Lo usa el panel y
       lo repite la barra de acciones si alguien pulsa OK sobre el boton
       atenuado: un boton mudo hace la pantalla parecer rota. */
    var NO_WHERE = 'Aquí no hay de donde filtrar: entra en un tema, ' +
                   'en un país o en «Todas»';

    /* El id del chip «Todas» no puede quedar en «fc-plataforma-». */
    function chipId(groupId, valueId) {
        return 'fc-' + groupId + '-' + (valueId || 'todas');
    }

    function makeChip(group, value) {
        var chip = U.el('button', 'fchip',
                        value.count ? (value.label + ' (' + value.count + ')') : value.label);
        chip.setAttribute('type', 'button');
        chip.setAttribute('id', chipId(group.id, value.id));
        chip.setAttribute('data-no-auto-focus', 'true');
        chip.setAttribute('data-group', group.id);
        chip.setAttribute('data-value', value.id);
        App.Nav.bind(chip, function () { pick(group.id, value.id); });
        return chip;
    }

    function selected(groupId) {
        return (cfg && cfg.sel && cfg.sel[groupId]) || '';
    }

    /** Pinta los chips activos y el conteo honesto de lo que queda. */
    function paint() {
        if (!cfg || !root) { return; }
        var i, chip, on, list = root.querySelectorAll('.fchip');
        for (i = 0; i < list.length; i++) {
            chip = list[i];
            on = selected(chip.getAttribute('data-group')) === chip.getAttribute('data-value');
            chip.classList[on ? 'add' : 'remove']('is-on');
        }
        if (countEl) {
            var n = cfg.countFn ? cfg.countFn(cfg.sel || {}) : 0;
            countEl.textContent = n + ' de ' + cfg.total + ' ' + cfg.unit;
        }
    }

    /** Un valor por grupo; volver a elegir el activo lo apaga. */
    function pick(groupId, valueId) {
        cfg.sel = cfg.sel || {};
        cfg.sel[groupId] = (selected(groupId) === valueId) ? '' : valueId;
        paint();
        if (cfg.onApply) { cfg.onApply(cfg.sel); }
    }

    function clearAll() {
        var i;
        if (!cfg || !cfg.groups) { return; }
        cfg.sel = cfg.sel || {};
        for (i = 0; i < cfg.groups.length; i++) { cfg.sel[cfg.groups[i].id] = ''; }
        paint();
        if (cfg.onApply) { cfg.onApply(cfg.sel); }
        App.UI.Toast.info('Filtros quitados');
    }

    /* El chip de arriba o de abajo: si esa fila tiene menos chips, se usa
       el ultimo, para no salirse del panel. */
    function chipAt(chips, j) { return chips[Math.min(j, chips.length - 1)]; }

    /**
     * Encadenado explicito: el panel tapa la rejilla y el foco no puede
     * escaparse por geometria a los carteles de atras. Los valores son
     * SELECTORES ('#id'), que es lo que entiende Nav.
     */
    function chain() {
        var i, j, chips, up, down;
        for (i = 0; i < rows.length; i++) {
            chips = rows[i].chips;
            up = i > 0 ? rows[i - 1].chips : null;
            down = i < rows.length - 1 ? rows[i + 1].chips : null;
            for (j = 0; j < chips.length; j++) {
                chips[j].setAttribute('data-nav-left',
                                      j > 0 ? '#' + chips[j - 1].id : 'none');
                chips[j].setAttribute('data-nav-right',
                                      j < chips.length - 1 ? '#' + chips[j + 1].id : 'none');
                chips[j].setAttribute('data-nav-up', up ? '#' + chipAt(up, j).id : 'none');
                chips[j].setAttribute('data-nav-down',
                                      down ? '#' + chipAt(down, j).id : 'none');
            }
        }
    }

    function build() {
        U.empty(root);
        rows = [];

        var head = U.el('div', 'fsheet__head');
        head.appendChild(U.el('span', 'fsheet__title', 'FILTRAR'));
        countEl = U.el('span', 'fsheet__count', '');
        head.appendChild(countEl);
        root.appendChild(head);

        var i, j, group, row, wrap;
        for (i = 0; i < cfg.groups.length; i++) {
            group = cfg.groups[i];
            row = { id: group.id, chips: [] };
            wrap = U.el('div', 'fsheet__row');
            wrap.appendChild(U.el('span', 'fsheet__name',
                                  (group.glyph ? group.glyph + ' ' : '') + group.name));
            row.chips.push(makeChip(group, { id: '', label: 'Todas', count: 0 }));
            for (j = 0; j < group.values.length; j++) {
                row.chips.push(makeChip(group, group.values[j]));
            }
            for (j = 0; j < row.chips.length; j++) { wrap.appendChild(row.chips[j]); }
            root.appendChild(wrap);
            rows.push(row);
        }

        root.appendChild(U.el('div', 'fsheet__hint',
                              '◀ ▶  mover     OK  aplicar     ATRÁS  cerrar     AZUL  limpiar'));
        chain();
    }

    /**
     * Facetas de un elemento. Una seccion normal las lee por numero de
     * carpeta; la busqueda mezcla canales, peliculas y series, ahi el mismo
     * numero significa cosas distintas y se responde por elemento.
     */
    function facetsOfItem(section, item) {
        return section.facetOfItem
            ? section.facetOfItem(item)
            : section.facetOf(item.categoryId);
    }

    /**
     * Elecciones que no existen en la lista que se esta viendo se quitan
     * solas: entrar en «ANIMES» con «Netflix» puesto no tiene que dejar la
     * pantalla vacia, ni siquiera con el panel cerrado.
     */
    function reconcile(section, list, sel) {
        var ids = App.Catalog.facetGroupIds, i, j, gid, found;
        if (!sel || !list || !list.length) { return; }
        for (i = 0; i < ids.length; i++) {
            gid = ids[i];
            if (!sel[gid]) { continue; }
            found = false;
            for (j = 0; j < list.length && !found; j++) {
                var f = facetsOfItem(section, list[j]);
                if (f && f[gid] === sel[gid]) { found = true; }
            }
            if (!found) { sel[gid] = ''; }
        }
    }

    /** Cuantos pasan las facetas y el texto escrito en el buscador. */
    function countFor(view, sel) {
        var list = view.section.filter(view.items(), sel);
        var q = U.normalize(view.text ? view.text() : '');
        var n = 0, i;
        if (!q) { return list.length; }
        for (i = 0; i < list.length; i++) {
            if (U.normalize(list[i].name).indexOf(q) !== -1) { n++; }
        }
        return n;
    }

    var F = {
        isOpen: function () { return isOpen; },

        /* Elementos de la vista que pasan las facetas elegidas. Sin indice o
           sin seleccion, la misma lista (misma referencia): la vista lo lee
           como «no se esta filtrando nada». */
        narrow: function (section, list, sel) {
            reconcile(section, list, sel);
            return section.filter(list, sel);
        },

        /* «  ·  Netflix · 4K / UHD» para el titulo de la pantalla. */
        note: function (sel) {
            var s = App.Catalog.facetLabels(sel).join(' · ');
            return s ? ('  ·  ' + s) : '';
        },

        /**
         * Panel ya conectado a una vista.
         * @param {Element} hostEl columna con medida donde vive la rejilla
         * @param {{section:Object, items:function, text:function, sel:Object,
         *          unit:string, storageKey:string, onFilter:function,
         *          onDone:function}} view
         */
        openFor: function (hostEl, view) {
            var groups = view.section.facets(view.items());
            if (!groups || !groups.length) {
                App.UI.Toast.info(NO_WHERE);
                return false;
            }
            return F.open(hostEl, {
                groups: groups,
                sel: view.sel,
                total: view.items().length,
                unit: view.unit,
                countFn: function (sel) { return countFor(view, sel); },
                onApply: view.onFilter,
                onClose: function () {
                    App.Storage.trySet(view.storageKey, view.sel);
                    view.onFilter();
                    if (view.onDone) { view.onDone(); }
                }
            });
        },

        /**
         * @param {Element} hostEl columna con medida donde vive la rejilla
         * @param {{groups:Array, sel:Object, total:number, unit:string,
         *          countFn:function, onApply:function, onClose:function}} options
         */
        open: function (hostEl, options) {
            if (!hostEl || !options || !options.groups || !options.groups.length) { return false; }
            cfg = options;
            if (!root) { root = U.el('div', 'fsheet hidden'); }
            if (root.parentNode !== hostEl) { hostEl.appendChild(root); }

            build();
            isOpen = true;
            root.classList.remove('hidden');
            paint();

            /* El foco cae en lo ya elegido, no siempre en «Todas». */
            var i, gid, chip;
            for (i = 0; i < cfg.groups.length; i++) {
                gid = cfg.groups[i].id;
                if (selected(gid)) {
                    chip = document.getElementById(chipId(gid, selected(gid)));
                    if (chip) { App.Nav.focus(chip); return true; }
                }
            }
            App.Nav.focus(rows[0].chips[0]);
            return true;
        },

        close: function () {
            if (!isOpen) { return false; }
            isOpen = false;
            if (root) { root.classList.add('hidden'); }
            if (cfg && cfg.onClose) { cfg.onClose(cfg.sel || {}); }
            return true;
        },

        /* Al cambiar de pantalla el panel se va sin avisar a la vista vieja,
           que ya no tiene rejilla ni lista a la que devolver el foco. */
        abort: function () {
            isOpen = false;
            cfg = null;
            if (root) { root.classList.add('hidden'); }
        },

        /**
         * Teclas que le pertenecen al panel.
         * true = la vista no debe hacer nada con esa tecla.
         */
        onKey: function (code) {
            if (!isOpen) { return false; }
            if (code === KEY.BACK) { F.close(); return true; }
            if (code === KEY.BLUE) { clearAll(); return true; }
            if (code === KEY.UP || code === KEY.DOWN || code === KEY.LEFT ||
                code === KEY.RIGHT || code === KEY.ENTER) {
                return false;       /* las mueve el navegador normal */
            }
            return true;            /* color, numero, canal: nada de traspasar */
        },

        /* «Netflix · 4K / UHD» para quien lo quiera sin el adorno. */
        summary: function (sel) { return App.Catalog.facetLabels(sel).join(' · '); },

        /* El aviso, para que la barra lo repita con el boton atenuado. */
        noWhere: NO_WHERE
    };

    App.UI.Filters = F;
})(window.App = window.App || {});
