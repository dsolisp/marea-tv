package tv.marea.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.text.CueGroup;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Tracks;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.text.Cue;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.MediaSession;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import androidx.media3.ui.SubtitleView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;

@UnstableApi
final class NativePlayback implements AutoCloseable {
    private final Context context;
    private final PlayerView view;
    private final SubtitleView subtitles;
    private final HttpTransport.Sink sink;
    private final HttpTransport network;
    private final Handler main = new Handler(Looper.getMainLooper());
    private ExoPlayer player;
    private final SharedSessionPlayer sessionPlayer;
    private final MediaSession mediaSession;
    private boolean seekBarrier;
    private int generation, prepareId, seekId;
    private boolean textHidden = true;
    private long bandwidth;
    private final List<TrackRef> trackRefs = new ArrayList<>();
    private static final class TrackRef {
        final Tracks.Group group; final int track, type;
        TrackRef(Tracks.Group group,int track,int type) { this.group=group;this.track=track;this.type=type; }
    }
    NativePlayback(Context context, PlayerView view, SubtitleView subtitles, HttpTransport network, HttpTransport.Sink sink) {
        this.context=context; this.view=view;this.subtitles=subtitles;this.sink=sink;this.network=network;
        sessionPlayer = new SharedSessionPlayer(() -> player, () -> generation, sink);
        mediaSession = new MediaSession.Builder(context, sessionPlayer).build();
        view.setUseController(false); view.setFocusable(false); view.setKeepContentOnPlayerReset(false);
        // The DOM owns text captions; this layer draws bitmap captions only.
        if(view.getSubtitleView()!=null) view.getSubtitleView().setVisibility(View.GONE);
    }
    void prepare(int id, JSONObject args) throws Exception {
        release(); generation=args.getInt("generation"); prepareId=id; textHidden=true;
        JSONObject opts=args.optJSONObject("opts"); if(opts==null) opts=new JSONObject();
        androidx.media3.datasource.DataSource.Factory http = PolicyDataSource.factory(network,
                args.getString("url"), opts.optString("userAgent"));
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(context)
                .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
                .setEnableDecoderFallback(true);
        player = new ExoPlayer.Builder(context, renderers)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(context).setDataSourceFactory(http)).build();
        ExoPlayer session=player; int gen=generation;
        player.setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true);
        player.setHandleAudioBecomingNoisy(true);
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT,true).build());
        player.addListener(new Player.Listener() {
            @Override public void onPlaybackStateChanged(int state) {
                if(player!=session || gen!=generation) return;
                holdScreen();
                if(state==Player.STATE_READY && prepareId!=0) {
                    int pending=prepareId;prepareId=0;
                    publishTracks(); result(pending, snapshot()); event("ready");
                }
                if(state==Player.STATE_BUFFERING) event("buffering");
                if(state==Player.STATE_READY) maybeFinishSeek();
                if(state==Player.STATE_ENDED) event("complete");
                publishTime();
            }
            @Override public void onIsPlayingChanged(boolean playing) {
                if(player!=session) return;
                holdScreen();
                if(playing) event("playing");
                publishTime();
            }
            @Override public void onPlayWhenReadyChanged(boolean play, int reason) {
                if(player==session) { holdScreen(); event("state", "state", play ? "IDLE" : "PAUSED"); publishTime(); }
            }
            @Override public void onPlaybackSuppressionReasonChanged(int reason) { if(player==session) { holdScreen(); publishTime(); } }
            @Override public void onRenderedFirstFrame() { if(player==session) event("frame"); }
            @Override public void onPlayerError(PlaybackException error) {
                if(player!=session) return;
                String detail="No se pudo reproducir este formato o la emisión se cortó.";
                if(prepareId!=0) { fail(prepareId,error.getErrorCodeName(),detail);prepareId=0; }
                else event("error", "code",error.getErrorCodeName(), "message",detail);
                if(seekId!=0) { fail(seekId,"PLAYER",detail);seekId=0; }
            }
            @Override public void onTracksChanged(Tracks tracks) { if(player==session) publishTracks(); }
            @Override public void onPositionDiscontinuity(Player.PositionInfo oldPosition, Player.PositionInfo newPosition, int reason) {
                if(player==session) publishTime();
            }
            @Override public void onCues(CueGroup group) {
                if(player!=session) return;
                StringBuilder text=new StringBuilder(); List<Cue> bitmap=new ArrayList<>();
                if(!textHidden) for(Cue cue:group.cues) { if(cue.bitmap!=null) bitmap.add(cue); else if(cue.text!=null) { if(text.length()>0) text.append('\n');text.append(cue.text); } }
                subtitles.setCues(bitmap); event("subtitle","text",text.toString(),"duration",0);
            }
        });
        player.addAnalyticsListener(new androidx.media3.exoplayer.analytics.AnalyticsListener() {
            @Override public void onBandwidthEstimate(EventTime time,int elapsed,long bytes,long estimate) { if(player==session) bandwidth=estimate; }
        });
        view.setPlayer(player); view.setVisibility(View.VISIBLE);
        setMode(opts.optString("displayMode"));
        player.setMediaItem(MediaItem.fromUri(args.getString("url")), Math.max(0, opts.optLong("startMs", 0))); player.prepare();
        sessionPlayer.refresh();
        main.postDelayed(() -> { if(player==session && prepareId==id) { fail(id,"TIMEOUT","El reproductor tardó demasiado en abrir la emisión.");prepareId=0;release(); } },30000);
        main.post(tick);
    }
    private final Runnable tick=new Runnable() { @Override public void run() { if(player==null) return; publishTime();main.postDelayed(this,500); } };
    private void publishTime() {
        sessionPlayer.refresh();
        if(player==null) return;
        event("time","position",Math.max(0,player.getCurrentPosition()),"duration",Math.max(0,player.getDuration()),
                "state",player.isPlaying()?"PLAYING":player.getPlaybackSuppressionReason()!=Player.PLAYBACK_SUPPRESSION_REASON_NONE || !player.getPlayWhenReady()?"PAUSED":"IDLE", "bandwidth",bandwidth);
    }
    JSONObject snapshot() {
        JSONObject value = new JSONObject();
        try {
            if (player != null) value.put("position", Math.max(0, player.getCurrentPosition()))
                    .put("duration", Math.max(0, player.getDuration()))
                    .put("state", player.isPlaying() ? "PLAYING" : "PAUSED")
                    .put("generation", generation).put("playWhenReady", player.getPlayWhenReady());
        } catch (Exception ignored) { }
        return value;
    }
    private void maybeFinishSeek() {
        if (seekId == 0 || !seekBarrier || player == null || player.getPlaybackState() != Player.STATE_READY) return;
        int id = seekId; seekId = 0; seekBarrier = false; publishTime(); result(id, snapshot());
    }
    void sessionReply(JSONObject args) throws Exception { sessionPlayer.reply(args.getInt("request"), args.getInt("generation"), args.getBoolean("ok")); }
    JSONObject suspend() { JSONObject saved = snapshot(); if (player != null) player.pause(); return saved; }
    private void publishTracks() {
        trackRefs.clear(); JSONArray list=new JSONArray();
        if(player==null) return;
        for(Tracks.Group g:player.getCurrentTracks().getGroups()) {
            int type=g.getType(); if(type!=C.TRACK_TYPE_AUDIO && type!=C.TRACK_TYPE_TEXT) continue;
            for(int i=0;i<g.length;i++) {
                if(!g.isTrackSupported(i)) continue;
                Format f=g.getTrackFormat(i); int index=trackRefs.size(); trackRefs.add(new TrackRef(g,i,type));
                try { list.put(new JSONObject().put("index",index).put("type",type==C.TRACK_TYPE_AUDIO?"AUDIO":"TEXT")
                        .put("language",f.language==null?"":f.language).put("label",f.label==null?"":f.label).put("selected",g.isTrackSelected(i))); }
                catch(Exception ignored) { /* Primitive JSON values. */ }
            }
        }
        event("tracks","tracks",list);
    }
    void command(int id, String command, JSONObject args) throws Exception {
        if(command.equals("prepare")) { prepare(id,args); return; }
        if(args.optInt("generation")!=generation) { fail(id,"ABORTED","Se cambió de contenido"); return; }
        switch(command) {
            case "play": if(player!=null) player.play(); break;
            case "pause": if(player!=null) player.pause(); break;
            case "stop": release(); break;
            case "seek":
                if(player==null || !player.isCurrentMediaItemSeekable()) { fail(id,"PLAYER","Este contenido no permite adelantar ni retroceder.");return; }
                if(seekId!=0) fail(seekId,"ABORTED","Sustituido por otro salto");
                seekId=id; seekBarrier=false; ExoPlayer seekPlayer=player; long target=Math.max(0,args.getLong("ms"));
                if(player.getDuration()>0) target=Math.min(target,Math.max(0,player.getDuration()-500));
                player.seekTo(target);
                // A playback-thread barrier runs after the seek has been processed, not after accepting its target.
                player.createMessage((type, payload) -> main.post(() -> {
                    if (player == seekPlayer && seekId == id) { seekBarrier = true; maybeFinishSeek(); }
                })).send();
                main.postDelayed(() -> { if(seekId==id) { fail(id,"TIMEOUT","El salto no terminó.");seekId=0; } },10000); return;
            case "track":
                int index=args.getInt("index"); if(index<0 || index>=trackRefs.size()) throw new IllegalArgumentException("Invalid track");
                TrackRef ref=trackRefs.get(index);
                if(!args.getString("type").equals(ref.type==C.TRACK_TYPE_AUDIO?"AUDIO":"TEXT")) throw new IllegalArgumentException("Invalid track type");
                if(player==null) throw new IllegalArgumentException("Player unavailable");
                player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                        .setTrackTypeDisabled(ref.type,false).setOverrideForType(new TrackSelectionOverride(ref.group.getMediaTrackGroup(),ref.track)).build());
                break;
            case "subtitle":
                textHidden=args.getBoolean("hidden"); if(player!=null) player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT,textHidden).build());
                if(textHidden) { subtitles.setCues(java.util.Collections.emptyList());event("subtitle","text","","duration",0); } break;
            case "mode": setMode(args.getString("mode")); break;
            default: throw new IllegalArgumentException("Unknown player command");
        }
        result(id,new JSONObject());
    }
    /* El salvapantallas de Android TV se dispara por tiempo sin teclas, no por
       falta de imagen: si ninguna ventana sujeta la pantalla, el ambient de la
       Chromecast tapa un canal en vivo a los pocos minutos. Se sujeta mientras
       el usuario quiere emisión y el reproductor sigue vivo (ni IDLE ni audio
       suprimido); en pausa, al terminar o con el canal caído vuelve a mandar el
       salvapantallas. La bandera la pone el View adjunto, no la Activity, para
       que desaparezca con la capa de video. */
    private void holdScreen() {
        ExoPlayer current=player;
        boolean watching=current!=null && current.getPlayWhenReady() && current.getPlaybackState()!=Player.STATE_IDLE
                && current.getPlaybackSuppressionReason()==Player.PLAYBACK_SUPPRESSION_REASON_NONE;
        view.setKeepScreenOn(watching);
    }
    private void setMode(String mode) { view.setResizeMode("PLAYER_DISPLAY_MODE_FULL_SCREEN".equals(mode)?AspectRatioFrameLayout.RESIZE_MODE_FILL:AspectRatioFrameLayout.RESIZE_MODE_FIT); }
    private void event(String name,Object... values) {
        try { JSONObject e=new JSONObject().put("event",name).put("generation",generation); for(int i=0;i<values.length;i+=2) e.put((String)values[i],values[i+1]);sink.send(e); }
        catch(Exception ignored) { /* Primitive JSON values. */ }
    }
    private void result(int id,JSONObject result) { if(id<=0) return;try { sink.send(new JSONObject().put("id",id).put("result",result)); } catch(Exception ignored) {} }
    private void fail(int id,String code,String detail) { try { sink.send(new JSONObject().put("id",id).put("error",new JSONObject().put("code",code).put("detail",detail))); } catch(Exception ignored) {} }
    void release() {
        main.removeCallbacks(tick);
        if(prepareId!=0) { fail(prepareId,"ABORTED","Se cambió de contenido");prepareId=0; }
        if(seekId!=0) { fail(seekId,"ABORTED","Se cambió de contenido");seekId=0; }
        if(player!=null) { view.setPlayer(null);player.release();player=null; }
        trackRefs.clear(); bandwidth=0;subtitles.setCues(java.util.Collections.emptyList());view.setVisibility(View.GONE);sessionPlayer.refresh();holdScreen();
    }
    @Override public void close() { release(); mediaSession.release(); sessionPlayer.release(); main.removeCallbacksAndMessages(null); }
}
