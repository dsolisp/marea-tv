package tv.marea.app;

import android.os.Handler;
import android.os.Looper;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.common.SimpleBasePlayer;
import androidx.media3.common.util.UnstableApi;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.SettableFuture;
import org.json.JSONObject;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.function.IntSupplier;
import java.util.function.Supplier;

/** A URI-free session facade. The shared controller owns every playback action. */
@UnstableApi
final class SharedSessionPlayer extends SimpleBasePlayer {
    private final Supplier<? extends Player> source;
    private final IntSupplier generation;
    private final HttpTransport.Sink sink;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<Integer, Pending> pending = new HashMap<>();
    private int sequence;
    private static final class Pending {
        final int generation;
        final SettableFuture<Void> future = SettableFuture.create();
        Pending(int generation) { this.generation = generation; }
    }
    SharedSessionPlayer(Supplier<? extends Player> source, IntSupplier generation, HttpTransport.Sink sink) {
        super(Looper.getMainLooper()); this.source = source; this.generation = generation; this.sink = sink;
    }
    @Override protected State getState() {
        Player p = source.get();
        Player.Commands.Builder commands = new Player.Commands.Builder().addAll(
                Player.COMMAND_GET_TIMELINE, Player.COMMAND_GET_CURRENT_MEDIA_ITEM);
        State.Builder state = new State.Builder();
        if (p == null) return state.setAvailableCommands(commands.build()).build();
        commands.addAll(Player.COMMAND_PLAY_PAUSE, Player.COMMAND_STOP,
                Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_PREVIOUS);
        if (p.isCurrentMediaItemSeekable()) commands.addAll(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM,
                Player.COMMAND_SEEK_BACK, Player.COMMAND_SEEK_FORWARD);
        // A controller never receives provider addresses, credentials, or arbitrary playlist setters.
        MediaItem item = new MediaItem.Builder().setMediaId("marea:" + generation.getAsInt())
                .setMediaMetadata(new MediaMetadata.Builder().setTitle("Marea TV").build()).build();
        MediaItemData data = new MediaItemData.Builder(generation.getAsInt()).setMediaItem(item)
                .setIsSeekable(p.isCurrentMediaItemSeekable()).setIsDynamic(p.isCurrentMediaItemDynamic())
                .setDurationUs(p.getDuration() == C.TIME_UNSET ? C.TIME_UNSET : Math.max(0, p.getDuration()) * 1000).build();
        return state.setAvailableCommands(commands.build()).setPlaylist(Collections.singletonList(data))
                .setCurrentMediaItemIndex(0).setPlaybackState(p.getPlaybackState())
                .setPlayWhenReady(p.getPlayWhenReady(), Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST)
                .setPlaybackSuppressionReason(p.getPlaybackSuppressionReason()).setPlayerError(p.getPlayerError())
                .setContentPositionMs(Math.max(0, p.getCurrentPosition()))
                .setContentBufferedPositionMs(() -> Math.max(0, p.getBufferedPosition()))
                .setTotalBufferedDurationMs(() -> Math.max(0, p.getTotalBufferedDuration()))
                .setSeekBackIncrementMs(10000).setSeekForwardIncrementMs(10000).build();
    }
    void refresh() { invalidateState(); }
    private ListenableFuture<?> action(String name, long position) {
        if (source.get() == null || pending.size() >= 16)
            return Futures.immediateFailedFuture(new IllegalStateException("Playback unavailable"));
        int id = ++sequence;
        Pending job = new Pending(generation.getAsInt()); pending.put(id, job);
        try {
            sink.send(new JSONObject().put("event", "media").put("generation", job.generation)
                    .put("request", id).put("action", name).put("position", position));
        } catch (Exception e) { pending.remove(id); job.future.setException(e); }
        main.postDelayed(() -> {
            if (pending.remove(id, job)) job.future.setException(new IllegalStateException("Shared action timed out"));
        }, 40000);
        return job.future;
    }
    void reply(int id, int gen, boolean ok) {
        Pending job = pending.get(id);
        if (job == null || job.generation != gen) return;
        pending.remove(id);
        if (ok) job.future.set(null);
        else job.future.setException(new IllegalStateException("Shared action declined"));
        refresh();
    }
    @Override protected ListenableFuture<?> handleSetPlayWhenReady(boolean play) { return action(play ? "play" : "pause", 0); }
    @Override protected ListenableFuture<?> handleStop() { return action("stop", 0); }
    @Override protected ListenableFuture<?> handleSeek(int index, long position, int command) {
        if (command == Player.COMMAND_SEEK_TO_NEXT) return action("next", 0);
        if (command == Player.COMMAND_SEEK_TO_PREVIOUS) return action("previous", 0);
        return action("seek", Math.max(0, position));
    }
    @Override protected ListenableFuture<?> handleRelease() {
        main.removeCallbacksAndMessages(null);
        for (Pending job : pending.values()) job.future.setException(new IllegalStateException("Session closed"));
        pending.clear();
        return Futures.immediateVoidFuture();
    }
}
