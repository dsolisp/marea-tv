/* Android bridge contracts using the real shared modules and a fake native endpoint. */
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const assert = require('assert').strict;
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<script src="\$WEBAPIS[^>]*><\/script>/, '');
const dom = new JSDOM(html, { url: 'https://appassets.androidplatform.net/assets/web/index.html', runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
const sent = [];
let responder = null;
let checks = 0;
w.console.log = w.console.warn = w.console.error = () => {};
w.HTMLMediaElement.prototype.load = function () {};
w.HTMLMediaElement.prototype.play = function () { throw new Error('Android must never play HTML5 video'); };
w.XMLHttpRequest = function () { throw new Error('Android network must never create an XHR'); };
w.MareaNative = { postMessage(text) {
    const m = JSON.parse(text); sent.push(m);
    Promise.resolve().then(() => {
        if (responder && responder(m) === false) return;
        let result = {};
        if (m.op === 'hello') result = { model: 'Synthetic TV', android: '13', webview: 'test' };
        if (m.op === 'player.prepare') result = { position: m.args.opts && m.args.opts.startMs || 0, duration: 600000, state: 'PAUSED' };
        if (m.id) w.App.Android.receive({ id: m.id, result });
    });
}};
for (const script of w.document.querySelectorAll('script[src]')) {
    w.eval(fs.readFileSync(path.join(ROOT, script.getAttribute('src')), 'utf8'));
}
const A = w.App;
const tick = () => new Promise(resolve => setImmediate(resolve));
function check(name, test) { test(); checks++; console.log('PASS  ' + name); }
function event(player, name, values = {}) { A.Android.receive({ event: name, generation: player.generation, ...values }); }
function last(op) { return sent.filter(m => m.op === op).at(-1); }
(async () => {
    await tick();
    check('native platform and Android engine selected', () => {
        assert.equal(A.Android.available(), true); assert.equal(A.Player.engineName(), 'android');
        assert.equal(A.Android.info().model, 'Synthetic TV');
    });
    /* Regresion del foco inicial: en el TV real el login enfocaba el envoltorio
       .field (no focusable): sin anillo y con OK muerto. Debe enfocar la caja. */
    for (let i = 0; i < 80 && (A.Splash.visible() || A.Router.current() !== 'login'); i++) await new Promise(r => setTimeout(r, 50));
    check('login opens with the server box focused, not its wrapper', () => {
        const focused = A.Nav.get();
        assert.equal(focused && focused.__field && focused.__field.name, 'host',
            'route=' + A.Router.current() + ' splash=' + A.Splash.visible());
        assert.equal(focused.hasAttribute('data-focusable'), true);
    });
    A.Android.key(A.Keys.KEY.ENTER, false); await tick();
    check('OK on the focused box opens the TV keyboard', () => assert.equal(A.UI.Field.isEditing(), true));
    A.Android.key(A.Keys.KEY.BACK, false); await tick();
    check('Back closes the keyboard and stays on login without a modal', () => {
        assert.equal(A.UI.Field.isEditing(), false);
        assert.equal(A.Router.current(), 'login');
        assert.equal(A.UI.Modal.isOpen(), false);
    });
    const p = new A.AndroidPlayer();
    let buffering = 0, times = 0, subtitle = [];
    p.setHandlers({ onBufferingComplete() { buffering++; }, onTime() { times++; }, onSubtitle(t) { subtitle.push(t); } });
    await p.prepare('http://provider.example/live/1.m3u8');
    check('prepare uses actual native ready snapshot', () => {
        assert.equal(p.getDuration(), 600000); assert.equal(p.getState(), 'PAUSED'); assert.equal(last('player.prepare').args.generation, p.generation);
    });
    event(p, 'frame');
    for (let i = 1; i <= 6; i++) event(p, 'time', { position: i * 500, duration: 600000, state: 'PLAYING' });
    check('playback success is emitted once per buffering transition', () => { assert.equal(buffering, 1); assert.equal(times, 6); });
    event(p, 'buffering'); event(p, 'time', { position: 3500, state: 'PLAYING' });
    check('real playback clears a later buffering episode', () => assert.equal(buffering, 2));
    event(p, 'tracks', { tracks: [{ type: 'AUDIO', index: 0, language: 'spa' }, { type: 'TEXT', index: 1, language: 'eng' }] });
    check('tracks keep type and native flattened index', () => {
        assert.equal(p.getTracks().length, 2); assert.equal(p.selectTrack('AUDIO', 0), true); assert.equal(p.selectTrack('AUDIO', 1), false);
        assert.equal(last('player.track').args.index, 0);
    });
    p.setSubtitleHidden(false); event(p, 'subtitle', { text: 'Hola' }); event(p, 'subtitle', { text: '' });
    check('native text cues include explicit clearing', () => assert.deepEqual(subtitle, ['Hola', '']));
    const oldGeneration = p.generation; p.stop();
    A.Android.receive({ event: 'time', generation: oldGeneration, position: 99000, state: 'PLAYING' });
    check('stopped generation cannot restore stale time or state', () => { assert.equal(p.getCurrentTime(), 0); assert.equal(p.getState(), 'NONE'); });
    await p.prepare('http://provider.example/movie/2.mkv');
    p.pause();
    let seekMessage;
    responder = m => { if (m.op === 'player.seek') { seekMessage = m; return false; } };
    const seek = p.seekTo(30000); await tick();
    check('seek stays busy until native acknowledgment', () => { assert.equal(p.isBusy(), true); assert.equal(p.getState(), 'PAUSED'); });
    event(p, 'time', { position: 30000, duration: 600000, state: 'PAUSED' });
    A.Android.receive({ id: seekMessage.id, result: {} }); assert.equal(await seek, true);
    check('acknowledged seek keeps paused state and actual position', () => { assert.equal(p.isBusy(), false); assert.equal(p.getState(), 'PAUSED'); assert.equal(p.getCurrentTime(), 30000); });
    const cancelledSeek = p.seekTo(45000); await tick(); p.stop();
    A.Android.receive({ id: seekMessage.id, result: {} });
    check('late seek acknowledgment is rejected after a channel change', () => assert.equal(p.getState(), 'NONE'));
    assert.equal(await cancelledSeek, false);
    let prepareMessage;
    responder = m => { if (m.op === 'player.prepare') { prepareMessage = m; return false; } };
    const preparation = p.prepare('http://provider.example/movie/3.mkv');
    const stalePrepare = assert.rejects(preparation, e => e.code === 'ABORTED');
    await tick();p.stop();A.Android.receive({ id: prepareMessage.id, result: { duration: 900000 } });await stalePrepare;
    check('late prepare readiness cannot start the replacement channel', () => { assert.equal(p.getDuration(), 0); assert.equal(p.getState(), 'NONE'); });
    p.dispose(); responder = null;

    let progress = [];
    responder = m => {
        if (m.op !== 'http') return;
        A.Android.receive({ id: m.id, progress: true, loaded: 7, total: 10 });
        A.Android.receive({ id: m.id, result: { status: 200, url: 'http://cdn.example/final.m3u8', text: '#EXTM3U', type: 'application/vnd.apple.mpegurl', bytes: 7 } });
        return false;
    };
    const response = await A.Http.request('http://provider.example/list', { retries: 0, onProgress(l,t) { progress.push([l,t]); } });
    check('shared HTTP preserves status, final URL, type, and byte progress', () => {
        assert.equal(response.status,200);assert.equal(response.url,'http://cdn.example/final.m3u8');assert.equal(response.type,'application/vnd.apple.mpegurl');assert.deepEqual(progress,[[7,10]]);
    });
    /* Catálogos grandes: el nativo entrega textRef y el JS lo lee por fetch, sin copiar el texto por el puente. */
    let fetchedRef = null;
    w.fetch = ref => { fetchedRef = ref; return Promise.resolve({ text: () => Promise.resolve('{"big":true}') }); };
    responder = m => { if (m.op !== 'http') return;
        A.Android.receive({ id: m.id, result: { status: 200, url: 'http://cdn.example/vod', type: 'application/json', bytes: 2048, text: '', textRef: 'https://appassets.androidplatform.net/body?t=abc' } });
        return false; };
    const bigRes = await A.Http.request('http://provider.example/vod', { retries: 0 });
    check('large catalog text is streamed from the native body reference', () => {
        assert.equal(fetchedRef, 'https://appassets.androidplatform.net/body?t=abc');
        assert.equal(bigRes.text, '{"big":true}'); assert.equal(bigRes.status, 200);
    });
    responder = null;
    const statuses = { 401:'AUTH', 403:'AUTH', 404:'NOT_FOUND' };
    for (const status of Object.keys(statuses)) {
        const before = sent.filter(m => m.op==='http').length;
        responder = m => { if (m.op==='http') { A.Android.receive({id:m.id,result:{status:Number(status)}});return false; } };
        await assert.rejects(A.Http.request('http://provider.example/error', { retries:2 }), e => e.code===statuses[status] && e.status===Number(status));
        check('HTTP '+status+' keeps definitive error and does not retry', () => assert.equal(sent.filter(m=>m.op==='http').length,before+1));
    }
    responder = m => { if (m.op==='http') return false; };
    const pending = A.Http.request('http://provider.example/slow', { retries:2 });
    const aborted = assert.rejects(pending,e => e.code==='ABORTED');await tick();A.Http.abortAll();await aborted;
    check('abortAll cancels native requests and clears shared pending list', () => { assert.equal(A.Http.pending(), 0); assert.equal(last('http.abort').args.id > 0, true); });
    /* --- Senal: veredictos, cache y sondeos duplicados --- */
    A.Xtream.configure({host:'http://provider.example',username:'synthetic',password:'synthetic'});
    A.Health.clear();
    responder = m => { if (m.op==='http') { A.Android.receive({id:m.id,error:{code:'NETWORK',detail:'Synthetic offline'}});return false; } };
    const offline = await A.Health.probe({id:701,type:'live'});
    check('a failed signal probe stays unknown and marks nothing', () => {
        assert.equal(offline,null);assert.equal(A.Health.state(701),null);
    });
    A.Health.clear();let playlistMessage;
    responder = m => { if(m.op!=='http') return;playlistMessage=m;
        A.Android.receive({id:m.id,result:{status:200,text:'#EXTM3U\n#EXTINF:6,\nseg.ts',url:''}});return false; };
    const noOrigin = await A.Health.probe({id:702,type:'live'});
    check('a playlist without its final URL never claims signal', () => {
        assert.equal(noOrigin,null);assert.equal(playlistMessage.args.binary,false);assert.equal(A.Health.state(702),null);
    });
    A.Health.clear();let segmentMessage;
    responder = m => { if(m.op!=='http') return;
        if(m.args.binary) { segmentMessage=m;A.Android.receive({id:m.id,result:{status:404,bytes:188,url:m.args.url}}); }
        else { A.Android.receive({id:m.id,result:{status:200,text:'#EXTM3U\n#EXTINF:6,\n../segments/a.ts',url:'http://cdn.example/hls/list.m3u8'}}); }
        return false; };
    const notFound = await A.Health.probe({id:703,type:'live'});
    check('a 404 segment is no signal even though it carried bytes', () => {
        assert.equal(notFound,'sin');assert.equal(new URL(segmentMessage.args.url).href,'http://cdn.example/segments/a.ts');
        assert.equal(segmentMessage.args.binary,true);assert.equal(A.Health.state(703),'sin');
    });
    for(const status of [401,403,500]) {
        A.Health.clear();
        responder = m => { if(m.op!=='http') return;
            A.Android.receive({id:m.id,result:m.args.binary ? {status,bytes:40,url:m.args.url} :
                {status:200,text:'#EXTM3U\nseg.ts',url:'http://cdn.example/list.m3u8'}});return false; };
        const verdict = await A.Health.probe({id:704,type:'live'});
        check('segment '+status+' with a body stays unknown', () => assert.equal(verdict,null));
    }
    A.Health.clear();let inflight=0;const held=[];
    responder = m => { if(m.op==='http') { inflight++;held.push(m);return false; } };
    const probeJobs=[];for(let i=0;i<6;i++) probeJobs.push(A.Health.check({id:800+i,type:'live'}));
    const duplicateProbe=A.Health.check({id:800,type:'live'});
    await tick();
    check('signal queue keeps three workers and shares a duplicate probe', () => {
        assert.equal(inflight,3);assert.equal(duplicateProbe,probeJobs[0]);assert.equal(A.Health.pending(),6);
    });
    for(let round=0;round<5 && held.length;round++) {
        const batch=held.splice(0);
        for(const m of batch) A.Android.receive({id:m.id,result:{status:404,url:m.args.url}});
        await tick();
    }
    const probeResults = await Promise.all(probeJobs);
    check('every queued signal settles once and frees the queue', () => {
        assert.deepEqual(probeResults,['sin','sin','sin','sin','sin','sin']);assert.equal(A.Health.pending(),0);
    });
    responder = null;
    A.Xtream.configure({host:'',username:'',password:''});
    A.Health.clear();
    let keys=[];
    const listener = e => keys.push([e.keyCode,e.repeat]);w.document.addEventListener('keydown',listener);
    A.Android.key(40,false);A.Android.key(40,false);A.Android.key(40,true);
    w.document.removeEventListener('keydown',listener);
    check('rapid taps and held keys carry distinct repeat flags exactly once', () => assert.deepEqual(keys,[[40,false],[40,false],[40,true]]));

    A.Favorites.add({ key:'movie:5',type:'movie',id:5,name:'Synthetic movie' });
    A.History.push({ key:'movie:5',type:'movie',id:5,name:'Synthetic movie' });A.History.updatePosition('movie:5',120,600);
    const backup = A.Backup.collect();
    let saved;
    responder = m => { if (m.op==='backup.save') { saved=JSON.parse(m.args.text);A.Android.receive({id:m.id,result:{label:'Test file',path:'content://test/backup',bytes:m.args.text.length}});return false; } };
    const save = await A.Backup.save();
    check('backup save preserves legacy JSON and actual native success', () => { assert.equal(saved.app,'IPTV Player');assert.equal(saved.history[0].key,'movie:5');assert.equal(save.path,'content://test/backup'); });
    A.Favorites.clear();A.History.clear();
    responder = m => { if (m.op==='backup.open') { A.Android.receive({id:m.id,result:{text:JSON.stringify(backup),label:'Test file'}});return false; } };
    await A.Backup.restore();
    check('backup restores the actual flat history schema and resume position', () => { assert.equal(A.History.resumeOf('movie:5'),120);assert.equal(A.Favorites.has('movie:5'),true); });
    const beforeCancel = A.Backup.toText();
    responder = m => { if (m.op==='backup.open') { A.Android.receive({id:m.id,error:{code:'ABORTED',detail:'cancelled'}});return false; } };
    await assert.rejects(A.Backup.restore(), e=>e.code==='ABORTED');
    check('cancelled restore leaves all saved content unchanged', () => {
        const before=JSON.parse(beforeCancel), after=A.Backup.collect();assert.deepEqual(JSON.parse(JSON.stringify(after.history)),before.history);assert.deepEqual(JSON.parse(JSON.stringify(after.favorites)),before.favorites);
    });
    responder = m => { if (m.op==='backup.open') { A.Android.receive({id:m.id,result:{text:'{"app":"IPTV Player","version":1,"profiles":false}'}});return false; } };
    await assert.rejects(A.Backup.restore(),e=>e.code==='PARSE');
    check('malformed restore is rejected before applying changes', () => assert.equal(A.History.resumeOf('movie:5'),120));

    const invalidBackups = [
        ['missing favorite key', { favorites:[{type:'movie',id:9}] }],
        ['inconsistent favorite identity', { favorites:[{key:'movie:8',type:'movie',id:9}] }],
        ['nested favorite identity', { favorites:[{key:'movie:9',type:'movie',id:{value:9}}] }],
        ['negative resume position', { history:[{key:'movie:9',type:'movie',id:9,position:-1}] }],
        ['wrong settings type', { settings:{checkSignal:'true'} }],
        ['invalid engine option', { settings:{vodPlayer:'custom'} }],
        ['invalid countdown', { settings:{nextEpisodeCountdown:100000} }],
        ['header injection', { settings:{userAgent:'Synthetic\r\nCookie: x'} }],
        ['invalid provider host', { profiles:[{type:'xtream',host:'https:///bad',username:'synthetic',password:''}] }],
        ['invalid EPG scheme', { profiles:[{type:'xtream',host:'https://provider.example',username:'synthetic',password:'',epgUrl:'file:///etc/config'}] }]
    ];
    for (const [name, fields] of invalidBackups) {
        const input = {app:'IPTV Player',version:1,profiles:[{type:'xtream',host:'http://synthetic.example',username:'test',password:''}],...fields};
        const before = A.Backup.collect();
        responder = m => { if(m.op==='backup.open') { A.Android.receive({id:m.id,result:{text:JSON.stringify(input)}});return false; } };
        await assert.rejects(A.Backup.restore(),e=>e.code==='PARSE');
        check('import rejects '+name+' before every mutation', () => {
            const after=A.Backup.collect();
            for(const key of ['profiles','favorites','history','settings']) assert.deepEqual(JSON.parse(JSON.stringify(after[key])),JSON.parse(JSON.stringify(before[key])));
        });
    }
    responder = m => { if(m.op==='backup.open') { A.Android.receive({id:m.id,result:{text:JSON.stringify({app:'IPTV Player',version:1,profiles:[{type:'obsolete'}],favorites:[{key:'movie:9',type:'movie',id:9}],settings:{unknownLegacyOption:true}})}});return false; } };
    const legacy = await A.Backup.restore();
    check('legacy accounts are skipped and absent optional fields remain compatible', () => { assert.equal(legacy.profiles,0);assert.equal(A.Favorites.has('movie:9'),true);assert.equal(A.Settings.get('unknownLegacyOption'),undefined); });

    responder = null;
    A.SeekCheck.check = () => { throw new Error('Samsung MKV heuristics ran on Android'); };
    A.MsePlayer.isAvailable = () => true;
    A.Content.streamUrl = () => 'http://provider.example/movie/1.mkv';
    A.Settings.set('vodPlayer','mse');
    await A.Player.play({key:'movie:1',type:'movie',id:1,name:'Synthetic MKV'}, {resume:false});
    check('Android keeps Media3 even with Samsung MSE setting enabled', () => assert.equal(A.Player.engineName(),'android'));
    const active = last('player.prepare').args.generation;
    A.Android.receive({event:'tracks',generation:active,tracks:[{type:'AUDIO',index:0,language:'spa'},{type:'AUDIO',index:1,language:'eng'}]});
    let trackMessage;
    responder=m=> { if(m.op==='player.track') { trackMessage=m;return false; } };
    const beforeTrack=A.Player.getSelectedTrack('AUDIO');
    const chosen=A.Player.selectTrack('AUDIO',1);await tick();
    check('manual track choice waits for native execution acknowledgment',()=>assert.equal(A.Player.getSelectedTrack('AUDIO'),beforeTrack));
    A.Android.receive({id:trackMessage.id,error:{code:'PLAYER',detail:'Synthetic unavailable track'}});
    assert.equal(await chosen,false);
    check('failed track choice keeps the previous shared selection',()=>assert.equal(A.Player.getSelectedTrack('AUDIO'),beforeTrack));
    const accepted=A.Player.selectTrack('AUDIO',1);await tick();
    A.Android.receive({id:trackMessage.id,result:{}});assert.equal(await accepted,true);
    check('native-acknowledged track choice updates the selected index',()=>assert.equal(A.Player.getSelectedTrack('AUDIO'),1));
    responder=null;
    A.Android.receive({event:'media',generation:active,action:'pause',request:41});await tick();
    check('media session pause uses shared state and explicit reply', () => { assert.equal(A.Player.getState(),A.Player.STATE.PAUSED);assert.equal(last('session.reply').args.request,41);assert.equal(last('session.reply').args.ok,true); });
    A.Android.receive({event:'media',generation:active,action:'play',request:42});await tick();
    check('media session play uses the shared controller', () => { assert.equal(A.Player.getState(),A.Player.STATE.PLAYING);assert.equal(last('session.reply').args.ok,true); });
    A.Android.receive({event:'state',generation:active,state:'PAUSED'});
    A.Android.receive({event:'time',generation:active,state:'PAUSED',position:17000,duration:600000});
    check('native audio-focus pause updates the shared UI', () => assert.equal(A.Player.getState(),A.Player.STATE.PAUSED));
    A.Android.background({generation:active,position:17500,duration:600000,playWhenReady:false},10);
    check('background saves the confirmed native position before clearing playback', () => { assert.equal(A.History.list().find(h=>h.key==='movie:1').position,17);assert.equal(A.Player.getItem(),null); });
    const playCount=sent.filter(m=>m.op==='player.play').length;
    await A.Android.foreground(11);
    check('Home/reopen restores native resume and paused state without a play burst', () => { assert.equal(last('player.prepare').args.opts.startMs,17500);assert.equal(A.Player.getState(),A.Player.STATE.PAUSED);assert.equal(sent.filter(m=>m.op==='player.play').length,playCount); });
    const resumed=last('player.prepare').args.generation;
    A.Android.background({generation:active,position:99000,playWhenReady:false},10);
    check('late lifecycle tokens cannot stop a reopened generation', () => assert.equal(A.Player.getItem().key,'movie:1'));
    A.Android.receive({event:'media',generation:active,action:'stop',request:43});await tick();
    check('stale session actions cannot stop replacement content', () => assert.equal(A.Player.getItem().key,'movie:1'));
    A.Player.togglePause();
    A.Android.receive({event:'state',generation:resumed,state:'PAUSED'}); // Native stops audio promptly before JS suspension.
    A.Android.background({generation:resumed,position:18000,playWhenReady:true},12);
    await A.Android.foreground(13);
    check('native background pause does not change the previous playing intent', () => { assert.equal(A.Player.getState(),A.Player.STATE.PLAYING);assert.equal(last('player.prepare').args.opts.androidPaused,false); });
    check('paused or reopened video keeps the native surface visible through WebView', () => { assert.equal(w.document.body.classList.contains('player-active'),true);assert.equal(w.document.documentElement.classList.contains('player-active'),true); });
    A.Android.background({generation:last('player.prepare').args.generation,position:18000,playWhenReady:false},14);
    A.Xtream.configure({host:'http://other.example',username:'synthetic',password:'synthetic'});
    check('account changes revoke suspended playback', () => assert.equal(A.Player.getItem(),null));
    assert.equal(await A.Android.foreground(15),false);
    A.Xtream.configure({host:'',username:'',password:''});

    responder=m=> { if(m.op==='backup.save'||m.op==='backup.open') { A.Android.receive({id:m.id,error:{code:'UNSUPPORTED',detail:'No document picker'}});return false; } };
    const textSave=A.Backup.save();await tick();
    check('missing document picker offers a selectable shared text field', () => { assert.equal(A.UI.Modal.isOpen(),true);assert.equal(w.document.querySelector('.modal textarea').readOnly,true);assert.match(w.document.querySelector('.modal__msg').textContent,/No se guardó ningún archivo/); });
    A.UI.Modal.onKey(A.Keys.KEY.DOWN);A.UI.Modal.onKey(A.Keys.KEY.ENTER);await tick();
    check('copying backup is explicit and keeps the export modal open', () => { assert.equal(last('backup.copy').args.text.startsWith('{'),true);assert.equal(A.UI.Modal.isOpen(),true); });
    A.UI.Modal.onKey(A.Keys.KEY.DOWN);A.UI.Modal.onKey(A.Keys.KEY.ENTER);
    const textResult=await textSave;
    check('fallback export never reports a saved file', () => { assert.equal(textResult.textOnly,true);assert.equal(textResult.path,undefined); });
    const textImport=A.Backup.restore();await tick();
    const input=w.document.querySelector('.modal textarea');input.value=JSON.stringify(backup);
    A.UI.Modal.onKey(A.Keys.KEY.ENTER);
    check('fallback textarea editing owns keys and Back closes only the keyboard', () => { assert.equal(A.UI.Field.isEditing(),true);A.Android.key(A.Keys.KEY.BACK,false);assert.equal(A.UI.Field.isEditing(),false);assert.equal(A.UI.Modal.isOpen(),true); });
    A.UI.Modal.onKey(A.Keys.KEY.DOWN);A.UI.Modal.onKey(A.Keys.KEY.ENTER);await textImport;
    check('text fallback restores the same legacy backup', () => assert.equal(A.History.resumeOf('movie:5'),120));
    const cancelText=A.Backup.restore();const cancelExpected=assert.rejects(cancelText,e=>e.code==='ABORTED');await tick();A.UI.Modal.onKey(A.Keys.KEY.BACK);await cancelExpected;
    check('text fallback cancellation preserves durable history', () => assert.equal(A.History.resumeOf('movie:5'),120));
    responder=null;
    await A.Player.play({key:'movie:1',type:'movie',id:1,name:'Synthetic MKV'},{resume:false});
    const exitGeneration=last('player.prepare').args.generation;
    A.Android.receive({event:'time',generation:exitGeneration,state:'PLAYING',position:23000,duration:600000});
    await A.Android.exit();
    check('confirmed exit saves history before native Activity finish', () => { assert.equal(A.History.list().find(h=>h.key==='movie:1').position,23);assert.equal(last('exit').op,'exit');assert.equal(A.Player.getItem(),null); });
    let heldPrepare;
    responder = m => { if (m.op === 'player.prepare') { heldPrepare = m; return false; } };
    const zapPlay = A.Player.play({key:'live:9',type:'live',id:9,name:'Synthetic Live'},{resume:false});
    await tick();
    const zapGen = heldPrepare.args.generation;
    A.Android.receive({event:'buffering',generation:zapGen});
    A.Android.receive({event:'time',generation:zapGen,state:'PAUSED',position:0,duration:0});
    check('prepare-time PAUSED snapshots do not surface as user pause while zapping', () => assert.notEqual(A.Player.getState(),A.Player.STATE.PAUSED));
    responder = null;
    A.Android.receive({id:heldPrepare.id,result:{position:0,duration:0,state:'PAUSED'}});
    await zapPlay; await tick();
    check('resolved prepare starts playback after the channel change', () => assert.equal(A.Player.getState(),A.Player.STATE.PLAYING));
    A.Android.receive({event:'state',generation:zapGen,state:'PAUSED'});
    check('real pause after prepare still reaches the shared UI', () => assert.equal(A.Player.getState(),A.Player.STATE.PAUSED));
    A.Android.receive({event:'error',generation:last('player.prepare').args.generation,code:1,message:'Source error'});
    await new Promise(r=>setTimeout(r,600));
    A.Android.receive({event:'error',generation:last('player.prepare').args.generation,code:1,message:'Source error'});
    await new Promise(r=>setTimeout(r,1700));
    A.Android.receive({event:'error',generation:last('player.prepare').args.generation,code:1,message:'Source error'});
    await new Promise(r=>setTimeout(r,1700));
    A.Android.receive({event:'error',generation:last('player.prepare').args.generation,code:1,message:'Source error'});
    await tick();
    check('exhausted retries leave the controller in the error state', () => assert.equal(A.Player.getState(),A.Player.STATE.ERROR));
    A.Android.receive({event:'time',generation:last('player.prepare').args.generation,state:'PAUSED',position:0,duration:0});
    A.Android.receive({event:'state',generation:last('player.prepare').args.generation,state:'PLAYING'});
    check('late native snapshots cannot erase the error surface', () => assert.equal(A.Player.getState(),A.Player.STATE.ERROR));
    console.log(checks+' Android bridge checks passed');
})().catch(e=>{ console.error(e);process.exitCode=1; }).finally(()=>{ responder=null;dom.window.close(); });
