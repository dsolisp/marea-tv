/* ============================================================
   js/core/version.js — versión única de Marea TV (Tizen + Android)
   Al subir de versión: actualizar también
     - index.html  (#splash-ver)
     - config.xml  (widget @version)
     - android/app/build.gradle (versionName / versionCode)
     - android/tools/inspect-apk.py (assert de badging)
   El empaquetado Android vuelve a estampar splash + este archivo
   desde versionName/versionCode de Gradle, para que el APK no mienta.
   ============================================================ */
(function (App) {
    'use strict';

    App.VERSION = '1.2.6';
    App.BUILD = 11;
})(window.App = window.App || {});
