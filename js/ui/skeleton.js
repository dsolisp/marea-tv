/* ============================================================
   js/ui/skeleton.js — placeholders shimmer para catálogo TV
   Sustituye el spinner centrado como narrativa principal de carga.
   Layout cercano al de posters/rails reales (no miente la geometría).
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    App.UI = App.UI || {};

    function makeBone(cls) {
        return U.el('div', 'sk sk--' + (cls || 'block'));
    }

    App.UI.Skeleton = {
        /**
         * @param {HTMLElement} host
         * @param {object} [opts] {kind:'posters'|'rail'|'rows', count:number}
         */
        mount: function (host, opts) {
            if (!host) { return null; }
            opts = opts || {};
            var kind = opts.kind || 'posters';
            var count = opts.count || (kind === 'rail' ? 6 : 8);
            U.empty(host);

            var root = U.el('div', 'skeleton skeleton--' + kind);
            var i;
            if (kind === 'rail') {
                for (i = 0; i < count; i++) {
                    var tile = U.el('div', 'skeleton__tile');
                    tile.appendChild(makeBone('poster'));
                    tile.appendChild(makeBone('line'));
                    root.appendChild(tile);
                }
            } else if (kind === 'rows') {
                for (i = 0; i < count; i++) {
                    var row = U.el('div', 'skeleton__row');
                    row.appendChild(makeBone('avatar'));
                    var col = U.el('div', 'skeleton__col');
                    col.appendChild(makeBone('line'));
                    col.appendChild(makeBone('line-sm'));
                    row.appendChild(col);
                    root.appendChild(row);
                }
            } else {
                for (i = 0; i < count; i++) {
                    var cell = U.el('div', 'skeleton__cell');
                    cell.appendChild(makeBone('poster'));
                    cell.appendChild(makeBone('line'));
                    root.appendChild(cell);
                }
            }
            host.appendChild(root);
            return root;
        },

        clear: function (host) {
            if (!host) { return; }
            var sk = host.querySelector('.skeleton');
            if (sk && sk.parentNode) { sk.parentNode.removeChild(sk); }
        }
    };
})(window.App = window.App || {});
