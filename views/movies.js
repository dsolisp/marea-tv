/* ============================================================
   views/movies.js
   PELICULAS (VOD) — delega la rejilla compartida a catalogGrid.js
   OK  -> ficha de la pelicula + opciones de reproduccion
   AMARILLO -> favoritos
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;

    App.Views = App.Views || {};

    function showMovieSheet(item, info, index, gridApi) {
        var resumeSec = App.History.resumeOf(item.key);
        var opts = [];

        if (resumeSec > 0) {
            opts.push({
                label: 'Continuar donde quedaste  (' + U.duration(resumeSec) + ')',
                value: 'resume', icon: '▶'
            });
            opts.push({ label: 'Reproducir desde el inicio', value: 'play', icon: '⏮' });
        } else {
            opts.push({ label: 'Reproducir', value: 'play', icon: '▶' });
        }

        opts.push({
            label: App.Favorites.has(item) ? 'Quitar de favoritos' : 'Agregar a favoritos',
            value: 'fav', icon: '★'
        });

        var lines = [];
        if (info) {
            if (info.releaseDate) { lines.push('Año: ' + String(info.releaseDate).substr(0, 4)); }
            if (info.genre) { lines.push('Género: ' + info.genre); }
            if (info.duration) { lines.push('Duración:  ' + info.duration); }
            else if (info.durationSecs) { lines.push('Duración:  ' + U.duration(info.durationSecs)); }
            if (info.rating) { lines.push('Puntuación: ' + info.rating); }
            if (info.director) { lines.push('Director: ' + info.director); }
            if (info.cast) { lines.push('Reparto: ' + U.truncate(info.cast, 120)); }
            if (info.plot) { lines.push('\n' + U.truncate(info.plot, 340)); }
        }

        App.UI.Modal.choose(item.name, opts, {
            message: lines.join('\n')
        }).then(function (choice) {
            if (choice === 'fav') {
                App.Favorites.toggle(item);
                gridApi.refreshIndex(index);
                return;
            }
            if (choice === 'play' || choice === 'resume') {
                if (info && info.containerExtension) {
                    item.containerExtension = info.containerExtension;
                }
                App.Router.go('player', {
                    item: item,
                    context: { items: gridApi.getItems(), index: index },
                    startMs: choice === 'play' ? 0 : (resumeSec * 1000),
                    returnTo: 'movies'
                });
            }
        });
    }

    function openMovie(item, index, gridApi) {
        App.UI.Loading.show('Cargando datos de la película...');
        App.Content.getMovieInfo(item).then(function (info) {
            App.UI.Loading.hide();
            showMovieSheet(item, info, index, gridApi);
        }, function () {
            App.UI.Loading.hide();
            /* Aunque no se pueda obtener el detalle, se puede reproducir */
            showMovieSheet(item, null, index, gridApi);
        });
    }

    App.Views.movies = function () {
        return App.Views.createCatalogGrid({
            id: 'movies',
            title: 'Películas',
            upperTitle: 'PELÍCULAS',
            icon: '🎬',
            logTag: 'Movies',
            catalogKey: 'vod',
            storagePrefix: 'movies',
            favType: 'movie',
            favLabel: 'Películas favoritas',
            allLabel: 'Todas las películas',
            unit: 'películas',
            searchScope: 'movie',
            searchPlaceholder: '🔍  Buscar en todas las películas...',
            searchActionLabel: 'Buscar películas',
            byCountryToast: 'Películas por país',
            emptyFacetText: 'Ninguna película cumple el filtro',
            emptyCatText: 'No hay películas en esta categoría',
            listErrorLog: 'lista de películas',
            listErrorToast: 'No se pudieron cargar las películas:',
            loadErrorTitle: 'No se pudieron cargar las películas',
            showProgress: true,
            recentCount: function () { return App.History.list('movie').length; },
            getCategories: function () { return App.Content.getMovieCategories(); },
            getItems: function (catId) { return App.Content.getMovies(catId); },
            onOpen: openMovie
        });
    };
})(window.App = window.App || {});
