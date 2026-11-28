/* ============================================================
   views/home.js
   Inicio premium: marca Marea, rail “Continuar viendo”, destinos
   con mando (8 tarjetas data-card — contrato e2e).
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;

    App.Views = App.Views || {};

    App.Views.home = function () {
        var root, clockEl, acctEl, cardsEl, railEl, railHost;
        var clockTimer = null;
        var cards = [];
        var railTiles = [];

        var DEFS = [
            { id: 'live', title: 'TV en vivo', desc: 'Canales y guía', mark: 'live', view: 'live' },
            { id: 'movies', title: 'Películas', desc: 'Catálogo VOD', mark: 'film', view: 'movies' },
            { id: 'series', title: 'Series', desc: 'Temporadas', mark: 'series', view: 'series' },
            { id: 'favorites', title: 'Favoritos', desc: 'Lo que guardaste', mark: 'fav', view: 'favorites' },
            { id: 'recent', title: 'Vistos hace poco', desc: 'Historial', mark: 'clock', view: 'recent' },
            { id: 'search', title: 'Buscar', desc: 'Canal, película o serie', mark: 'search', view: 'search' },
            { id: 'playlists', title: 'Listas', desc: 'Cambia de cuenta', mark: 'list', view: 'playlists' },
            { id: 'settings', title: 'Ajustes', desc: 'Cuenta y reproductor', mark: 'gear', view: 'settings' }
        ];

        function tickClock() {
            if (!clockEl) { return; }
            var d = new Date();
            clockEl.textContent = U.hhmm(d);
        }

        function accountText() {
            var p = App.Profile.get();
            if (!p) { return ''; }

            var ui = App.Profile.getUserInfo();
            if (!ui) { return p.username || 'Xtream'; }

            var parts = [ui.username];
            if (ui.expiresAt) {
                parts.push('Vence: ' + U.ddmmyyyy(ui.expiresAt));
                if (ui.daysLeft !== null && ui.daysLeft <= 7) {
                    parts.push(ui.daysLeft > 0 ? ('quedan ' + ui.daysLeft + ' días') : 'VENCIDA');
                }
            } else {
                parts.push('Sin límite');
            }
            if (ui.maxConnections) {
                parts.push('Conexión: ' + ui.activeConnections + '/' + ui.maxConnections);
            }
            if (ui.isTrial) { parts.push('Cuenta de prueba'); }
            return parts.join('  •  ');
        }

        function badgeFor(def) {
            if (def.id === 'favorites') {
                var n = App.Favorites.count();
                return n ? (n + (n === 1 ? ' elemento' : ' elementos')) : '';
            }
            if (def.id === 'recent') {
                var m = App.History.count();
                return m ? (m + (m === 1 ? ' registro' : ' registros')) : '';
            }
            if (def.id === 'playlists') {
                var c = App.Profiles.count();
                return c > 1 ? (c + ' listas') : '';
            }
            if (def.id === 'series' && !App.Content.supports('series')) { return 'No encontrado'; }
            if (def.id === 'movies' && !App.Content.supports('movies')) { return 'No encontrado'; }
            return '';
        }

        function markNode(kind) {
            var m = U.el('div', 'hcard__mark hcard__mark--' + kind);
            m.setAttribute('aria-hidden', 'true');
            return m;
        }

        function buildCards() {
            cardsEl = U.el('div', 'home__cards marea-enter marea-enter-d2');
            cards = [];

            for (var i = 0; i < DEFS.length; i++) {
                (function (def, idx) {
                    var c = U.el('div', 'hcard');
                    c.setAttribute('data-card', def.id);

                    c.appendChild(markNode(def.mark));

                    var badge = badgeFor(def);
                    if (badge) {
                        var b = U.el('span', 'badge hcard__count', badge);
                        c.appendChild(b);
                    }

                    c.appendChild(U.el('div', 'hcard__title', def.title));
                    c.appendChild(U.el('div', 'hcard__desc', def.desc));

                    App.Nav.bind(c, function () { open(def); }, { isDefault: idx === 0 });
                    cardsEl.appendChild(c);
                    cards.push(c);
                })(DEFS[i], i);
            }
            return cardsEl;
        }

        function continueItems() {
            var all = App.History.list();
            var out = [];
            var i;
            for (i = 0; i < all.length && out.length < 12; i++) {
                var it = all[i];
                if (!it) { continue; }
                if (it.type === 'live' && App.Catalog.isAdultItem(it)) { continue; }
                if (it.type === 'movie' || it.type === 'episode' || it.type === 'live') {
                    out.push(it);
                }
            }
            return out;
        }

        function openRailItem(item, index, items) {
            App.Actions.open(item, { items: items, index: index, returnTo: 'home' });
        }

        function buildRail() {
            railEl = U.el('div', 'home__rail marea-enter marea-enter-d1');
            railEl.appendChild(U.el('div', 'home__rail-title', 'Continuar viendo'));
            railHost = U.el('div', 'home__rail-track');
            railEl.appendChild(railHost);
            railTiles = [];
            paintRail();
            return railEl;
        }

        function paintRail() {
            if (!railHost) { return; }
            U.empty(railHost);
            railTiles = [];
            var items = continueItems();
            if (!items.length) {
                railEl.classList.add('is-empty');
                var empty = U.el('div', 'home__rail-empty',
                    'Cuando reproduzcas algo, aparecerá aquí para continuar.');
                railHost.appendChild(empty);
                return;
            }
            railEl.classList.remove('is-empty');
            var i;
            for (i = 0; i < items.length; i++) {
                (function (item, idx) {
                    var tile = U.el('div', 'rail__tile');
                    tile.setAttribute('data-rail', item.key || String(idx));

                    var art = U.el('div', 'rail__art');
                    App.UI.ImageLoader.into(art, item.logo, U.initials(item.name));
                    tile.appendChild(art);

                    if (item.type !== 'live' && item.duration > 0 && item.position > 0) {
                        var bar = U.el('div', 'rail__pbar');
                        var fill = U.el('div', 'rail__pbar-fill');
                        fill.style.transform = 'scaleX(' +
                            Math.max(0, Math.min(1, item.position / item.duration)) + ')';
                        bar.appendChild(fill);
                        tile.appendChild(bar);
                    }

                    tile.appendChild(U.el('div', 'rail__name clamp-2', item.name));
                    tile.appendChild(U.el('div', 'rail__meta', App.Actions.typeName(item.type)));

                    App.Nav.bind(tile, function () {
                        openRailItem(item, idx, items);
                    });
                    railHost.appendChild(tile);
                    railTiles.push(tile);
                })(items[i], i);
            }
        }

        function open(def) {
            if (def.id === 'series' && !App.Content.supports('series')) {
                App.UI.Modal.alert('No se encontraron series',
                    'Tu cuenta no tiene series cargadas.\n\n' +
                    'Si el proveedor las agregó después, usa\n' +
                    'Ajustes > Actualizar contenido.');
                return;
            }
            if (def.id === 'movies' && !App.Content.supports('movies')) {
                App.UI.Modal.alert('No se encontraron películas',
                    'No se detectaron películas (VOD) en la lista cargada.');
                return;
            }
            App.Router.go(def.view);
        }

        function refreshBadges() {
            for (var i = 0; i < cards.length; i++) {
                var id = cards[i].getAttribute('data-card');
                var def = null;
                for (var j = 0; j < DEFS.length; j++) { if (DEFS[j].id === id) { def = DEFS[j]; } }
                if (!def) { continue; }
                var old = cards[i].querySelector('.hcard__count');
                var txt = badgeFor(def);
                if (old) { cards[i].removeChild(old); }
                if (txt) {
                    var b = U.el('span', 'badge hcard__count', txt);
                    cards[i].insertBefore(b, cards[i].firstChild.nextSibling);
                }
            }
            paintRail();
        }

        var onFavChange = function () { refreshBadges(); };
        var onHistChange = function () { refreshBadges(); };

        var onUserInfo = function () {
            if (acctEl) { acctEl.textContent = accountText(); }
        };

        function refreshCatalog() {
            App.UI.Loading.show('Actualizando lista...', { delay: 0 });
            App.Content.refresh(function (t) { App.UI.Loading.setProgress(t); })
                .then(function () {
                    App.UI.Loading.hide(true);
                    App.UI.Toast.success('Contenido actualizado');
                    refreshBadges();
                }, function (err) {
                    App.UI.Loading.hide(true);
                    App.UI.Toast.fromError(err, 'No se pudo actualizar:');
                });
        }

        return {
            id: 'home',
            title: 'Inicio',

            mount: function (container) {
                root = container;

                var bar = U.el('div', 'topbar');
                var brand = U.el('div', 'topbar__brand');
                var logo = U.el('img', 'topbar__logo');
                logo.setAttribute('src', 'assets/icon.png');
                logo.setAttribute('alt', '');
                logo.onerror = function () {
                    if (logo.parentNode) { logo.parentNode.removeChild(logo); }
                };
                brand.appendChild(logo);
                brand.appendChild(U.el('div', 'topbar__title', 'Marea'));
                brand.appendChild(U.el('div', 'topbar__tag', 'TV'));
                bar.appendChild(brand);
                bar.appendChild(U.el('div', 'topbar__spacer'));

                var meta = U.el('div', 'topbar__meta');
                acctEl = U.el('span', '', accountText());
                clockEl = U.el('span', 'topbar__clock', '--:--');
                meta.appendChild(acctEl);
                meta.appendChild(clockEl);
                bar.appendChild(meta);
                root.appendChild(bar);

                var body = U.el('div', 'body body--home');

                var hero = U.el('div', 'home__hero marea-enter');
                var name = '';
                var p = App.Profile.get();
                if (p && p.type === 'xtream' && p.username) { name = ', ' + p.username; }
                hero.appendChild(U.el('div', 'home__hello', 'Hola' + name));
                hero.appendChild(U.el('div', 'home__acct',
                    'Elige con las flechas. OK abre.'));
                body.appendChild(hero);

                body.appendChild(buildRail());
                body.appendChild(buildCards());
                root.appendChild(body);

                App.UI.ActionBar.render(root, [
                    { key: KEY.RED, label: 'Actualizar el catálogo', run: refreshCatalog }
                ], { help: '▼  abrir     ◀ ▶  mover     OK  elegir     ▲  volver', up: null });

                tickClock();
                clockTimer = setInterval(tickClock, 20000);

                App.Bus.on('favorites:change', onFavChange);
                App.Bus.on('history:change', onHistChange);
                App.Bus.on('profile:userinfo', onUserInfo);

                /* Foco: rail si hay tiles; si no, primera tarjeta. */
                if (railTiles.length) {
                    App.Nav.focus(railTiles[0]);
                } else {
                    App.Nav.focus(cards[0]);
                }
            },

            onResume: function () {
                refreshBadges();
                if (acctEl) { acctEl.textContent = accountText(); }
                tickClock();
            },

            onKey: function (code) {
                if (code === KEY.RED) { refreshCatalog(); return true; }
                if (code === KEY.YELLOW || code === KEY.SEARCH) {
                    App.Router.go('search');
                    return true;
                }
                return false;
            },

            onBack: function () { return false; },

            unmount: function () {
                if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
                App.Bus.off('favorites:change', onFavChange);
                App.Bus.off('history:change', onHistChange);
                App.Bus.off('profile:userinfo', onUserInfo);
                cards = [];
                railTiles = [];
            }
        };
    };
})(window.App = window.App || {});
