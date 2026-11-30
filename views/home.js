/* ============================================================
   views/home.js
   HOME EDITORIAL 2026 (estilo Apple TV+ / Netflix / Max)
     - Hero Billboard dinamico (reacciona al foco: arte, progreso, conteos)
     - Rail "Continuar viendo" con barra de progreso y tiempo restante
     - Destinos rapidos (8 tarjetas data-card — contrato e2e)
     - Rail "Tus favoritos" (cuando hay favoritos guardados)
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;

    App.Views = App.Views || {};

    App.Views.home = function () {
        var root, clockEl, acctEl, bodyEl, cardsEl;
        var heroEl, heroArtEl, heroEyebrowEl, heroTitleEl, heroMetaEl, heroCtaEl;
        var continueRailEl, continueTrackEl, favRailEl, favTrackEl;
        var clockTimer = null;
        var cards = [];
        var continueTiles = [];
        var favTiles = [];
        var heroItem = null;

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

        function greeting() {
            var h = new Date().getHours();
            var prefix = h < 12 ? 'Buenos días' : (h < 19 ? 'Buenas tardes' : 'Buenas noches');
            var p = App.Profile.get();
            if (p && p.type === 'xtream' && p.username) { return prefix + ', ' + p.username; }
            return prefix;
        }

        function tickClock() {
            if (!clockEl) { return; }
            clockEl.textContent = U.hhmm(new Date());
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

        function sectionCountHint(def) {
            if (def.id === 'live' && App.Catalog && App.Catalog.isReady()) {
                var nLive = App.Catalog.countOf('');
                if (nLive) { return nLive + ' canales disponibles'; }
            }
            if (def.id === 'movies' && App.Catalog && App.Catalog.vod && App.Catalog.vod.isReady()) {
                var nVod = App.Catalog.vod.countOf('');
                if (nVod) { return nVod + ' películas en tu biblioteca'; }
            }
            if (def.id === 'series' && App.Catalog && App.Catalog.series && App.Catalog.series.isReady()) {
                var nSer = App.Catalog.series.countOf('');
                if (nSer) { return nSer + ' series disponibles'; }
            }
            return def.desc;
        }

        function remainingText(item) {
            if (!item || item.type === 'live') { return 'EN VIVO'; }
            if (item.duration > 0 && item.position > 0) {
                var left = Math.max(0, Math.round((item.duration - item.position) / 60));
                if (left > 0) { return 'Quedan ' + left + ' min'; }
            }
            return App.Actions.typeName(item.type);
        }

        /* ---------------- Hero Billboard dinamico ---------------- */

        function setHeroForItem(item, eyebrow) {
            if (!heroEl) { return; }
            heroItem = item || null;
            if (!item) {
                setHeroDefault();
                return;
            }
            heroEyebrowEl.textContent = eyebrow || 'CONTINUAR VIENDO';
            var title = item.seriesName && item.type === 'episode'
                ? (item.seriesName + '  ·  ' + item.name)
                : item.name;
            heroTitleEl.textContent = title || 'Marea TV';

            var metaParts = [App.Actions.typeName(item.type)];
            var rem = remainingText(item);
            if (rem && rem !== metaParts[0]) { metaParts.push(rem); }
            heroMetaEl.textContent = metaParts.join('  •  ');
            heroCtaEl.textContent = item.type === 'live' ? '▶ Ver canal' : '▶ Reanudar';
            heroCtaEl.style.display = '';

            U.toggleClass(heroEl, 'home__hero--art', !!item.logo);
            if (item.logo) {
                App.UI.ImageLoader.into(heroArtEl, item.logo, '');
            } else {
                U.empty(heroArtEl);
            }
        }

        function setHeroForDef(def) {
            if (!heroEl) { return; }
            heroItem = null;
            heroEyebrowEl.textContent = greeting().toUpperCase();
            heroTitleEl.textContent = def.title;
            heroMetaEl.textContent = sectionCountHint(def);
            heroCtaEl.textContent = 'OK para abrir';
            heroCtaEl.style.display = '';
            heroEl.classList.remove('home__hero--art');
            U.empty(heroArtEl);
        }

        function setHeroDefault() {
            if (!heroEl) { return; }
            heroItem = null;
            heroEyebrowEl.textContent = 'MAREA TV';
            heroTitleEl.textContent = greeting();
            heroMetaEl.textContent = 'Elige un contenido o sección con las flechas.';
            heroCtaEl.style.display = 'none';
            heroEl.classList.remove('home__hero--art');
            U.empty(heroArtEl);
        }

        function buildHero() {
            heroEl = U.el('div', 'home__hero marea-enter');
            heroArtEl = U.el('div', 'home__hero-art');
            var scrim = U.el('div', 'home__hero-scrim');
            var content = U.el('div', 'home__hero-content');

            heroEyebrowEl = U.el('div', 'home__hero-eyebrow', 'MAREA TV');
            heroTitleEl = U.el('div', 'home__hello clamp-2', greeting());
            heroMetaEl = U.el('div', 'home__acct', 'Elige un contenido o sección con las flechas.');
            heroCtaEl = U.el('span', 'home__hero-cta', 'OK para abrir');
            heroCtaEl.style.display = 'none';

            content.appendChild(heroEyebrowEl);
            content.appendChild(heroTitleEl);
            content.appendChild(heroMetaEl);
            content.appendChild(heroCtaEl);

            heroEl.appendChild(heroArtEl);
            heroEl.appendChild(scrim);
            heroEl.appendChild(content);
            return heroEl;
        }

        /* ---------------- Tarjetas de destino (8 data-card) ---------------- */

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

                    App.Nav.bind(c, function () { open(def); }, {
                        isDefault: idx === 0,
                        onFocus: function () { setHeroForDef(def); }
                    });
                    cardsEl.appendChild(c);
                    cards.push(c);
                })(DEFS[i], i);
            }
            return cardsEl;
        }

        /* ---------------- Carruseles horizontales ---------------- */

        function continueItems() {
            var all = App.History.list();
            var out = [];
            var i;
            for (i = 0; i < all.length && out.length < 14; i++) {
                var it = all[i];
                if (!it) { continue; }
                if (it.type === 'live' && App.Catalog.isAdultItem(it)) { continue; }
                if (it.type === 'movie' || it.type === 'episode' || it.type === 'live') {
                    out.push(it);
                }
            }
            return out;
        }

        function favoriteItems() {
            var all = App.Favorites.list();
            var out = [];
            var i;
            for (i = 0; i < all.length && out.length < 14; i++) {
                var it = all[i];
                if (!it) { continue; }
                if (it.type === 'live' && App.Catalog.isAdultItem(it)) { continue; }
                out.push(it);
            }
            return out;
        }

        function openRailItem(item, index, items) {
            App.Actions.open(item, { items: items, index: index, returnTo: 'home' });
        }

        function createRailTile(item, idx, items, eyebrow) {
            var tile = U.el('div', 'rail__tile');
            tile.setAttribute('data-rail', item.key || String(idx));

            var art = U.el('div', 'rail__art');
            App.UI.ImageLoader.into(art, item.logo, U.initials(item.name));
            tile.appendChild(art);

            if (item.type === 'live') {
                var liveBadge = U.el('span', 'rail__live', 'EN VIVO');
                tile.appendChild(liveBadge);
            } else if (item.duration > 0 && item.position > 0) {
                var bar = U.el('div', 'rail__pbar');
                var fill = U.el('div', 'rail__pbar-fill');
                fill.style.transform = 'scaleX(' +
                    Math.max(0, Math.min(1, item.position / item.duration)) + ')';
                bar.appendChild(fill);
                tile.appendChild(bar);
            }

            tile.appendChild(U.el('div', 'rail__name clamp-2', item.name));
            tile.appendChild(U.el('div', 'rail__meta', remainingText(item)));

            App.Nav.bind(tile, function () {
                openRailItem(item, idx, items);
            }, {
                onFocus: function () { setHeroForItem(item, eyebrow); }
            });
            return tile;
        }

        function buildContinueRail() {
            continueRailEl = U.el('div', 'home__rail marea-enter marea-enter-d1');
            continueRailEl.appendChild(U.el('div', 'home__rail-title', 'Continuar viendo'));
            continueTrackEl = U.el('div', 'home__rail-track');
            continueRailEl.appendChild(continueTrackEl);
            paintContinueRail();
            return continueRailEl;
        }

        function paintContinueRail() {
            if (!continueTrackEl) { return; }
            U.empty(continueTrackEl);
            continueTiles = [];
            var items = continueItems();
            if (!items.length) {
                continueRailEl.classList.add('is-empty');
                continueTrackEl.appendChild(U.el('div', 'home__rail-empty',
                    'Cuando reproduzcas algo, aparecerá aquí para continuar.'));
                return;
            }
            continueRailEl.classList.remove('is-empty');
            for (var i = 0; i < items.length; i++) {
                var tile = createRailTile(items[i], i, items, 'CONTINUAR VIENDO');
                continueTrackEl.appendChild(tile);
                continueTiles.push(tile);
            }
        }

        function buildFavRail() {
            favRailEl = U.el('div', 'home__rail home__rail--fav marea-enter marea-enter-d2');
            favRailEl.appendChild(U.el('div', 'home__rail-title', 'Tus favoritos'));
            favTrackEl = U.el('div', 'home__rail-track');
            favRailEl.appendChild(favTrackEl);
            paintFavRail();
            return favRailEl;
        }

        function paintFavRail() {
            if (!favTrackEl || !favRailEl) { return; }
            U.empty(favTrackEl);
            favTiles = [];
            var items = favoriteItems();
            if (!items.length) {
                favRailEl.classList.add('hidden');
                return;
            }
            favRailEl.classList.remove('hidden');
            for (var i = 0; i < items.length; i++) {
                var tile = createRailTile(items[i], i, items, 'FAVORITOS');
                favTrackEl.appendChild(tile);
                favTiles.push(tile);
            }
        }

        /* ---------------- Acciones ---------------- */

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
            paintContinueRail();
            paintFavRail();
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

                bodyEl = U.el('div', 'body body--home');
                bodyEl.appendChild(buildHero());
                bodyEl.appendChild(buildContinueRail());
                bodyEl.appendChild(buildCards());
                bodyEl.appendChild(buildFavRail());
                root.appendChild(bodyEl);

                App.UI.ActionBar.render(root, [
                    { key: KEY.RED, label: 'Actualizar el catálogo', run: refreshCatalog }
                ], { help: '▼  abrir     ◀ ▶  mover     OK  elegir     ▲  volver', up: null });

                tickClock();
                clockTimer = setInterval(tickClock, 20000);

                App.Bus.on('favorites:change', onFavChange);
                App.Bus.on('history:change', onHistChange);
                App.Bus.on('profile:userinfo', onUserInfo);

                /* Foco inicial: primer tile de Continuar viendo si existe; si no, TV en vivo. */
                if (continueTiles.length) {
                    App.Nav.focus(continueTiles[0]);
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
                continueTiles = [];
                favTiles = [];
                heroItem = null;
            }
        };
    };
})(window.App = window.App || {});
