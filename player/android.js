/* Media3 adapter for the same engine contract used by AVPlay and HTML5. */
(function (App) {
    'use strict';
    var serial = 0;
    function AndroidPlayer() {
        this.name = 'android'; this.handlers = {}; this.generation = 0;
        this.position = 0; this.duration = 0; this.state = 'NONE'; this.tracks = [];
        this.bandwidth = 0; this.busy = 0; this.hidden = true; this.buffering = true;
        var self = this;
        this.unlisten = App.Android.listen(function (e) {
            if (e.generation !== self.generation) { return; }
            switch (e.event) {
                case 'ready': self.fire('onReady'); break;
                case 'buffering': self.buffering = true; self.fire('onBufferingStart'); break;
                case 'playing': self.state = 'PLAYING'; self.fire('onState', 'PLAYING'); break;
                case 'state': self.state = e.state; self.fire('onState', e.state); break;
                case 'media':
                    var result = self.handlers.onMediaCommand ? self.handlers.onMediaCommand(e) : false;
                    Promise.resolve(result).then(function (ok) {
                        App.Android.command('session.reply', { request: e.request, generation: e.generation, ok: ok !== false });
                    }, function () {
                        App.Android.command('session.reply', { request: e.request, generation: e.generation, ok: false });
                    });
                    break;
                case 'frame': self.confirmPlayback(); break;
                case 'complete': self.state = 'IDLE'; self.fire('onComplete'); break;
                case 'error': self.fire('onError', e.code, e.message); break;
                case 'tracks': self.tracks = e.tracks || []; break;
                case 'subtitle': self.fire('onSubtitle', e.text || '', e.duration || 0); break;
                case 'time':
                    self.position = e.position || 0; self.duration = e.duration || 0;
                    self.bandwidth = e.bandwidth || 0; self.state = e.state || self.state;
                    if (self.state === 'PLAYING' && self.position > 0) { self.confirmPlayback(); }
                    if (self.state === 'PAUSED') { self.fire('onState', 'PAUSED'); }
                    self.fire('onTime', self.position); break;
            }
        });
    }
    AndroidPlayer.prototype.confirmPlayback = function () {
        if (!this.buffering) { return; }
        this.buffering = false; this.fire('onBufferingComplete');
    };
    AndroidPlayer.isAvailable = function () { return !!(App.Android && App.Android.available()); };
    AndroidPlayer.prototype.setHandlers = function (h) { this.handlers = h || {}; };
    AndroidPlayer.prototype.fire = function (name) {
        if (this.handlers[name]) { this.handlers[name].apply(null, Array.prototype.slice.call(arguments, 1)); }
    };
    AndroidPlayer.prototype.command = function (op, args) {
        args = args || {}; args.generation = this.generation;
        return App.Android.command('player.' + op, args);
    };
    AndroidPlayer.prototype.prepare = function (url, opts) {
        this.generation = ++serial; this.position = 0; this.duration = 0; this.state = 'IDLE';
        this.tracks = []; this.busy = 0; this.hidden = true; this.buffering = true;
        App.Android.syncNetwork(); this.setFullscreen();
        var self = this, gen = this.generation;
        return App.Android.request('player.prepare', { generation: gen, url: url, opts: opts || {} }).then(function (snapshot) {
            if (gen !== self.generation) { throw new App.AppError(App.ERR.ABORTED, 'Se cambió de contenido'); }
            self.position = snapshot.position || 0; self.duration = snapshot.duration || 0;
            self.state = snapshot.state || 'PAUSED';
            App.Utils.playerSurface(true);
        });
    };
    AndroidPlayer.prototype.play = function () { App.Utils.playerSurface(true); this.state = 'PLAYING'; this.command('play'); return true; };
    AndroidPlayer.prototype.pause = function () { this.state = 'PAUSED'; this.command('pause'); return true; };
    AndroidPlayer.prototype.resume = function () { return this.play(); };
    AndroidPlayer.prototype.stop = function () {
        this.command('stop'); this.generation = ++serial; this.state = 'NONE';
        this.position = 0; this.duration = 0; this.tracks = []; this.busy = 0; App.Utils.playerSurface(false);
    };
    AndroidPlayer.prototype.seekTo = function (ms) {
        var self = this, gen = this.generation; this.busy++;
        return App.Android.request('player.seek', { generation: gen, ms: Math.max(0, ms) }, { timeout: 12000 })
            .then(function (snapshot) { if (gen !== self.generation) { return false; } self.busy--;
                if (typeof snapshot.position === 'number') { self.position = snapshot.position; }
                if (snapshot.state) { self.state = snapshot.state; } return true; },
                function () { if (gen === self.generation) { self.busy--; } return false; });
    };
    AndroidPlayer.prototype.jump = function (ms) { return this.seekTo(this.position + ms); };
    AndroidPlayer.prototype.isBusy = function () { return this.busy > 0; };
    AndroidPlayer.prototype.getCurrentTime = function () { return this.position; };
    AndroidPlayer.prototype.getDuration = function () { return this.duration; };
    AndroidPlayer.prototype.getState = function () { return this.state; };
    AndroidPlayer.prototype.getBandwidth = function () { return this.bandwidth; };
    AndroidPlayer.prototype.getTracks = function () { return this.tracks.slice(); };
    AndroidPlayer.prototype.selectTrack = function (type, index) {
        var known = this.tracks.some(function (t) { return t.type === type && t.index === index; });
        if (!known) { return false; } this.command('track', { type: type, index: index }); return true;
    };
    AndroidPlayer.prototype.selectTrackAsync = function (type, index) {
        var self = this, gen = this.generation;
        if (!this.tracks.some(function (t) { return t.type === type && t.index === index; })) { return Promise.resolve(false); }
        return App.Android.request('player.track', { generation: gen, type: type, index: index }).then(function () {
            return gen === self.generation;
        }, function () { return false; });
    };
    AndroidPlayer.prototype.setSubtitleHidden = function (hidden) { this.hidden = !!hidden; this.command('subtitle', { hidden: !!hidden }); };
    AndroidPlayer.prototype.setDisplayMethod = function (mode) { this.command('mode', { mode: mode }); };
    AndroidPlayer.prototype.setDisplayRect = function (x, y, w, h) {
        App.Android.command('rectangle', { x: x, y: y, w: w, h: h, vw: window.innerWidth, vh: window.innerHeight });
    };
    AndroidPlayer.prototype.setFullscreen = function () { this.setDisplayRect(0, 0, window.innerWidth, window.innerHeight); };
    AndroidPlayer.prototype.dispose = function () { this.stop(); this.unlisten(); };
    App.AndroidPlayer = AndroidPlayer;
})(window.App = window.App || {});
