package tv.marea.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.LayoutInflater;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.ui.PlayerView;
import androidx.media3.ui.SubtitleView;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@UnstableApi
public final class MainActivity extends Activity {
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService files=Executors.newSingleThreadExecutor();
    private WebView web;
    private FrameLayout root;
    private PlayerView video;
    private SubtitleView captions;
    private NativePlayback playback;
    private HttpTransport http;
    private boolean editing, ready, destroyed, pickerOpen, foreground, fatalOpen;
    private int lifecycle, portEpoch;
    private int fileRequest;
    private String exportText;
    private JSONObject lastRect;
    private static final int SAVE=41, OPEN=42;
    private static final String ENTRY=PortRules.ORIGIN+"/assets/web/index.html";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        root=new FrameLayout(this);root.setBackgroundColor(Color.BLACK);setContentView(root);
        // TextureView (ver res/layout/marea_player.xml): el video tiene que entrar
        // al framebuffer de la ventana para que el WebView transparente lo deje ver.
        video=(PlayerView) LayoutInflater.from(this).inflate(R.layout.marea_player,root,false);
        captions=new SubtitleView(this);
        root.addView(video,new FrameLayout.LayoutParams(-1,-1));root.addView(captions,new FrameLayout.LayoutParams(-1,-1));
        http=new HttpTransport(this::send);playback=new NativePlayback(this,video,captions,http,this::send);
        createWebView();
        root.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)-> { if(lastRect!=null && (r-l!=or-ol || b-t!=ob-ot)) try { rectangle(lastRect); } catch(Exception ignored) {} });
    }
    @SuppressLint("SetJavaScriptEnabled")
    private void createWebView() {
        ready=false;editing=false;
        if(playback!=null) playback.close();
        if(http!=null) http.close();
        int epoch=++portEpoch;
        HttpTransport.Sink scoped=e-> { if(epoch==portEpoch) send(e); };
        http=new HttpTransport(scoped);playback=new NativePlayback(this,video,captions,http,scoped);
        web=new WebView(this) {
            private boolean keyboardBack;
            @Override public boolean dispatchKeyEventPreIme(KeyEvent event) {
                // The IME consumes Back before Activity dispatch. Close the shared field once.
                if(event.getKeyCode()==KeyEvent.KEYCODE_BACK && (editing || keyboardBack)) {
                    if(event.getAction()==KeyEvent.ACTION_DOWN && !keyboardBack) {
                        keyboardBack=true;evaluateJavascript("App.Android.key(10009,false);",null);
                    } else if(event.getAction()==KeyEvent.ACTION_UP) keyboardBack=false;
                    return true;
                }
                return super.dispatchKeyEventPreIme(event);
            }
        };web.setBackgroundColor(Color.TRANSPARENT);
        root.addView(web,new FrameLayout.LayoutParams(-1,-1));
        WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMediaPlaybackRequiresUserGesture(true);s.setTextZoom(100);s.setUseWideViewPort(true);s.setLoadWithOverviewMode(true);
        // Normalize the shared 1920x1080 logical layout to the physical panel (scale = panelWidth/1920).
        // Overview mode alone does not shrink a meta-width page on panels smaller than 1920.
        // Ceiling: computed at create; a runtime panel change recreates the Activity.
        int panelWidth=getResources().getDisplayMetrics().widthPixels;
        web.setInitialScale(Math.max(10,Math.min(400,Math.round(panelWidth*100f/1920f))));
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        WebViewAssetLoader loader=new WebViewAssetLoader.Builder().addPathHandler("/assets/",new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest request) { return !ENTRY.equals(request.getUrl().toString()); }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest request) {
                Uri uri=request.getUrl();
                if(!"GET".equals(request.getMethod())) return denied();
                if(uri.toString().startsWith(PortRules.ORIGIN+"/body?")) {
                    byte[] body=http.takeBody(uri.getQueryParameter("t"));
                    if(body==null) return denied();
                    return new WebResourceResponse("application/json","UTF-8",new ByteArrayInputStream(body));
                }
                if(uri.toString().startsWith(PortRules.ORIGIN+"/art?")) {
                    try {
                        HttpTransport.Result image=http.artwork(uri.getQueryParameter("url"));
                        if(image.status!=200 || !image.type.toLowerCase(java.util.Locale.ROOT).startsWith("image/")) return denied();
                        return new WebResourceResponse(image.type.split(";")[0],null,new ByteArrayInputStream(image.body));
                    } catch(Exception e) { return denied(); }
                }
                WebResourceResponse asset=loader.shouldInterceptRequest(uri);
                return asset!=null ? asset : denied();
            }
            @Override public void onReceivedError(WebView v,WebResourceRequest r,android.webkit.WebResourceError e) { if(r.isForMainFrame()) fatal(); }
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail) {
                ready=false;playback.release();root.removeView(v);v.destroy();web=null;fatal();return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(android.webkit.PermissionRequest request) { request.deny(); }
            @Override public boolean onCreateWindow(WebView view,boolean dialog,boolean gesture,android.os.Message msg) { return false; }
        });
        if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web,"MareaNative",Collections.singleton(PortRules.ORIGIN),
                    (view,message,origin,isMain,reply)-> { if(isMain && PortRules.ORIGIN.equals(origin.toString())) accept(message.getData()); });
        } else {
            // Only packaged assets can load; CSP disables frames and external scripts.
            web.addJavascriptInterface(new Object() {
                @JavascriptInterface public void postMessage(String json) { main.post(()->accept(json)); }
            },"MareaNative");
        }
        web.loadUrl(ENTRY);web.requestFocus();
    }
    private WebResourceResponse denied() { return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0])); }
    private void fatal() {
        if(destroyed || isFinishing() || fatalOpen) return;
        fatalOpen=true;ready=false;playback.release();
        new AlertDialog.Builder(this).setTitle("Marea TV se detuvo")
                .setMessage("Tus cuentas siguen guardadas. Podés volver a abrir la app.")
                .setPositiveButton("Volver a abrir",(d,w)-> { fatalOpen=false; if(web!=null) { root.removeView(web);web.destroy();web=null; } createWebView(); })
                .setNegativeButton("Salir",(d,w)->finish()).setCancelable(false).show();
    }
    private void accept(String json) {
        if(destroyed || json==null || json.length()>PortRules.TEXT_LIMIT+65536) return;
        int id=0;
        try {
            JSONObject m=new JSONObject(json);id=m.optInt("id");String op=m.getString("op");JSONObject a=m.optJSONObject("args");if(a==null) a=new JSONObject();
            PortRules.validate(op,a,id);
            switch(op) {
                case "hello": ready=true;result(id,info());return;
                case "network.configure": http.configure(a.getJSONArray("roots"));break;
                case "http": http.request(id,a);return;
                case "http.abort": http.abort(a.getInt("id"));break;
                case "editing": editing=a.getBoolean("editing");
                    InputMethodManager ime=(InputMethodManager)getSystemService(INPUT_METHOD_SERVICE);
                    if(editing) ime.showSoftInput(web,InputMethodManager.SHOW_IMPLICIT);else ime.hideSoftInputFromWindow(web.getWindowToken(),0);break;
                case "rectangle": lastRect=a;rectangle(a);break;
                case "session.reply": playback.sessionReply(a);break;
                case "backup.copy":
                    android.content.ClipboardManager clipboard=(android.content.ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
                    android.content.ClipData clip=android.content.ClipData.newPlainText("Marea TV respaldo",a.getString("text"));
                    if(android.os.Build.VERSION.SDK_INT>=33) { android.os.PersistableBundle extra=new android.os.PersistableBundle();extra.putBoolean("android.content.extra.IS_SENSITIVE",true);clip.getDescription().setExtras(extra); }
                    clipboard.setPrimaryClip(clip);break;
                case "exit": playback.release();finish();break;
                case "backup.save": openDocument(id,SAVE,a.getString("text"));return;
                case "backup.open": openDocument(id,OPEN,null);return;
                default:
                    if(!op.startsWith("player.")) throw new IllegalArgumentException("Unknown command");
                    if((op.equals("player.prepare") || op.equals("player.play")) && !foreground && !pickerOpen) { fail(id,"ABORTED","La app está en segundo plano.");return; }
                    if(op.equals("player.prepare")) { http.require(a.getString("url")); }
                    playback.command(id,op.substring(7),a);return;
            }
            result(id,new JSONObject());
        } catch(Exception e) { fail(id,"UNSUPPORTED","No se pudo completar esta acción."); }
    }
    private JSONObject info() throws Exception {
        android.content.pm.PackageInfo w=WebViewCompat.getCurrentWebViewPackage(this);
        return new JSONObject().put("model",android.os.Build.MODEL).put("android",android.os.Build.VERSION.RELEASE)
                .put("sdk",android.os.Build.VERSION.SDK_INT).put("webview",w==null?"-":w.versionName)
                .put("width",root.getWidth()).put("height",root.getHeight());
    }
    private void rectangle(JSONObject a) throws Exception {
        int[] r=PortRules.rect(a.getDouble("x"),a.getDouble("y"),a.getDouble("w"),a.getDouble("h"),a.getDouble("vw"),a.getDouble("vh"),root.getWidth(),root.getHeight());
        layoutRectangle(video,r);
        layoutRectangle(captions,r);
    }
    private static void layoutRectangle(View view,int[] r) {
        FrameLayout.LayoutParams current=(FrameLayout.LayoutParams)view.getLayoutParams();
        // Identical geometry must not request another layout during a layout pass.
        if(current.width==r[2] && current.height==r[3] && current.leftMargin==r[0] && current.topMargin==r[1]) return;
        FrameLayout.LayoutParams next=new FrameLayout.LayoutParams(r[2],r[3]);
        next.leftMargin=r[0];next.topMargin=r[1];view.setLayoutParams(next);
    }
    void send(JSONObject event) {
        WebView target=web;
        main.post(()-> { if(!destroyed && target!=null && target==web) target.evaluateJavascript("window.App&&App.Android&&App.Android.receive("+event.toString()+");",null); });
    }
    private void result(int id,JSONObject value) { if(id<=0) return;try { send(new JSONObject().put("id",id).put("result",value)); } catch(Exception ignored) {} }
    private void fail(int id,String code,String detail) { try { send(new JSONObject().put("id",id).put("error",new JSONObject().put("code",code).put("detail",detail))); } catch(Exception ignored) {} }
    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        int code=PortRules.key(event.getKeyCode());
        if(!ready || code==0 || web==null) return super.dispatchKeyEvent(event);
        if(editing && code!=10009) return super.dispatchKeyEvent(event);
        if(event.getAction()==KeyEvent.ACTION_DOWN) web.evaluateJavascript("App.Android.key("+code+","+(event.getRepeatCount()>0)+");",null);
        return true;
    }
    @Override public void onBackPressed() { if(ready && web!=null) web.evaluateJavascript("App.Android.key(10009,false);",null);else super.onBackPressed(); }
    private void openDocument(int id,int action,String text) {
        if(fileRequest!=0) { fail(id,"STORAGE","Ya hay una copia abierta.");return; }
        Intent intent=new Intent(action==SAVE?Intent.ACTION_CREATE_DOCUMENT:Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(action==SAVE?"application/json":"*/*");
        if(action==SAVE) intent.putExtra(Intent.EXTRA_TITLE,"marea-tv-respaldo.json");
        if(intent.resolveActivity(getPackageManager())==null) { fail(id,"UNSUPPORTED","Este TV no tiene un selector de archivos.");return; }
        fileRequest=id;exportText=text;pickerOpen=true;
        try { startActivityForResult(intent,action); }
        catch(Exception e) { fileRequest=0;exportText=null;pickerOpen=false;fail(id,"UNSUPPORTED","Este TV no pudo abrir el selector de archivos."); }
    }
    @Override protected void onActivityResult(int action,int code,Intent data) {
        super.onActivityResult(action,code,data);
        if(action!=SAVE && action!=OPEN) return;
        int id=fileRequest;String text=exportText;fileRequest=0;exportText=null;pickerOpen=false;
        if(code!=RESULT_OK || data==null || data.getData()==null) { fail(id,"ABORTED","Cancelaste la copia.");return; }
        Uri uri=data.getData();files.execute(()-> {
            try {
                JSONObject value=new JSONObject().put("label","Archivo elegido").put("path",uri.toString());
                if(action==SAVE) {
                    byte[] bytes=text.getBytes(StandardCharsets.UTF_8);if(bytes.length>PortRules.TEXT_LIMIT) throw new java.io.IOException("Too large");
                    try(OutputStream out=getContentResolver().openOutputStream(uri,"wt")) { if(out==null) throw new java.io.IOException();out.write(bytes); }
                    value.put("bytes",bytes.length);
                } else {
                    ByteArrayOutputStream out=new ByteArrayOutputStream();
                    try(InputStream in=getContentResolver().openInputStream(uri)) {
                        if(in==null) throw new java.io.IOException();byte[] buf=new byte[8192];int n;
                        while((n=in.read(buf))>=0) { if(out.size()+n>PortRules.TEXT_LIMIT) throw new java.io.IOException();out.write(buf,0,n); }
                    }
                    value.put("text",out.toString("UTF-8"));
                }
                result(id,value);
            } catch(Exception e) { fail(id,"STORAGE","No se pudo leer o guardar la copia. Revisá el archivo y el espacio disponible."); }
        });
    }
    @Override protected void onStart() {
        super.onStart();foreground=true;
        int token=++lifecycle;
        if(ready && web!=null) web.evaluateJavascript("App.Android.foreground("+token+").catch(function(){});",null);
    }
    @Override protected void onStop() {
        super.onStop();foreground=false;
        if(pickerOpen) return;
        int token=++lifecycle;
        JSONObject snapshot=playback.suspend(); // Audio stops before asynchronous WebView work.
        if(web!=null && ready) {
            web.evaluateJavascript("App.Android.background("+snapshot+","+token+");", value-> {
                if(!destroyed && lifecycle==token && !foreground) playback.release();
            });
            // Renderer hangs cannot leave a decoder/audio-focus resource orphaned.
            main.postDelayed(()-> { if(!destroyed && lifecycle==token && !foreground) playback.release(); },500);
        } else playback.release();
    }
    @Override protected void onDestroy() {
        destroyed=true;main.removeCallbacksAndMessages(null);playback.close();http.close();files.shutdownNow();
        if(web!=null) { root.removeView(web);web.destroy();web=null; }
        super.onDestroy();
    }
}
