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
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.CommandButton;
import androidx.media3.session.LibraryResult;
import androidx.media3.session.MediaLibraryService;
import androidx.media3.session.MediaSession;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionError;
import androidx.media3.session.SessionResult;
import com.google.common.collect.ImmutableList;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.ListeningExecutorService;
import com.google.common.util.concurrent.MoreExecutors;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 백그라운드 재생, 알림바, 잠금화면, 블루투스 버튼, 안드로이드 오토를 담당한다. */
public class PlaybackService extends MediaLibraryService {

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

    /** 차 화면에서 목록을 바꿀 때마다 올라간다. 앱 화면이 보고 같은 목록으로 따라간다. */
    static volatile int carChanges;

    private MediaLibrarySession session;
    private CarLibrary car;
    /** 차 화면에 보일 목록을 읽는 스레드. 파일을 읽느라 화면과 재생이 멈추지 않게 한다. */
    private final ListeningExecutorService carWorker = MoreExecutors.listeningDecorator(Executors.newFixedThreadPool(3));
    /** 최근에 들은 순서가 뒤바뀌지 않게 하나씩 적는다. */
    private final ExecutorService recentWorker = Executors.newSingleThreadExecutor();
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

    /** 알림창·잠금화면·차 화면의 30초 이동 단추. 재생 화면의 건너뛰기 설정과 따로 늘 30초다. */
    private static final class Skip {
        static final long MS = 30_000;
        static final SessionCommand BACK = new SessionCommand("com.snet.musicapk.BACK30", Bundle.EMPTY);
        static final SessionCommand FORWARD = new SessionCommand("com.snet.musicapk.FORWARD30", Bundle.EMPTY);

        /** 재생 단추 바로 옆자리에 놓는다. 안드로이드 오토 첫 화면의 작은 카드는 재생과 그 양옆, 세 칸뿐이다. */
        static CommandButton button(boolean back) {
            return new CommandButton.Builder(back ? CommandButton.ICON_SKIP_BACK_30 : CommandButton.ICON_SKIP_FORWARD_30)
                .setDisplayName(back ? "30초 뒤로" : "30초 앞으로")
                .setSessionCommand(back ? BACK : FORWARD)
                .setSlots(back ? CommandButton.SLOT_BACK : CommandButton.SLOT_FORWARD)
                .build();
        }
    }

    /** 30초 이동에 자리를 내준 이전·다음 트랙 단추. 플레이어 명령으로 만들면 카드에 나오지 않아 따로 명령을 둔다. */
    private static final class Step {
        static final SessionCommand PREVIOUS = new SessionCommand("com.snet.musicapk.PREVIOUS", Bundle.EMPTY);
        static final SessionCommand NEXT = new SessionCommand("com.snet.musicapk.NEXT", Bundle.EMPTY);

        static CommandButton button(boolean previous) {
            return new CommandButton.Builder(previous ? CommandButton.ICON_PREVIOUS : CommandButton.ICON_NEXT)
                .setDisplayName(previous ? "이전 트랙" : "다음 트랙")
                .setSessionCommand(previous ? PREVIOUS : NEXT)
                .setSlots(CommandButton.SLOT_OVERFLOW)
                .build();
        }
    }

    private void skip(long by) {
        if (exo == null || exo.getMediaItemCount() == 0) {
            return;
        }
        long to = Math.max(0, exo.getCurrentPosition() + by), duration = exo.getDuration();
        exo.seekTo(duration > 0 ? Math.min(to, duration) : to);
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
                noteRecent();
            } else {
                saveNow();
            }
            MusicWidget.update(PlaybackService.this);
        }

        @Override
        public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
            logListen();
            if (exo != null && exo.isPlaying()) {
                noteRecent();
            }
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
        public void onPlayerError(@NonNull PlaybackException error) {
            tellCar(SessionError.ERROR_IO, "이 트랙을 재생할 수 없습니다. 다른 트랙을 골라 주세요.");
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
        if (!CarLibrary.isSample(queueFolder)) {
            ListenLog.get().tick(this, exo, queueFolder, queueName);
        }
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

    /** 재생하지 못하는 까닭을 차 화면에 보여 준다. */
    private void tellCar(int code, String message) {
        if (session != null) {
            session.sendError(new SessionError(code, message));
        }
    }

    /** 차 화면의 '이어 듣기'에 지금 듣는 목록을 맨 위로 올린다. */
    private void noteRecent() {
        MediaItem item = exo.getCurrentMediaItem();
        String folder = queueFolder, name = queueName;
        if (item == null || folder == null || CarLibrary.isSample(folder)) {
            return;
        }
        CharSequence title = item.mediaMetadata.title;
        long[] durations = queueDurations;
        int at = exo.getCurrentMediaItemIndex();
        long duration = durations != null && at < durations.length ? durations[at] : 0;
        long known = duration > 0 ? duration : Math.max(0, exo.getDuration());
        recentWorker.execute(() -> QueueStore.addRecent(this, folder, name == null ? "" : name, item.mediaId, title == null ? "" : title.toString(), known));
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
        // 폰의 카드에는 앞의 넷까지만 나오고, 자리가 많은 차의 재생 화면에는 북마크까지 나온다.
        return ImmutableList.of(Skip.button(true), Skip.button(false), Step.button(true), Step.button(false), new CommandButton.Builder(marked ? CommandButton.ICON_BOOKMARK_FILLED : CommandButton.ICON_BOOKMARK_UNFILLED)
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
        String repeat = QueueStore.settings(this).getString("repeat", "off");
        playOnce = "single".equals(repeat);
        exo.setRepeatMode(repeatMode(repeat));
        exo.setPauseAtEndOfMediaItems(playOnce);
        QueueStore.restoreEq(this);
        car = new CarLibrary(this);
        // 알림·퀵패널의 미디어 카드를 누르면 앱의 재생 화면을 연다.
        session = new MediaLibrarySession.Builder(this, exo, new Callback())
            .setMediaButtonPreferences(buttons(false))
            .setBitmapLoader(new ArtLoader(this))
            .setSessionActivity(MusicWidget.openPlayer(this))
            .build();
        instance = this;
    }

    /** 반복 모드 이름(app.js) → 플레이어의 값 */
    static int repeatMode(String mode) {
        return "one".equals(mode) ? Player.REPEAT_MODE_ONE : "all".equals(mode) ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF;
    }

    @Nullable
    @Override
    public MediaLibrarySession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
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
        carWorker.shutdown();
        recentWorker.shutdown();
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
    private class Callback implements MediaLibrarySession.Callback {
        /** 트랙 이름이 아무 앱에나 나가지 않게, 목록은 시스템과 안드로이드 오토·구글 어시스턴트에만 준다. */
        private boolean mayBrowse(MediaSession.ControllerInfo controller) {
            switch (controller.getPackageName()) {
                case "com.google.android.projection.gearhead":
                case "com.google.android.carassistant":
                case "com.google.android.googlequicksearchbox":
                    return true;
                default:
                    return controller.getUid() == android.os.Process.myUid() || controller.isTrusted();
            }
        }

        @NonNull
        @Override
        public ListenableFuture<LibraryResult<MediaItem>> onGetLibraryRoot(
            @NonNull MediaLibrarySession session,
            @NonNull MediaSession.ControllerInfo browser,
            @Nullable LibraryParams params
        ) {
            return Futures.immediateFuture(mayBrowse(browser)
                ? LibraryResult.ofItem(CarLibrary.root(), new LibraryParams.Builder().setExtras(CarLibrary.root().mediaMetadata.extras).build())
                : LibraryResult.ofError(LibraryResult.RESULT_ERROR_PERMISSION_DENIED));
        }

        @NonNull
        @Override
        public ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> onGetChildren(
            @NonNull MediaLibrarySession session,
            @NonNull MediaSession.ControllerInfo browser,
            @NonNull String parentId,
            int page,
            int pageSize,
            @Nullable LibraryParams params
        ) {
            return carWorker.submit(() -> LibraryResult.ofItemList(page(car.children(parentId), page, pageSize), params));
        }

        @NonNull
        @Override
        public ListenableFuture<LibraryResult<Void>> onSearch(
            @NonNull MediaLibrarySession session,
            @NonNull MediaSession.ControllerInfo browser,
            @NonNull String query,
            @Nullable LibraryParams params
        ) {
            carWorker.submit(() -> {
                int count = car.results(query).size();
                main.post(() -> session.notifySearchResultChanged(browser, query, count, params));
            });
            return Futures.immediateFuture(LibraryResult.ofVoid());
        }

        @NonNull
        @Override
        public ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> onGetSearchResult(
            @NonNull MediaLibrarySession session,
            @NonNull MediaSession.ControllerInfo browser,
            @NonNull String query,
            int page,
            int pageSize,
            @Nullable LibraryParams params
        ) {
            return carWorker.submit(() -> LibraryResult.ofItemList(page(car.results(query), page, pageSize), params));
        }

        private List<MediaItem> page(List<MediaItem> all, int page, int size) {
            int from = (int) Math.min(all.size(), (long) page * size);
            return all.subList(from, (int) Math.min(all.size(), (long) from + size));
        }

        /** 차 화면에서 고른 것. 누른 트랙이 든 폴더나 앨범 전체를 목록으로 넣고 듣던 위치부터 튼다. */
        @NonNull
        @Override
        public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onSetMediaItems(
            @NonNull MediaSession mediaSession,
            @NonNull MediaSession.ControllerInfo controller,
            @NonNull List<MediaItem> mediaItems,
            int startIndex,
            long startPositionMs
        ) {
            if (mediaItems.size() != 1 || !CarLibrary.handles(mediaItems.get(0))) {
                return MediaLibrarySession.Callback.super.onSetMediaItems(mediaSession, controller, mediaItems, startIndex, startPositionMs);
            }
            saveNow(); // 목록을 바꾸기 전에 지금 트랙의 위치를 남긴다.
            return queue(() -> car.start(mediaItems.get(0)));
        }

        /** 앱이 꺼졌다가 차·이어폰의 재생 단추로 켜졌을 때 듣던 목록과 위치를 되살린다. */
        @NonNull
        @Override
        public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onPlaybackResumption(
            @NonNull MediaSession mediaSession,
            @NonNull MediaSession.ControllerInfo controller
        ) {
            return queue(() -> car.last());
        }

        private ListenableFuture<MediaSession.MediaItemsWithStartPosition> queue(java.util.concurrent.Callable<CarLibrary.Start> find) {
            ListenableFuture<CarLibrary.Start> found = carWorker.submit(() -> {
                CarLibrary.Start s = find.call();
                if (s == null) {
                    String reason = car.emptyReason();
                    main.post(() -> tellCar(SessionError.ERROR_BAD_VALUE, reason));
                    throw new IllegalStateException("재생할 트랙이 없습니다.");
                }
                if (!CarLibrary.isSample(s.group.path)) { // 샘플 트랙은 기록에 남기지 않는다. 폰에 트랙이 생기면 그것을 잇는다.
                    QueueStore.save(PlaybackService.this, s.group.path, s.group.name, CarLibrary.json(s.group));
                }
                return s;
            });
            return Futures.transform(found, s -> {
                long[] durations = new long[s.group.tracks.size()];
                for (int i = 0; i < durations.length; i++) {
                    durations[i] = s.group.tracks.get(i).duration;
                }
                queueFolder = s.group.path;
                queueName = s.group.name;
                queueDurations = durations;
                if (!CarLibrary.isSample(s.group.path)) {
                    resume.rememberFolder(s.group.path);
                }
                carChanges++;
                return new MediaSession.MediaItemsWithStartPosition(CarLibrary.playable(s.group), s.index, s.position);
            }, main::post);
        }

        @NonNull
        @Override
        public MediaSession.ConnectionResult onConnect(
            @NonNull MediaSession mediaSession,
            @NonNull MediaSession.ControllerInfo controller
        ) {
            return new MediaSession.ConnectionResult.AcceptedResultBuilder(mediaSession)
                .setAvailableSessionCommands(
                    (mayBrowse(controller) ? MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS
                        : MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS).buildUpon()
                        .add(Mark.COMMAND).add(Skip.BACK).add(Skip.FORWARD)
                        .add(Step.PREVIOUS).add(Step.NEXT).build()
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
            if (Mark.COMMAND.customAction.equals(command.customAction)) {
                addMark();
            } else if (Skip.BACK.customAction.equals(command.customAction)) {
                skip(-Skip.MS);
            } else if (Skip.FORWARD.customAction.equals(command.customAction)) {
                skip(Skip.MS);
            } else if (Step.PREVIOUS.customAction.equals(command.customAction)) {
                mediaSession.getPlayer().seekToPrevious();
            } else if (Step.NEXT.customAction.equals(command.customAction)) {
                mediaSession.getPlayer().seekToNext();
            } else {
                return MediaLibrarySession.Callback.super.onCustomCommand(mediaSession, controller, command, args);
            }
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
