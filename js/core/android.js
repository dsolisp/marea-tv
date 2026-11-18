/* Android-only platform bridge. Inert in Tizen and ordinary browsers. */
(function (App) {
    'use strict';
    var transport = window.MareaNative;
    var pending = {}, sequence = 0, listeners = [], rootsStamp = '', info = {};
    var suspended = null, lifecycle = 0;
    var enabled = !!(transport && typeof transport.postMessage === 'function');
    function error(e) {
        var code = e && e.code || 'NETWORK';
        if (App.ERR && !App.ERR[code]) { code = 'PLAYER'; }
        return App.AppError ? new App.AppError(App.ERR[code] || code, e && e.detail || code) : new Error(code);
    }
    function send(op, args, id) {
        if (!enabled) { throw new Error('Android bridge unavailable'); }
        transport.postMessage(JSON.stringify({ op: op, args: args || {}, id: id || 0 }));
    }
    function request(op, args, opts) {
        opts = opts || {};
        var id = ++sequence;
        var result = new Promise(function (resolve, reject) {
            pending[id] = { resolve: resolve, reject: reject, progress: opts.onProgress,
                timer: setTimeout(function () {
                    delete pending[id];
                    if (op === 'http') { send('http.abort', { id: id }); }
                    reject(error({ code: 'TIMEOUT', detail: 'La acción tardó demasiado.' }));
                }, opts.timeout || 40000) };
            try { send(op, args, id); }
            catch (e) { clearTimeout(pending[id].timer); delete pending[id]; reject(e); }
        });
        result.abort = function () {
            var p = pending[id]; if (!p) { return; }
            clearTimeout(p.timer); delete pending[id]; send('http.abort', { id: id });
            p.reject(error({ code: 'ABORTED', detail: 'Cancelado' }));
        };
        return result;
    }
    function receive(event) {
        if (!event || typeof event !== 'object') { return; }
        if (event.id) {
            var p = pending[event.id]; if (!p) { return; }
            if (event.progress) { if (p.progress) { p.progress(event.loaded, event.total); } return; }
            clearTimeout(p.timer); delete pending[event.id];
            if (event.error) { p.reject(error(event.error)); } else { p.resolve(event.result || {}); }
            return;
        }
        listeners.slice().forEach(function (fn) { fn(event); });
    }
    function syncNetwork() {
        var roots = [];
        function add(url) { if (/^https?:\/\//i.test(url || '') && roots.indexOf(url) === -1) { roots.push(url); } }
        if (App.Xtream && App.Xtream.isConfigured()) { add(App.Xtream.getConfig().host); }
        if (App.Profiles) {
            App.Profiles.list().forEach(function (entry) {
                var p = App.Profiles.get(entry.id); if (p) { add(p.host); add(p.epgUrl); }
            });
        }
        if (App.Content && App.Content.epgUrl) { try { add(App.Content.epgUrl()); } catch (e) {} }
        var stamp = JSON.stringify({ roots: roots, account: App.Xtream && App.Xtream.isConfigured() ? App.Xtream.getConfig() : null });
        if (stamp !== rootsStamp) { rootsStamp = stamp; send('network.configure', { roots: roots }); }
    }
    function key(code, repeat) {
        var target = App.UI && App.UI.Field && App.UI.Field.isEditing() ? document.activeElement : document;
        var ev = new Event('keydown', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'keyCode', { value: code });
        Object.defineProperty(ev, 'which', { value: code });
        Object.defineProperty(ev, 'repeat', { value: !!repeat });
        target.dispatchEvent(ev);
    }
    function command(op, args) {
        return request(op, args).catch(function (e) {
            if (App.Logger) { App.Logger.get('Android').warn(op, e.code); }
            return false;
        });
    }
    App.Android = {
        available: function () { return enabled; }, request: request, receive: receive, key: key,
        command: command, syncNetwork: syncNetwork, info: function () { return info; },
        listen: function (fn) { listeners.push(fn); return function () { var i = listeners.indexOf(fn); if (i >= 0) { listeners.splice(i, 1); } }; },
        http: function (url, opts) {
            opts = opts || {}; syncNetwork();
            var base = request('http', { url: url, method: opts.method || 'GET', headers: opts.headers || {},
                body: opts.body || '', timeout: opts.timeout || 20000, binary: !!opts.binary },
                { timeout: (opts.timeout || 20000) + 5000, onProgress: opts.onProgress });
            var out = base.then(function (res) {
                /* Catálogos grandes: el nativo guarda los bytes y los sirve por /body.
                       Leerlos con fetch evita copiar el texto entero por el puente JS. */
                if (!res || !res.textRef) { return res; }
                var ref = res.textRef; delete res.textRef;
                return fetch(ref).then(function (r) { return r.text(); }).then(function (text) {
                    res.text = text; return res;
                });
            });
            out.abort = base.abort;   /* abortAll debe poder cancelar aunque haya .then encima */
            return out;
        },
        artwork: function (url) { return enabled && /^https?:\/\//i.test(url || '') ? '/art?url=' + encodeURIComponent(url) : url; },
        background: function (snapshot, token) {
            if (!enabled || token <= lifecycle) { return; }
            lifecycle = token;
            suspended = App.Player ? App.Player.suspendAndroid(snapshot || {}) : null;
            if (App.Http) { App.Http.abortAll(); }
        },
        foreground: function (token) {
            if (!enabled || token < lifecycle) { return Promise.resolve(false); }
            lifecycle = token;
            var saved = suspended; suspended = null;
            if (!saved || !App.Player || App.Player.getItem()) { return Promise.resolve(false); }
            // Account changes while away must never reopen another account's URL.
            var account = App.Xtream && App.Xtream.isConfigured() ? JSON.stringify(App.Xtream.getConfig()) : '';
            if (account !== saved.account) { return Promise.resolve(false); }
            return App.Player.play(saved.item, { context: saved.context, startMs: saved.position,
                resume: false, androidPaused: saved.paused });
        },
        exit: function () {
            suspended = null;
            if (App.Player) { App.Player.stop(); App.Player.dispose(); }
            if (App.Http) { App.Http.abortAll(); }
            return command('exit');
        },
        init: function () {
            if (!enabled) { return; }
            App.Bus.on('field:edit-start', function () { command('editing', { editing: true }); });
            App.Bus.on('field:edit-stop', function () { command('editing', { editing: false }); });
            document.addEventListener('focusout', function (e) { if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') { command('editing', { editing: false }); } });
        }
    };
    if (enabled) { request('hello', {}).then(function (result) { info = result; }, function () {}); }
})(window.App = window.App || {});
