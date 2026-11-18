/* ============================================================
   js/core/actions.js
   Ekranlar arasi ortak eylemler - "qué pasa cuando se elige un contenido"
   mantiginin tek yerde toplanmasi.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;

    App.Actions = {
        /**
         * Bir icerigi ac. Turune gore oynaticiya veya detay ekranina gider.
         * @param {object} item
         * @param {object} [opts] {items, index, returnTo, askResume}
         */
        open: function (item, opts) {
            opts = opts || {};
            if (!item) { return; }

            if (item.type === 'series') {
                App.Router.go('seriesDetail', { series: item });
                return;
            }

            var ctx = { items: opts.items || [item], index: opts.index !== undefined ? opts.index : 0 };

            /* Film / bolum ise kaldigi yerden devam sor */
            if (item.type !== 'live' && opts.askResume !== false) {
                var sec = App.History.resumeOf(item.key);
                if (sec > 0) {
                    App.UI.Modal.choose(item.name, [
                        { label: 'Continuar donde quedaste  (' + U.duration(sec) + ')', value: 'resume', icon: '▶' },
                        { label: 'Reproducir desde el inicio', value: 'play', icon: '⏮' }
                    ]).then(function (choice) {
                        if (!choice) { return; }
                        App.Router.go('player', {
                            item: item, context: ctx,
                            startMs: choice === 'play' ? 0 : sec * 1000,
                            returnTo: opts.returnTo
                        });
                    });
                    return;
                }
            }

            App.Router.go('player', {
                item: item, context: ctx, startMs: 0, returnTo: opts.returnTo
            });
        },

        /** Icerik turunun okunabilir adi */
        typeName: function (type) {
            return ({
                live: 'Canal',
                movie: 'Película',
                series: 'Serie',
                episode: 'Episodio'
            })[type] || 'Contenido';
        },

        typeGlyph: function (type) {
            return ({
                live: 'TV', movie: 'VOD', series: 'SER', episode: 'EP'
            })[type] || '•';
        }
    };
})(window.App = window.App || {});
