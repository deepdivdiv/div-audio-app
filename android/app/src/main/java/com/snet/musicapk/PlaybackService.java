package com.snet.musicapk;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.CommandButton;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionResult;
import com.google.common.collect.ImmutableList;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import java.util.ArrayList;
import java.util.List;

/** 백그라운드 재생, 알림바, 잠금화면, 블루투스 버튼을 담당한다. */
public class PlaybackService extends MediaSessionService {

    /** 화면에서 고른 배속. DefaultAudioSink가 8배로 잘라내는 값을 SpeedChain이 되살릴 때 쓴다. */
    static volatile float requestedSpeed = 1f;

    /** 취침 시간이 이만큼 남으면 소리를 서서히 줄인다. */
    static final long SLEEP_FADE_MS = 15000;
    private static final long SAVE_INTERVAL_MS = 2000;

    /** 같은 프로세스의 플러그인이 취침 타이머와 위치 저장을 부르는 통로. */
    static volatile PlaybackService instance;
    /** 재생 중인 목록의 폴더. 곡 위치를 폴더별 마지막 곡과 함께 저장할 때 쓴다. */
    static volatile String queueFolder;
    /** 재생 중인 목록의 이름과 곡 길이. 위젯이 폴더 이름과 폴더 진행률을 보여줄 때 쓴다. */
    static volatile String queueName;
    static volatile long[] queueDurations;
    /** 한 곡만 재생: 곡이 끝나면 다음 곡으로 넘어가지 않고 멈춘다. 반복은 플레이어의 repeatMode가 맡는다. */
    static volatile boolean playOnce;
    /** 앨범아트 숨기기: 알림·잠금화면의 앨범아트도 흐리게 한다(ArtLoader). 앱 화면 없이 서비스만 켜져도 알도록 저장해 둔다. */
    static volatile boolean hideArt;

    private MediaSession session;
    private ExoPlayer exo;
    private ResumeStore resume;
    private final Handler main = new Handler(Looper.getMainLooper());
    private long sleepDeadline;
    private int widgetTick;
    private boolean sleepAtEnd;

    /** 알림창·잠금화면의 북마크 단추. */
    private static final class Mark {
        static final SessionCommand COMMAND = new SessionCommand("com.snet.musicapk.MARK", Bundle.EMPTY);
    }

    /** 누른 뒤 단추가 '추가됨' 모양으로 보이는 시간. */
    private static final long MARKED_MS = 1500;
    private final Runnable markReset = () -> showMarkButton(false);

    private final Runnable saver = new Runnable() {
        @Override
        public void run() {
            saveNow();
            logListen();
            if (++widgetTick % 5 == 0) {
                MusicWidget.updateProgress(PlaybackService.this); // 10초마다 위젯 진행률
            }
            if (exo != null && exo.isPlaying()) {
                main.postDelayed(this, SAVE_INTERVAL_MS);
            }
        }
    };

    private final Runnable sleepTick = new Runnable() {
        @Override
        public void run() {
            long left = sleepLeft();
            if (exo == null || sleepDeadline == 0) {
                return;
            }
            if (left <= 0) {
                exo.pause();
                setSleep(0, false);
                return;
            }
            exo.setVolume(sleepVolume(left));
            main.postDelayed(this, 500);
        }
    };

    private final Player.Listener listener = new Player.Listener() {
        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            logListen();
            main.removeCallbacks(saver);
            if (isPlaying) {
                main.postDelayed(saver, SAVE_INTERVAL_MS);
            } else {
                saveNow();
            }
            MusicWidget.update(PlaybackService.this);
        }

        @Override
        public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
            logListen();
            MusicWidget.update(PlaybackService.this);
        }

        @Override
        public void onPositionDiscontinuity(
            @NonNull Player.PositionInfo oldPosition,
            @NonNull Player.PositionInfo newPosition,
            int reason
        ) {
            if (reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION && oldPosition.mediaItem != null) {
                resume.clear(oldPosition.mediaItem.mediaId);
            }
            saveNow();
            if (reason == Player.DISCONTINUITY_REASON_SEEK) {
                MusicWidget.updateProgress(PlaybackService.this);
            }
        }

        @Override
        public void onPlaybackStateChanged(int state) {
            if (state == Player.STATE_ENDED) {
                saveNow();
            }
            MusicWidget.update(PlaybackService.this);
        }

        @Override
        public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
            if (reason == Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM) {
                setSleep(0, false);
            }
            MusicWidget.update(PlaybackService.this);
        }
    };

    /** 남은 시간에 따른 음량. 끝나기 직전까지 서서히 줄인다. */
    static float sleepVolume(long leftMs) {
        return leftMs >= SLEEP_FADE_MS ? 1f : Math.max(0f, (float) leftMs / SLEEP_FADE_MS);
    }

    /** 들은 시간을 재생 기록에 더한다. 화면이 꺼져 있어도 서비스가 직접 센다. */
    void logListen() {
        ListenLog.get().tick(this, exo, queueFolder, queueName);
    }

    void saveNow() {
        if (exo == null) {
            return;
        }
        MediaItem item = exo.getCurrentMediaItem();
        if (item == null) {
            return;
        }
        int next = exo.getCurrentMediaItemIndex() + 1;
        String nextUri = next < exo.getMediaItemCount() ? exo.getMediaItemAt(next).mediaId : null;
        resume.save(queueFolder, item.mediaId, exo.getCurrentPosition(), exo.getDuration(), nextUri);
    }

    /** minutes 대신 밀리초로 받는다. 0이고 endOfTrack이 아니면 끈다. */
    void setSleep(long delayMs, boolean endOfTrack) {
        main.removeCallbacks(sleepTick);
        sleepDeadline = delayMs > 0 ? SystemClock.elapsedRealtime() + delayMs : 0;
        sleepAtEnd = endOfTrack;
        if (exo != null) {
            exo.setVolume(1f);
            exo.setPauseAtEndOfMediaItems(endOfTrack || playOnce);
        }
        if (sleepDeadline != 0) {
            main.post(sleepTick);
        }
    }

    /** 한 곡만 재생을 켜고 끈 뒤 곡 끝에서 멈출지 다시 정한다. */
    void applyPlayOnce() {
        if (exo != null) {
            exo.setPauseAtEndOfMediaItems(sleepAtEnd || playOnce);
        }
    }

    // ---- 알림창·잠금화면의 북마크 단추 ----

    private static ImmutableList<CommandButton> buttons(boolean marked) {
        return ImmutableList.of(new CommandButton.Builder(marked ? CommandButton.ICON_BOOKMARK_FILLED : CommandButton.ICON_BOOKMARK_UNFILLED)
            .setCustomIconResId(marked ? R.drawable.nt_marked : R.drawable.wg_mark)
            .setDisplayName(marked ? "북마크 추가됨" : "북마크 추가")
            .setSessionCommand(Mark.COMMAND)
            .build());
    }

    private void showMarkButton(boolean marked) {
        if (session != null) {
            session.setMediaButtonPreferences(buttons(marked));
        }
    }

    private void addMark() {
        if (exo == null) {
            return;
        }
        MusicWidget.addMark(this, exo);
        MusicPlayerPlugin.marksAdded();
        main.removeCallbacks(markReset);
        showMarkButton(true);
        main.postDelayed(markReset, MARKED_MS);
    }

    private static SharedPreferences artPrefs(Context context) {
        return context.getSharedPreferences("art", MODE_PRIVATE);
    }

    /** 위젯은 서비스가 꺼져 있어도 그려지므로 저장된 값을 바로 읽는다. */
    static boolean artHidden(Context context) {
        return artPrefs(context).getBoolean("hide", false);
    }

    /** 앨범아트 숨기기를 저장하고, 떠 있는 알림·잠금화면 카드에 바로 반영한다. 메인 스레드에서만 쓴다. */
    static void setHideArt(Context context, boolean hide) {
        boolean changed = artHidden(context) != hide;
        hideArt = hide;
        if (!changed) {
            return;
        }
        artPrefs(context).edit().putBoolean("hide", hide).apply();
        PlaybackService service = instance;
        if (service != null) {
            service.refreshArt();
        }
        MusicWidget.reloadArt(context);
    }

    /**
     * 세션은 트랙 정보가 달라져야 그림을 다시 읽는다. 정보를 비교할 때 extras는 있는지 없는지만 보므로
     * 빈 extras를 넣었다 뺐다 해서 다르게 만든다. 주소가 그대로라 재생은 끊기지 않는다.
     */
    private void refreshArt() {
        MediaItem item = exo == null ? null : exo.getCurrentMediaItem();
        if (item == null) {
            return;
        }
        MediaMetadata meta = item.mediaMetadata;
        exo.replaceMediaItem(exo.getCurrentMediaItemIndex(), item.buildUpon()
            .setMediaMetadata(meta.buildUpon().setExtras(meta.extras == null ? new Bundle() : null).build())
            .build());
    }

    /** 위젯이 같은 프로세스에서 바로 조작한다. 메인 스레드에서만 쓴다. */
    @Nullable
    Player player() {
        return exo;
    }

    long sleepLeft() {
        return sleepDeadline == 0 ? 0 : Math.max(0, sleepDeadline - SystemClock.elapsedRealtime());
    }

    boolean sleepAtEnd() {
        return sleepAtEnd;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        requestedSpeed = 1f;
        hideArt = artHidden(this);
        resume = new ResumeStore(this);
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(this) {
            @Override
            protected AudioSink buildAudioSink(
                @NonNull Context context,
                boolean enableFloatOutput,
                boolean enableAudioTrackPlaybackParams
            ) {
                return new DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setAudioProcessorChain(new SpeedChain())
                    .build();
            }
        };
        exo = new ExoPlayer.Builder(this, renderers, new DefaultMediaSourceFactory(new ZipDataSource.Factory(this)))
            .setAudioAttributes(
                new AudioAttributes.Builder()
                    .setUsage(C.USAGE_MEDIA)
                    .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                    .build(),
                true
            )
            .setHandleAudioBecomingNoisy(true)
            // 화면이 꺼져도 재생과 취침 타이머가 멈추지 않게 CPU를 깨워 둔다.
            .setWakeMode(C.WAKE_MODE_LOCAL)
            .build();
        exo.addListener(listener);
        exo.setPauseAtEndOfMediaItems(playOnce);
        // 알림·퀵패널의 미디어 카드를 누르면 앱의 재생 화면을 연다.
        session = new MediaSession.Builder(this, exo)
            .setCallback(new Callback())
            .setMediaButtonPreferences(buttons(false))
            .setBitmapLoader(new ArtLoader(this))
            .setSessionActivity(MusicWidget.openPlayer(this))
            .build();
        instance = this;
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        saveNow();
        Player player = session.getPlayer();
        if (!player.getPlayWhenReady() || player.getMediaItemCount() == 0) {
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        saveNow();
        logListen();
        ListenLog.get().flush(this);
        main.removeCallbacksAndMessages(null);
        instance = null;
        exo = null;
        session.getPlayer().release();
        session.release();
        session = null;
        super.onDestroy();
        MusicWidget.update(this); // 버튼을 '앱 열기'로 바꿔 그린다.
    }

    /**
     * DefaultAudioSink는 배속을 MAX_PLAYBACK_SPEED(8배)로 제한하지만 실제 처리기(Sonic)에는 상한이 없다.
     * 잘린 값이 들어오면 요청 배속으로 바꿔 넘겨서 16배를 가능하게 한다.
     */
    static final class SpeedChain implements DefaultAudioSink.AudioProcessorChain {
        private final DefaultAudioSink.DefaultAudioProcessorChain delegate =
            new DefaultAudioSink.DefaultAudioProcessorChain(new EqProcessor());

        @NonNull
        @Override
        public AudioProcessor[] getAudioProcessors() {
            return delegate.getAudioProcessors();
        }

        @NonNull
        @Override
        public PlaybackParameters applyPlaybackParameters(@NonNull PlaybackParameters parameters) {
            float speed = parameters.speed >= DefaultAudioSink.MAX_PLAYBACK_SPEED ? requestedSpeed : parameters.speed;
            return delegate.applyPlaybackParameters(new PlaybackParameters(speed, parameters.pitch));
        }

        @Override
        public boolean applySkipSilenceEnabled(boolean skipSilenceEnabled) {
            return delegate.applySkipSilenceEnabled(skipSilenceEnabled);
        }

        @Override
        public long getMediaDuration(long playoutDuration) {
            return delegate.getMediaDuration(playoutDuration);
        }

        @Override
        public long getSkippedOutputFrameCount() {
            return delegate.getSkippedOutputFrameCount();
        }
    }

    /** 컨트롤러를 거치며 URI가 빠져도 재생되도록 mediaId(URI)에서 복원한다. */
    private class Callback implements MediaSession.Callback {
        @NonNull
        @Override
        public MediaSession.ConnectionResult onConnect(
            @NonNull MediaSession mediaSession,
            @NonNull MediaSession.ControllerInfo controller
        ) {
            return new MediaSession.ConnectionResult.AcceptedResultBuilder(mediaSession)
                .setAvailableSessionCommands(
                    MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon().add(Mark.COMMAND).build()
                )
                .build();
        }

        @NonNull
        @Override
        public ListenableFuture<SessionResult> onCustomCommand(
            @NonNull MediaSession mediaSession,
            @NonNull MediaSession.ControllerInfo controller,
            @NonNull SessionCommand command,
            @NonNull Bundle args
        ) {
            if (!Mark.COMMAND.customAction.equals(command.customAction)) {
                return MediaSession.Callback.super.onCustomCommand(mediaSession, controller, command, args);
            }
            addMark();
            return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
        }

        @NonNull
        @Override
        public ListenableFuture<List<MediaItem>> onAddMediaItems(
            @NonNull MediaSession mediaSession,
            @NonNull MediaSession.ControllerInfo controller,
            @NonNull List<MediaItem> mediaItems
        ) {
            List<MediaItem> resolved = new ArrayList<>(mediaItems.size());
            for (MediaItem item : mediaItems) {
                resolved.add(item.buildUpon().setUri(item.mediaId).build());
            }
            return Futures.immediateFuture(resolved);
        }
    }
}
