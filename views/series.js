/* ============================================================
   views/series.js
   SERIES — delega la rejilla compartida a catalogGrid.js
   OK -> views/seriesDetail.js (temporadas y episodios)
   NOTA: el soporte de series existe solo en fuentes Xtream Codes.
   ============================================================ */
(function (App) {
    'use strict';

    App.Views = App.Views || {};

    /* El historial guarda EPISODIOS: para «Seguir viendo» se cuenta una
       fila por serie, no por capitulo. */
    function recentSeriesCount() {
        var rec = App.History.list('episode');
        var seen = {}, n = 0, i;
        for (i = 0; i < rec.length; i++) {
            if (rec[i] && rec[i].seriesId && !seen[rec[i].seriesId]) {
                seen[rec[i].seriesId] = true;
                n++;
            }
        }
        return n;
    }

    App.Views.series = function () {
        return App.Views.createCatalogGrid({
            id: 'series',
            title: 'Series',
            upperTitle: 'SERIES',
            icon: '📺',
            logTag: 'Series',
            catalogKey: 'series',
            storagePrefix: 'series',
            favType: 'series',
            favLabel: 'Series favoritas',
            allLabel: 'Todas las series',
            unit: 'series',
            searchScope: 'series',
            searchPlaceholder: '🔍  Buscar en todas las series...',
            searchActionLabel: 'Buscar series',
            byCountryToast: 'Series por país',
            emptyFacetText: 'Ninguna serie cumple el filtro',
            emptyCatText: 'No hay series en esta categoría',
            listErrorLog: 'lista de series',
            listErrorToast: 'No se pudieron cargar las series:',
            loadErrorTitle: 'No se pudieron cargar las series',
            showProgress: false,
            recentCount: recentSeriesCount,
            getCategories: function () { return App.Content.getSeriesCategories(); },
            getItems: function (catId) { return App.Content.getSeriesList(catId); },
            onOpen: function (item) { App.Router.go('seriesDetail', { series: item }); }
        });
    };
})(window.App = window.App || {});
