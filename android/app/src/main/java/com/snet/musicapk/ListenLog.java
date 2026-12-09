package com.snet.musicapk;

import android.content.Context;
import android.os.SystemClock;
import androidx.annotation.Nullable;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Calendar;
import java.util.Locale;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 재생 기록. 화면(WebView)은 꺼져 있거나 뒤에 있으면 재생 상태를 받지 못해서 기록이 빠진다.
 * 그래서 늘 돌고 있는 재생 서비스가 들은 시간을 직접 모아 두고, 화면이 열릴 때 가져가게 한다.
 * 형식: { "YYYY-MM-DD": { uri: { s: 들은 초, n: 재생 횟수, t: 제목, al: 앨범, ar: 아티스트, p: 목록 경로, l: 마지막으로 들은 시각(ms) } } }
 */
final class ListenLog {

    static final double MIN_SEC = 30;
    /** 상태가 이보다 오래 안 왔으면 멈춰 있던 것으로 보고 이만큼만 센다. 서비스는 2초마다 부른다. */
    private static final long MAX_GAP_MS = 30_000;
    private static final long FLUSH_MS = 30_000;
    private static final String FILE = "listen_log.json";
    private static final ListenLog INSTANCE = new ListenLog();

    private JSONObject pending;
    private String uri;
    private double sec;
    private long markAt;
    private long flushedAt;
    private String title = "", album = "", artist = "", folder = "";

    private ListenLog() {}

    static ListenLog get() {
        return INSTANCE;
    }

    /**
     * 직전 호출부터 흐른 시간을 그때 재생하던 곡에 더하고, 지금 곡과 재생 여부를 새로 적는다.
     * 메인 스레드에서 상태가 바뀔 때와 재생 중 2초마다 부른다.
     */
    synchronized void tick(Context context, @Nullable Player player, @Nullable String queueFolder, @Nullable String queueName) {
        long now = SystemClock.elapsedRealtime();
        if (markAt > 0 && uri != null) {
            add(context, Math.min(now - markAt, MAX_GAP_MS) / 1000.0);
        }
        MediaItem item = player == null ? null : player.getCurrentMediaItem();
        if (item == null) {
            uri = null;
            markAt = 0;
            return;
        }
        if (!item.mediaId.equals(uri)) {
            uri = item.mediaId;
            sec = 0;
            title = album = artist = "";
        }
        // 태그는 재생기가 파일을 읽은 뒤에 채워지므로 매번 최신 값으로 고친다.
        MediaMetadata m = player.getMediaMetadata();
        if (m.title != null && m.title.length() > 0) title = m.title.toString();
        String virtualAlbum = queueFolder != null && queueFolder.startsWith("lib:") ? "" : (queueName == null ? "" : queueName);
        album = m.albumTitle != null && m.albumTitle.length() > 0 ? m.albumTitle.toString() : virtualAlbum;
        CharSequence who = m.artist != null && m.artist.length() > 0 ? m.artist : m.albumArtist;
        artist = who == null ? "" : who.toString();
        folder = queueFolder == null ? "" : queueFolder;
        markAt = player.isPlaying() ? now : 0;
        if (markAt == 0 || now - flushedAt > FLUSH_MS) {
            flush(context);
        }
    }

    private void add(Context context, double delta) {
        if (delta <= 0) {
            return;
        }
        try {
            JSONObject days = load(context);
            String day = dayKey(Calendar.getInstance());
            JSONObject d = days.optJSONObject(day);
            if (d == null) {
                d = new JSONObject();
                days.put(day, d);
            }
            JSONObject e = d.optJSONObject(uri);
            if (e == null) {
                e = new JSONObject();
                e.put("s", 0.0);
                e.put("n", 0);
                d.put(uri, e);
            }
            e.put("s", e.optDouble("s", 0) + delta);
            if (sec < MIN_SEC && sec + delta >= MIN_SEC) {
                e.put("n", e.optInt("n", 0) + 1);
            }
            sec += delta;
            e.put("t", title);
            e.put("al", album);
            e.put("ar", artist);
            e.put("p", folder);
            // 마지막으로 들은 시각. 기록 화면의 '최근 들은 트랙' 순서에 쓴다.
            e.put("l", System.currentTimeMillis());
        } catch (JSONException ignored) {
            // 기록 하나를 놓칠 뿐이다.
        }
    }

    static String dayKey(Calendar c) {
        return String.format(Locale.ROOT, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }

    private JSONObject load(Context context) {
        if (pending == null) {
            try {
                File f = new File(context.getFilesDir(), FILE);
                pending = f.exists() ? new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8)) : new JSONObject();
            } catch (Exception e) {
                pending = new JSONObject();
            }
        }
        return pending;
    }

    synchronized void flush(Context context) {
        flushedAt = SystemClock.elapsedRealtime();
        if (pending == null) {
            return;
        }
        try {
            Files.write(new File(context.getFilesDir(), FILE).toPath(), pending.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
            // 다음에 다시 쓴다.
        }
    }

    /** 화면이 가져간 기록은 지운다. 아직 재생 중인 곡의 시간도 지금까지 센 만큼 넘긴다. */
    synchronized JSONObject take(Context context, @Nullable Player player) {
        if (player != null && markAt > 0) {
            tick(context, player, PlaybackService.queueFolder, PlaybackService.queueName);
        }
        JSONObject out = load(context);
        pending = new JSONObject();
        new File(context.getFilesDir(), FILE).delete();
        return out;
    }
}
