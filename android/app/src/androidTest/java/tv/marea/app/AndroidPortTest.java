package tv.marea.app;

import android.webkit.WebView;
import androidx.lifecycle.Lifecycle;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.MediaController;
import androidx.media3.session.MediaSession;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.google.common.util.concurrent.ListenableFuture;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import okio.Buffer;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.Assert.*;

/** Run on a disposable Android TV/emulator with no saved accounts. Never clears user data. */
@UnstableApi
@RunWith(AndroidJUnit4.class)
public final class AndroidPortTest {
    private ActivityScenario<MainActivity> scenario;
    private MockWebServer provider;
    private byte[] fixture;
    @Before public void start() throws Exception {
        try (InputStream in = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("synthetic.mkv")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(); byte[] buffer = new byte[8192]; int n;
            while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
            fixture = out.toByteArray();
        }
        provider = new MockWebServer();
        provider.setDispatcher(new Dispatcher() {
            @Override public MockResponse dispatch(RecordedRequest request) {
                String path = request.getPath();
                if (path != null && path.startsWith("/redirect")) return new MockResponse().setResponseCode(302).addHeader("Location", "/fixture.mkv");
                if (path != null && path.startsWith("/http-test")) return new MockResponse().setHeader("Content-Type", "text/plain").setBody("synthetic progress");
                if (path == null || !path.startsWith("/fixture.mkv")) return new MockResponse().setResponseCode(404);
                int start = 0, end = fixture.length - 1; String range = request.getHeader("Range");
                if (range != null && range.startsWith("bytes=")) {
                    String[] parts = range.substring(6).split("-", -1); start = Integer.parseInt(parts[0]);
                    if (parts.length > 1 && !parts[1].isEmpty()) end = Math.min(end, Integer.parseInt(parts[1]));
                }
                if (start > end) return new MockResponse().setResponseCode(416);
                MockResponse response = new MockResponse().setHeader("Content-Type", "video/x-matroska")
                        .setHeader("Accept-Ranges", "bytes").setBody(new Buffer().write(Arrays.copyOfRange(fixture, start, end + 1)));
                if (range != null) response.setResponseCode(206).addHeader("Content-Range", "bytes " + start + "-" + end + "/" + fixture.length);
                return response;
            }
        });
        provider.start(); scenario = ActivityScenario.launch(MainActivity.class);
        // Keep only this test Activity awake; no persistent TV setting is changed.
        scenario.onActivity(activity -> activity.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON));
        long foregroundDeadline = android.os.SystemClock.elapsedRealtime() + 10000;
        boolean[] foreground = {false};
        while (!foreground[0] && android.os.SystemClock.elapsedRealtime() < foregroundDeadline) {
            scenario.onActivity(activity -> { try { foreground[0] = (boolean) field(activity, "foreground") && activity.hasWindowFocus(); }
                catch (Exception e) { throw new AssertionError(e); } });
            android.os.SystemClock.sleep(25);
        }
        assertTrue("Wake the TV and close its screensaver before running instrumentation", foreground[0]);
        await("window.App && App.Router && App.Router.current() !== null", 30000);
        assertEquals("Instrumentation requires an empty test installation. Existing accounts are never erased.", "0", js("App.Profiles.list().length"));
        js("App.Xtream.configure({host:" + JSONObject.quote(provider.url("/").toString()) + ",username:'synthetic',password:'synthetic'})");
        statement("App.Content.streamUrl = function(){return " + JSONObject.quote(provider.url("/fixture.mkv").toString()) + ";}");
    }
    @After public void stop() throws Exception {
        if (scenario != null) {
            try { statement("App.Player.stop();App.History.remove('movie:android-test');App.Storage.remove('android.test.marker')"); }
            finally { scenario.close(); }
        }
        if (provider != null) provider.shutdown();
    }
    private static Object field(Object object, String name) throws Exception {
        Field f = object.getClass().getDeclaredField(name); f.setAccessible(true); return f.get(object);
    }
    private String js(String source) throws Exception {
        CountDownLatch done = new CountDownLatch(1); AtomicReference<String> value = new AtomicReference<>();
        scenario.onActivity(activity -> {
            try { ((WebView) field(activity, "web")).evaluateJavascript("String((function(){return (" + source + ");})())", result -> { value.set(result); done.countDown(); }); }
            catch (Exception e) { throw new AssertionError(e); }
        });
        assertTrue("WebView evaluation must settle", done.await(10, TimeUnit.SECONDS));
        Object decoded = new JSONTokener(value.get()).nextValue(); return String.valueOf(decoded);
    }
    private void statement(String source) throws Exception {
        js("(function(){" + source + ";return true;})()");
    }
    private void await(String condition, long timeout) throws Exception {
        long deadline = android.os.SystemClock.elapsedRealtime() + timeout;
        while (android.os.SystemClock.elapsedRealtime() < deadline) {
            if ("true".equals(js(condition))) return;
            android.os.SystemClock.sleep(25); // Bounded condition polling, never a correctness assumption.
        }
        fail("Condition did not become true: " + condition + " | " + js("JSON.stringify({state:App.Player.getState(),error:App.Player.getLastError(),result:window.__playDone,origin:location.origin," +
                "nav:(function(){var n=App.Nav.get();return n?(n.className+'|'+(n.__field?n.__field.name:'')+'|'+(n.getAttribute('data-nav-down')||'')):'null';})()," +
                "keys:window.__keys||[],scope:!!App.Nav.getScope(),cand:(App.Nav.getScope()||document.getElementById('app')).querySelectorAll('[data-focusable]').length," +
                "hrect:(function(){var r=document.querySelector('input[name=host]').closest('.field__box').getBoundingClientRect();return [r.left,r.top,r.width,r.height].join(',');})()," +
                "urect:(function(){var r=document.querySelector('input[name=username]').closest('.field__box').getBoundingClientRect();return [r.left,r.top,r.width,r.height].join(',');})()," +
                "uvis:(function(){var u=document.querySelector('input[name=username]').closest('.field__box');return !!(u.offsetWidth||u.offsetHeight||u.getClientRects().length);})()," +
                "move:(function(){var r=App.Nav.move('down');var a=App.Nav.get();return r+'|'+(a&&a.__field?a.__field.name:'?');})()," +
                "modal:App.UI.Modal.isOpen(),editing:App.UI.Field.isEditing(),active:document.activeElement?(document.activeElement.tagName+'.'+(document.activeElement.name||document.activeElement.className)):'none'})"));
    }
    private void play(boolean paused, int start) throws Exception {
        statement("window.__playDone=false; App.Player.play({key:'movie:android-test',id:'android-test',type:'movie',name:'Synthetic MKV',containerExtension:'mkv'}," +
                "{resume:false,startMs:" + start + ",androidPaused:" + paused + "}).then(function(ok){window.__playDone=ok;},function(e){window.__playDone=String(e);})");
        await("window.__playDone === true", 35000);
    }
    /** Both halves of the promise: the video layer asked for the screen, and the window
     *  actually carries the flag. ViewRootImpl applies it on the next traversal. */
    private boolean screenHeld() {
        boolean[] held = {false};
        scenario.onActivity(activity -> {
            try {
                android.view.View video = (android.view.View) field(activity, "video");
                int flags = activity.getWindow().getAttributes().flags;
                held[0] = video.getKeepScreenOn()
                        && (flags & android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0;
            } catch (Exception e) { throw new AssertionError(e); }
        });
        return held[0];
    }
    private void awaitScreenHeld(boolean expected) throws Exception {
        long deadline = android.os.SystemClock.elapsedRealtime() + 10000;
        while (screenHeld() != expected && android.os.SystemClock.elapsedRealtime() < deadline) {
            android.os.SystemClock.sleep(50); // Bounded wait for the window flag, never an assumption.
        }
        assertEquals(expected, screenHeld());
    }
    @Test public void nativeRemoteOkBackAndModalFollowSharedPriorityChain() throws Exception {
        await("!App.Splash.visible()",10000);
        assertEquals("login",js("App.Router.current()"));
        assertEquals("true",js("document.querySelector('.login__aside').textContent.indexOf('SmartThings')<0 && document.querySelector('.login__aside').textContent.indexOf('cuentas.txt')<0"));
        statement("App.Nav.focus(document.querySelector('input[name=host]').closest('.field__box'))");
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_CENTER);
        await("App.UI.Field.isEditing() && document.activeElement.name==='host'",10000);
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK);
        await("!App.UI.Field.isEditing()",10000);
        long keyboardDeadline=android.os.SystemClock.elapsedRealtime()+10000;
        boolean[] keyboardClosed={false};
        while(!keyboardClosed[0] && android.os.SystemClock.elapsedRealtime()<keyboardDeadline) {
            scenario.onActivity(activity -> {
                try {
                    android.view.View root=(android.view.View)field(activity,"root");
                    keyboardClosed[0]=!(boolean)field(activity,"editing") &&
                            (android.os.Build.VERSION.SDK_INT<30 || (root.getRootWindowInsets()!=null &&
                            !root.getRootWindowInsets().isVisible(android.view.WindowInsets.Type.ime())));
                } catch(Exception e) { throw new AssertionError(e); }
            });
            android.os.SystemClock.sleep(25);
        }
        assertTrue("Native edit acknowledgment and IME dismissal must settle",keyboardClosed[0]);
        assertEquals("login",js("App.Router.current()"));
        statement("window.__keys=[];document.addEventListener('keydown',function(e){window.__keys.push(e.keyCode);},true)");
        // The dismissing IME can swallow the first navigation key on slow boards.
        // Resend like a user would; every delivered tap must move exactly one row.
        boolean moved=false;
        for(int attempt=0; attempt<6 && !moved; attempt++) {
            InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_DOWN);
            long deadline=android.os.SystemClock.elapsedRealtime()+1500;
            while(!moved && android.os.SystemClock.elapsedRealtime()<deadline) {
                moved="true".equals(js("!!(App.Nav.get()&&App.Nav.get().__field&&App.Nav.get().__field.name==='username')"));
                if(!moved) android.os.SystemClock.sleep(50);
            }
        }
        assertTrue("DOWN after the keyboard must reach the username field",moved);
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_DOWN);
        await("App.Nav.get().__field && App.Nav.get().__field.name==='password'",5000);
        statement("App.Nav.focus(document.querySelector('.login__actions button:last-child'))");
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_CENTER);
        await("App.UI.Modal.isOpen()",10000);
        assertEquals("true",js("document.querySelector('.modal').textContent.indexOf('SmartThings')<0"));
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK);
        await("!App.UI.Modal.isOpen()",10000);
        assertEquals("login",js("App.Router.current()"));
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK);
        await("App.UI.Modal.isOpen()",10000);
        assertEquals("true",js("document.querySelector('.modal').textContent.indexOf('Se cerrará Marea TV')>=0"));
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK);
        await("!App.UI.Modal.isOpen()",10000);
        assertEquals("login",js("App.Router.current()"));
    }
    @Test public void packagedStartupAndNativeHttpKeepOriginProgressAndStatus() throws Exception {
        assertEquals("true", js("location.origin === 'https://appassets.androidplatform.net' && App.Player.engineName() === 'android'"));
        statement("window.__httpDone=false;window.__bytes=0;App.Http.request(" + JSONObject.quote(provider.url("/http-test").toString()) +
                ",{retries:0,onProgress:function(n){window.__bytes=n;}}).then(function(r){window.__status=r.status;window.__httpDone=true;})");
        await("window.__httpDone", 10000);
        assertEquals("true", js("window.__status===200 && window.__bytes>0"));
    }
    @Test public void repeatedVideoGeometryDoesNotRequestAnotherLayout() {
        scenario.onActivity(activity -> {
            try {
                java.lang.reflect.Method rectangle=MainActivity.class.getDeclaredMethod("rectangle",JSONObject.class);
                rectangle.setAccessible(true);
                android.view.View video=(android.view.View)field(activity,"video");
                android.view.View captions=(android.view.View)field(activity,"captions");
                android.view.View root=(android.view.View)field(activity,"root");
                JSONObject rect=new JSONObject().put("x",100).put("y",50).put("w",600).put("h",300).put("vw",960).put("vh",540);
                rectangle.invoke(activity,rect);
                android.widget.FrameLayout.LayoutParams vp=(android.widget.FrameLayout.LayoutParams)video.getLayoutParams();
                android.view.ViewGroup.LayoutParams sp=captions.getLayoutParams();
                assertEquals(Math.round(600*root.getWidth()/960f),vp.width);
                assertEquals(Math.round(100*root.getWidth()/960f),vp.leftMargin);
                for(int i=0;i<20;i++) rectangle.invoke(activity,rect);
                assertSame("Unchanged video geometry must preserve LayoutParams",vp,video.getLayoutParams());
                assertSame("Unchanged subtitle geometry must preserve LayoutParams",sp,captions.getLayoutParams());
                rect.put("w",400);rectangle.invoke(activity,rect);
                assertNotSame(vp,video.getLayoutParams());
                assertEquals(Math.round(400*root.getWidth()/960f),video.getLayoutParams().width);
            } catch(Exception e) { throw new AssertionError(e); }
        });
    }
    @Test public void mkvReadyTracksPausedSeekAndResumeAreNative() throws Exception {
        play(true, 5000);
        assertEquals("paused", js("App.Player.getState()"));
        // The root element must go transparent too: the native surface is behind the
        // page, so an opaque <html> background hides the picture while audio plays.
        assertEquals("true", js("App.Player.getDuration()>15000 && App.Player.getPosition()>=4500 && document.body.classList.contains('player-active') && document.documentElement.classList.contains('player-active')"));
        JSONArray tracks = new JSONArray(js("JSON.stringify(App.Player.getTracks())"));
        int audio = 0, text = 0;
        for (int i = 0; i < tracks.length(); i++) {
            JSONObject track = tracks.getJSONObject(i);
            if ("AUDIO".equals(track.getString("type"))) audio++;
            if ("TEXT".equals(track.getString("type"))) text++;
        }
        assertEquals(2, audio); assertEquals(2, text);
        statement("window.__seekDone=false;App.Player.seekTo(12000).then(function(ok){window.__seekDone=ok;})");
        await("window.__seekDone===true", 12000);
        assertEquals("true", js("App.Player.getState()==='paused' && Math.abs(App.Player.getPosition()-12000)<1500"));
        statement("App.Player.togglePause()"); await("App.Player.getPosition()>12500", 10000);
    }
    /**
     * Android TV starts its screensaver on key idle, not on a blank panel, so a live channel
     * that nobody holds gets covered by ambient mode after a few minutes. Paused or stopped
     * video must hand the idle timer back.
     */
    @Test public void playingVideoHoldsTheScreenAndIdleGivesItBack() throws Exception {
        play(true, 5000);
        awaitScreenHeld(false);
        statement("App.Player.togglePause()"); await("App.Player.getState()==='playing'", 10000);
        awaitScreenHeld(true);
        statement("App.Player.stop()"); await("App.Player.getState()==='idle'", 10000);
        awaitScreenHeld(false);
    }
    @Test public void embeddedTextTrackIsSelectedAndExplicitlyCleared() throws Exception {
        play(false, 0); await("App.Player.getTracks().length>=4 && App.Player.getPosition()>1000", 10000);
        statement("var tracks=App.Player.getTracks();var t=tracks.filter(function(t){return t.type==='TEXT' && (t.language==='spa'||t.language==='es');})[0];" +
                "window.__cue='';window.__nativeCue='';App.Android.listen(function(e){if(e.event==='subtitle'){window.__nativeCue=e.text;}});" +
                "App.Bus.on('player:subtitle',function(d){window.__cue=d.text;});App.Player.selectTrack('TEXT',t.index);App.Player.setSubtitleHidden(false)");
        await("window.__cue.indexOf('sintético')>=0 && window.__nativeCue.indexOf('sintético')>=0", 10000);
        statement("App.Player.setSubtitleHidden(true)");
        await("window.__nativeCue === ''", 10000);
    }
    @Test public void mediaSessionHasNoProviderUriAndCommandsUseSharedState() throws Exception {
        play(false, 0);
        AtomicReference<ListenableFuture<MediaController>> future = new AtomicReference<>();
        scenario.onActivity(activity -> {
            try {
                NativePlayback nativePlayer = (NativePlayback) field(activity, "playback");
                MediaSession session = (MediaSession) field(nativePlayer, "mediaSession");
                future.set(new MediaController.Builder(activity, session.getToken()).buildAsync());
            } catch (Exception e) { throw new AssertionError(e); }
        });
        MediaController controller = future.get().get(10, TimeUnit.SECONDS);
        try {
            scenario.onActivity(a -> { assertNotNull(controller.getCurrentMediaItem());assertNull(controller.getCurrentMediaItem().localConfiguration);
                assertFalse(controller.getAvailableCommands().contains(Player.COMMAND_SET_MEDIA_ITEM));controller.pause(); });
            await("App.Player.getState()==='paused'", 10000);
            scenario.onActivity(a -> controller.play()); await("App.Player.getState()==='playing'", 10000);
        } finally { scenario.onActivity(a -> controller.release()); }
    }
    @Test public void homeReopenAndActivityRecreationKeepConfirmedPositionAndDurableStorage() throws Exception {
        play(false, 0); await("App.Player.getPosition()>1500", 10000);
        statement("App.Storage.set('android.test.marker','persisted')");
        scenario.moveToState(Lifecycle.State.CREATED);
        scenario.moveToState(Lifecycle.State.RESUMED);
        await("App.Player.getItem()!==null && App.Player.getState()==='playing'", 35000);
        assertEquals("true", js("App.Player.getPosition()>1000"));
        scenario.recreate(); await("window.App && App.Router && App.Router.current()!==null", 30000);
        assertEquals("persisted", js("App.Storage.get('android.test.marker')"));
        assertEquals("true", js("App.History.list().some(function(h){return h.key==='movie:android-test' && h.position>=1;})"));
    }
}
