/* ============================================================
   js/core/version.js — versión única de Marea TV (Tizen + Android)
   Al subir de versión: actualizar también
     - index.html  (#splash-ver)
     - config.xml  (widget @version)
     - android/app/build.gradle (versionName / versionCode)
   El empaquetado Android vuelve a estampar splash + este archivo
   desde versionName/versionCode de Gradle, para que el APK no mienta;
   inspect-apk.py compara los bytes, así que un desajuste aquí falla.
   ============================================================ */
(function (App) {
    'use strict';

    App.VERSION = '1.1.2';
    App.BUILD = 4;
})(window.App = window.App || {});
