package com.snet.musicapk;

import android.app.PendingIntent;
import android.app.SearchManager;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import androidx.core.content.ContextCompat;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.util.ArrayMap;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.Toast;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 홈 화면 위젯(1x1, 4x1, 4x2).
 * 재생 서비스가 곡·재생 상태가 바뀔 때마다 다시 그린다. 서비스가 없으면 마지막으로 그린 내용을 저장해 둔 값으로 보여준다.
 * 배경은 앨범아트를 흐리게 깔고 앱에서 고른 테마 색을 덮는다.
 */
public final class MusicWidget {

    private static final String ACTION = "com.snet.musicapk.WIDGET.";
    private static final String EXTRA_PLAY = "widgetPlay";
    private static final String EXTRA_PLAYER = "openPlayer";
    private static final String PREFS = "widget";
    private static final int ART_SIZE = 384;
    private static final int TALL_HEIGHT_DP = 300; // 3줄 이상. One UI 홈 화면은 2줄이 230dp쯤이다.
    private static final int BLUR_SIZE = 48;

    /** 위젯의 재생 버튼으로 앱이 열렸으면, 앱이 목록을 불러온 뒤 재생을 시작한다. */
    static volatile boolean pendingPlay = false;
    /** 알림·퀵패널의 미디어 카드를 눌러 앱이 열렸으면 재생 화면을 보여 준다. */
    static volatile boolean pendingPlayer = false;
    /** 다른 앱이나 음성 비서가 '찾아서 틀기'로 앱을 열었으면 그 말. 찾을 말 없이 틀라고만 했으면 빈 글자. */
    static volatile String pendingSearch;

    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final ExecutorService artWorker = Executors.newSingleThreadExecutor();
    private static String artUri;
    private static Bitmap artFull, artBlur, artRound, artGlobe;
    /** 스노우볼 위젯 둘레를 도는 빛의 색 두 가지(표지에서 뽑는다) */
    private static int[] artGlow;

    /** LP 위젯의 판이 한 바퀴 도는 시간. 재생 화면(theme.css discSpin), anim/wg_spin.xml과 같다. */
    private static final long SPIN_MS = 9000;
    /** 판을 돌리기 시작한 때(멈춰 있으면 0)와 그때의 각도. 멈추면 그 각도에서 서고 다시 재생하면 이어서 돈다. */
    private static long spinStart;
    private static float spinAngle;

    private MusicWidget() {}

    // ---- 위젯 종류 ----

    public abstract static class Provider extends AppWidgetProvider {
        @Override
        public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
            update(context);
        }
    }

    public static class Small extends Provider {}

    public static class Square extends Provider {}

    public static class Wide extends Provider {}

    public static class Large extends Provider {}

    /** 디자인 테마 위젯: 재생 화면의 LP와 같은 판. 재생 중에는 돈다. */
    public static class Lp extends Provider {}

    /** 스노우볼: 유리구슬 속의 앨범아트. 재생하면 눈이 내리고 둘레로 앨범아트 색의 빛이 돈다. */
    public static class Glow extends Provider {}

    /** 디자인 테마 위젯: 다이얼만 */
    public static class Dial extends Provider {}

    /** 앱 설정에서 고른 위젯을 홈 화면에 놓는다. 홈 앱이 지원하지 않으면 false. */
    static boolean pin(Context c, String kind) {
        Class<?> type;
        switch (kind) {
            case "small": type = Small.class; break;
            case "square": type = Square.class; break;
            case "wide": type = Wide.class; break;
            case "large": type = Large.class; break;
            case "lp": type = Lp.class; break;
            case "glow": type = Glow.class; break;
            case "dial": type = Dial.class; break;
            default: return false;
        }
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        try {
            return m.isRequestPinAppWidgetSupported() && m.requestPinAppWidget(new ComponentName(c, type), null, null);
        } catch (IllegalStateException e) {
            return false; // 앱 화면이 앞에 있지 않으면 시스템이 거절한다.
        }
    }

    /** 위젯 버튼. 같은 프로세스의 재생 서비스를 직접 조작한다. */
    public static class Actions extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (action != null && action.startsWith(ACTION)) {
                handle(context, action.substring(ACTION.length()));
            }
        }
    }

    // ---- 테마: www/theme.css와 같은 색 ----

    private static final class Palette {
        final int bg, ink, solid, onSolid;
        final boolean dark;

        Palette(int bg, int ink, int solid, int onSolid, boolean dark) {
            this.bg = bg;
            this.ink = ink;
            this.solid = solid;
            this.onSolid = onSolid;
            this.dark = dark;
        }
    }

    private static Palette palette(String key) {
        switch (key) {
            case "white":
                return new Palette(0xFFFFFFFF, 0xFF1C1C20, 0xFF1C1C20, 0xFFFFFFFF, false);
            case "pink":
                return new Palette(0xFFFFD6E7, 0xFF54243C, 0xFFC43C7C, 0xFFFFFFFF, false);
            case "blue":
                return new Palette(0xFFEAF3FC, 0xFF1A3250, 0xFF2A72C4, 0xFFFFFFFF, false);
            default:
                return new Palette(0xFF000000, 0xFFFFFFFF, 0xFFFFFFFF, 0xFF000000, true);
        }
    }

    private static int withAlpha(int color, int alpha) {
        return (color & 0x00FFFFFF) | (alpha << 24);
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** 앱에서 테마나 건너뛰기 초를 바꾸면 위젯도 따라간다. */
    static void setPrefs(Context c, String theme, int back, int fwd) {
        prefs(c).edit().putString("theme", theme).putInt("back", back).putInt("fwd", fwd).apply();
        update(c);
    }

    // ---- 상태 ----

    private static final class State {
        boolean live, playing;
        String uri, title, sub;
        long position, duration, folderPos, folderTotal;
    }

    private static Player livePlayer() {
        PlaybackService service = PlaybackService.instance;
        Player p = service == null ? null : service.player();
        return p != null && p.getMediaItemCount() > 0 ? p : null;
    }

    private static State read(Context c) {
        SharedPreferences sp = prefs(c);
        State s = new State();
        Player p = livePlayer();
        if (p == null) {
            s.uri = sp.getString("uri", null);
            s.title = sp.getString("title", null);
            s.sub = sp.getString("sub", null);
            s.position = sp.getLong("pos", 0);
            s.duration = sp.getLong("dur", 0);
            s.folderPos = sp.getLong("fpos", 0);
            s.folderTotal = sp.getLong("ftotal", 0);
            return s;
        }
        s.live = true;
        MediaItem item = p.getCurrentMediaItem();
        int state = p.getPlaybackState();
        s.playing = p.getPlayWhenReady() && state != Player.STATE_ENDED && state != Player.STATE_IDLE;
        s.uri = item == null ? null : item.mediaId;
        CharSequence title = item == null ? null : item.mediaMetadata.title;
        s.title = title != null ? title.toString() : s.uri != null ? Uri.parse(s.uri).getLastPathSegment() : null;
        s.sub = PlaybackService.queueName;
        s.position = Math.max(0, p.getCurrentPosition());
        s.duration = Math.max(0, p.getDuration());
        long[] durations = PlaybackService.queueDurations;
        int index = p.getCurrentMediaItemIndex();
        if (durations != null && durations.length == p.getMediaItemCount()) {
            long before = 0, total = 0;
            for (int i = 0; i < durations.length; i++) {
                if (i < index) before += durations[i];
                total += durations[i];
            }
            s.folderPos = before + s.position;
            s.folderTotal = total;
        } else {
            s.folderPos = s.position;
            s.folderTotal = s.duration;
        }
        sp.edit()
            .putString("uri", s.uri)
            .putString("title", s.title)
            .putString("sub", s.sub)
            .putLong("pos", s.position)
            .putLong("dur", s.duration)
            .putLong("fpos", s.folderPos)
            .putLong("ftotal", s.folderTotal)
            .apply();
        return s;
    }

    // ---- 그리기 ----

    private static int[] ids(AppWidgetManager m, Context c, Class<?> type) {
        return m.getAppWidgetIds(new ComponentName(c, type));
    }

    /** 모든 위젯을 다시 그린다. 어느 스레드에서 불러도 된다. */
    static void update(Context context) {
        Context c = context.getApplicationContext();
        if (Looper.myLooper() != Looper.getMainLooper()) {
            main.post(() -> update(c));
            return;
        }
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] small = ids(m, c, Small.class), square = ids(m, c, Square.class);
        int[] wide = ids(m, c, Wide.class), large = ids(m, c, Large.class);
        int[] lp = ids(m, c, Lp.class), dial = ids(m, c, Dial.class), ring = ids(m, c, Glow.class);
        if (small.length + square.length + wide.length + large.length + lp.length + dial.length + ring.length == 0) {
            // 홈 화면에 위젯이 없으면 위젯용 그림을 들고 있지 않는다. 다시 놓으면 loadArt가 새로 읽는다.
            artUri = null;
            artFull = artBlur = artRound = artGlobe = null;
            artGlow = null;
            return;
        }
        State s = read(c);
        if (ring.length > 0 && artFull != null && artGlobe == null) artUri = null; // 스노우볼을 방금 놓았다
        loadArt(c, s.uri);
        SharedPreferences sp = prefs(c);
        Palette pal = palette(sp.getString("theme", "black"));
        int back = sp.getInt("back", 10), fwd = sp.getInt("fwd", 10);
        if (lp.length > 0) m.updateAppWidget(lp, lp(c, s, pal));
        if (ring.length > 0) m.updateAppWidget(ring, globe(c, s));
        if (dial.length > 0) m.updateAppWidget(dial, round(c, s, dial(c, s, pal)));
        if (small.length + square.length + wide.length + large.length == 0) {
            return;
        }
        if (Build.VERSION.SDK_INT >= 31) {
            // 위젯 크기에 맞춰 레이아웃을 고른다. 어느 위젯이든 늘리거나 줄이면 알맞은 모양으로 바뀐다.
            Map<SizeF, RemoteViews> sizes = new ArrayMap<>();
            // 크기가 맞는 것 중 가장 큰 레이아웃이 쓰인다.
            sizes.put(new SizeF(40, 40), build(c, R.layout.widget_small, s, pal, back, fwd));
            sizes.put(new SizeF(110, 110), build(c, R.layout.widget_square, s, pal, back, fwd));
            sizes.put(new SizeF(180, 40), build(c, R.layout.widget_wide, s, pal, back, fwd));
            sizes.put(new SizeF(180, 110), build(c, R.layout.widget_large, s, pal, back, fwd));
            sizes.put(new SizeF(180, TALL_HEIGHT_DP), build(c, R.layout.widget_tall, s, pal, back, fwd));
            RemoteViews responsive = new RemoteViews(sizes);
            for (int[] ids : new int[][] {small, square, wide, large}) {
                if (ids.length > 0) m.updateAppWidget(ids, responsive);
            }
            return;
        }
        if (small.length > 0) m.updateAppWidget(small, build(c, R.layout.widget_small, s, pal, back, fwd));
        if (square.length > 0) m.updateAppWidget(square, build(c, R.layout.widget_square, s, pal, back, fwd));
        if (wide.length > 0) m.updateAppWidget(wide, build(c, R.layout.widget_wide, s, pal, back, fwd));
        if (large.length > 0) m.updateAppWidget(large, build(c, R.layout.widget_large, s, pal, back, fwd));
    }

    /** LP 위젯: 받침 판, 도는 판, 제자리 광택을 겹친다. 재생 중인 레이아웃에서는 layoutAnimation이 판을 계속 돌린다(홈 앱이 스스로 움직인다). */
    private static RemoteViews lp(Context c, State s, Palette pal) {
        long now = SystemClock.elapsedRealtime();
        if (s.playing && spinStart == 0) {
            spinStart = now;
        } else if (!s.playing && spinStart != 0) {
            spinAngle = (spinAngle + (now - spinStart) % SPIN_MS * 360f / SPIN_MS) % 360;
            spinStart = 0;
        }
        boolean hide = PlaybackService.artHidden(c);
        Bitmap art = hide ? null : artFull;
        RemoteViews v = new RemoteViews(c.getPackageName(), s.playing ? R.layout.widget_lp_play : R.layout.widget_lp);
        v.setImageViewResource(R.id.wg_base, pal.dark ? R.drawable.wg_lp_base_dark : R.drawable.wg_lp_base_light);
        v.setViewVisibility(R.id.wg_vinyl, art == null ? View.VISIBLE : View.GONE);
        v.setImageViewResource(R.id.wg_vinyl, hide ? R.drawable.wg_lp_vinyl_hide : R.drawable.wg_lp_vinyl);
        v.setImageViewBitmap(R.id.wg_art, WidgetArt.spin(c, art, spinAngle));
        v.setImageViewResource(R.id.wg_top, hide
            ? pal.dark ? R.drawable.wg_lp_hide_dark : R.drawable.wg_lp_hide_light
            : pal.dark ? R.drawable.wg_lp_top_dark : R.drawable.wg_lp_top_light);
        v.setOnClickPendingIntent(R.id.wg_play, s.live ? action(c, "toggle") : open(c, true));
        v.setOnClickPendingIntent(R.id.wg_root, open(c, false));
        return v;
    }

    /** 스노우볼 위젯: 그림자, 굴절된 앨범아트, 눈, 유리(쌓인 눈과 광택)를 겹친다. 눈과 빛은 재생 중인 레이아웃에만 있고 홈 앱이 스스로 움직인다.
        앨범아트를 숨기면 흐린 앨범아트가 담기고, 앨범아트가 없으면 겨울밤 그림이 담긴다. */
    private static RemoteViews globe(Context c, State s) {
        RemoteViews v = new RemoteViews(c.getPackageName(), s.playing ? R.layout.widget_globe_play : R.layout.widget_globe);
        if (artGlobe != null) v.setImageViewBitmap(R.id.wg_art, artGlobe);
        else v.setImageViewResource(R.id.wg_art, R.drawable.wg_globe_scene);
        if (s.playing && Build.VERSION.SDK_INT >= 31) {
            int[] glow = artGlow != null ? artGlow : WidgetArt.PLAIN_GLOW;
            v.setColorStateList(R.id.wg_ring1, "setIndeterminateTintList", ColorStateList.valueOf(glow[0]));
            v.setColorStateList(R.id.wg_ring2, "setIndeterminateTintList", ColorStateList.valueOf(glow[1]));
        }
        v.setOnClickPendingIntent(R.id.wg_play, s.live ? action(c, "toggle") : open(c, true));
        v.setOnClickPendingIntent(R.id.wg_root, open(c, false));
        return v;
    }

    /** 둥근 그림 하나로 된 위젯(다이얼). 가운데는 재생/정지, 나머지는 앱 열기. */
    private static RemoteViews round(Context c, State s, Bitmap art) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_round);
        v.setImageViewBitmap(R.id.wg_art, art);
        v.setOnClickPendingIntent(R.id.wg_play, s.live ? action(c, "toggle") : open(c, true));
        v.setOnClickPendingIntent(R.id.wg_root, open(c, false));
        return v;
    }

    private static Bitmap dial(Context c, State s, Palette pal) {
        float track = s.duration > 0 ? (float) s.position / s.duration : 0, folder = s.folderTotal > 0 ? (float) s.folderPos / s.folderTotal : 0;
        return WidgetArt.dial(c, pal.bg, pal.ink, pal.solid, pal.dark, track, folder, fmt(s.position), fmt(s.duration), s.playing);
    }

    /** 재생 중에 진행률을 고친다. 진행률을 보여주는 위젯이 있을 때만 그린다. */
    static void updateProgress(Context context) {
        Context c = context.getApplicationContext();
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        if (livePlayer() == null) {
            return;
        }
        if (ids(m, c, Dial.class).length > 0) {
            update(c);
            return;
        }
        for (Class<?> type : new Class<?>[] {Small.class, Square.class, Wide.class, Large.class}) {
            for (int id : ids(m, c, type)) {
                if (m.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT) >= 110) {
                    update(c);
                    return;
                }
            }
        }
    }

    private static void setProgress(RemoteViews v, State s) {
        int ratio = s.folderTotal > 0 ? (int) Math.min(1000, s.folderPos * 1000 / s.folderTotal) : 0;
        v.setProgressBar(R.id.wg_progress, 1000, ratio, false);
        v.setTextViewText(R.id.wg_time, s.folderTotal > 0 ? fmt(s.folderPos) + " / " + fmt(s.folderTotal) : "");
        v.setTextViewText(R.id.wg_pct, s.folderTotal > 0 ? (ratio / 10) + "%" : "");
    }

    /** 재생 버튼: 테마의 강조색 원 위에 아이콘. 버튼 말고 다른 곳을 누르면 앱이 열린다. */
    private static void setPlayButton(Context c, RemoteViews v, State s, Palette pal) {
        v.setInt(R.id.wg_play_circle, "setColorFilter", pal.solid);
        v.setImageViewResource(R.id.wg_play_icon, s.playing ? R.drawable.wg_pause : R.drawable.wg_play);
        v.setInt(R.id.wg_play_icon, "setColorFilter", pal.onSolid);
        v.setOnClickPendingIntent(R.id.wg_play, s.live ? action(c, "toggle") : open(c, true));
        v.setOnClickPendingIntent(R.id.wg_root, open(c, false));
    }

    /** 1x1용 둥근 정사각형 그림. 앨범아트가 있으면 살짝 어둡게, 없으면 테마 색 바탕에 음표. */
    private static Bitmap tile(Context c, Palette pal) {
        int size = 256;
        float radius = size * 0.22f;
        Bitmap out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        RectF box = new RectF(0, 0, size, size);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        if (artFull != null) {
            Bitmap art = Bitmap.createScaledBitmap(artFull, size, size, true);
            paint.setShader(new BitmapShader(art, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
            canvas.drawRoundRect(box, radius, radius, paint);
            paint.setShader(null);
            paint.setColor(withAlpha(0xFF000000, 0x30));
            canvas.drawRoundRect(box, radius, radius, paint);
            if (art != artFull) art.recycle();
        } else {
            paint.setColor(pal.bg);
            canvas.drawRoundRect(box, radius, radius, paint);
            Drawable note = ContextCompat.getDrawable(c, R.drawable.wg_note);
            if (note != null) {
                note = note.mutate();
                note.setTint(pal.ink);
                note.setAlpha(0x4D);
                int n = size * 3 / 10, top = size / 2 - n - size / 20;
                note.setBounds((size - n) / 2, top, (size + n) / 2, top + n);
                note.draw(canvas);
            }
        }
        return out;
    }

    private static RemoteViews build(Context c, int layout, State s, Palette pal, int back, int fwd) {
        RemoteViews v = new RemoteViews(c.getPackageName(), layout);
        if (layout == R.layout.widget_small) {
            // 1x1: 칸이 직사각형이어도 1:1로 보이도록 정사각형 타일 그림을 가운데 맞춰 넣는다.
            v.setImageViewBitmap(R.id.wg_art, tile(c, pal));
            setPlayButton(c, v, s, pal);
            return v;
        }
        boolean small = layout == R.layout.widget_square;

        // 배경: 2x2는 앨범아트를 그대로, 나머지는 흐리게 깔고 테마 색을 덮는다.
        Bitmap bg = small ? artFull : artBlur;
        if (bg != null) {
            v.setViewVisibility(R.id.wg_bg_art, View.VISIBLE);
            v.setImageViewBitmap(R.id.wg_bg_art, bg);
            int alpha = small ? 0x38 : pal.dark ? 0x9C : 0xB8;
            v.setInt(R.id.wg_tint, "setBackgroundColor", withAlpha(small ? 0xFF000000 : pal.bg, alpha));
        } else {
            v.setViewVisibility(R.id.wg_bg_art, View.GONE);
            v.setInt(R.id.wg_tint, "setBackgroundColor", pal.bg);
        }
        v.setInt(R.id.wg_note, "setColorFilter", pal.ink);
        v.setViewVisibility(R.id.wg_note, small && artFull != null ? View.GONE : View.VISIBLE);

        setPlayButton(c, v, s, pal);
        if (small) {
            return v;
        }

        if (artFull != null) {
            v.setViewVisibility(R.id.wg_art, View.VISIBLE);
            v.setImageViewBitmap(R.id.wg_art, layout == R.layout.widget_tall && artRound != null ? artRound : artFull);
        } else {
            v.setViewVisibility(R.id.wg_art, View.GONE);
        }
        boolean empty = s.title == null;
        v.setTextViewText(R.id.wg_title, empty ? "DIV AUDIO APP" : s.title);
        v.setTextViewText(R.id.wg_sub, empty ? "눌러서 듣던 곳부터 이어듣기" : s.sub == null ? "" : s.sub);
        v.setTextColor(R.id.wg_title, pal.ink);
        v.setTextColor(R.id.wg_sub, pal.ink);

        if (layout == R.layout.widget_wide) {
            v.setInt(R.id.wg_prev, "setColorFilter", pal.ink);
            v.setInt(R.id.wg_next, "setColorFilter", pal.ink);
        } else {
            for (int id : new int[] {R.id.wg_prev_icon, R.id.wg_next_icon, R.id.wg_back_icon, R.id.wg_fwd_icon, R.id.wg_mark}) {
                v.setInt(id, "setColorFilter", pal.ink);
            }
            for (int id : new int[] {R.id.wg_back_text, R.id.wg_fwd_text, R.id.wg_time, R.id.wg_pct}) {
                v.setTextColor(id, pal.ink);
            }
            v.setTextViewText(R.id.wg_back_text, String.valueOf(back));
            v.setTextViewText(R.id.wg_fwd_text, String.valueOf(fwd));
            v.setContentDescription(R.id.wg_back, back + "초 뒤로");
            v.setContentDescription(R.id.wg_fwd, fwd + "초 앞으로");
            setProgress(v, s);
            if (Build.VERSION.SDK_INT >= 31) {
                v.setColorStateList(R.id.wg_progress, "setProgressTintList", ColorStateList.valueOf(pal.ink));
                v.setColorStateList(R.id.wg_progress, "setProgressBackgroundTintList", ColorStateList.valueOf(withAlpha(pal.ink, 0x40)));
            }
            v.setOnClickPendingIntent(R.id.wg_back, s.live ? action(c, "back") : open(c, false));
            v.setOnClickPendingIntent(R.id.wg_fwd, s.live ? action(c, "fwd") : open(c, false));
            v.setOnClickPendingIntent(R.id.wg_mark, s.live ? action(c, "mark") : open(c, false));
        }
        v.setOnClickPendingIntent(R.id.wg_prev, s.live ? action(c, "prev") : open(c, false));
        v.setOnClickPendingIntent(R.id.wg_next, s.live ? action(c, "next") : open(c, false));
        return v;
    }

    private static PendingIntent action(Context c, String op) {
        Intent i = new Intent(c, Actions.class).setAction(ACTION + op);
        return PendingIntent.getBroadcast(c, op.hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** 재생 서비스가 없으면 버튼은 앱을 연다. 재생 버튼이면 앱이 목록을 불러온 뒤 재생한다. */
    private static PendingIntent open(Context c, boolean play) {
        Intent i = new Intent(c, MainActivity.class)
            .setAction(play ? ACTION + "open.play" : ACTION + "open")
            .putExtra(EXTRA_PLAY, play)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, play ? 2 : 1, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** MainActivity가 받은 인텐트가 위젯의 재생 버튼에서 왔는지 본다. */
    static void checkLaunch(Intent intent) {
        if (intent != null && intent.getBooleanExtra(EXTRA_PLAY, false)) {
            pendingPlay = true;
            intent.removeExtra(EXTRA_PLAY);
        }
        if (intent != null && intent.getBooleanExtra(EXTRA_PLAYER, false)) {
            pendingPlayer = true;
            intent.removeExtra(EXTRA_PLAYER);
        }
        // 최근 앱에서 다시 열면 예전 인텐트가 그대로 온다. 그때는 다시 찾지 않는다.
        if (intent != null && MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH.equals(intent.getAction())
            && (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) {
            pendingSearch = searchText(intent);
        }
    }

    private static String searchText(Intent intent) {
        for (String key : new String[] {
            SearchManager.QUERY, MediaStore.EXTRA_MEDIA_TITLE, MediaStore.EXTRA_MEDIA_ALBUM, MediaStore.EXTRA_MEDIA_ARTIST
        }) {
            String text = intent.getStringExtra(key);
            if (text != null && !text.trim().isEmpty()) {
                return text.trim();
            }
        }
        return "";
    }

    /** 미디어 세션이 '이 앱 열기'로 쓰는 인텐트. 재생 화면으로 연다. */
    static PendingIntent openPlayer(Context c) {
        Intent i = new Intent(c, MainActivity.class)
            .setAction(ACTION + "open.player")
            .putExtra(EXTRA_PLAYER, true)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, 3, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    // ---- 버튼 처리 ----

    private static void handle(Context c, String op) {
        Player p = livePlayer();
        if (p == null) {
            // 그 사이 재생 서비스가 정리됐다. 버튼을 '앱 열기'로 바꿔 그린다.
            Toast.makeText(c, "앱을 열어 트랙을 골라 주세요.", Toast.LENGTH_SHORT).show();
            update(c);
            return;
        }
        SharedPreferences sp = prefs(c);
        int index = p.getCurrentMediaItemIndex();
        switch (op) {
            case "toggle":
                if (p.getPlayWhenReady() && p.getPlaybackState() != Player.STATE_ENDED) {
                    p.pause();
                } else {
                    if (p.getPlaybackState() == Player.STATE_IDLE) p.prepare();
                    if (p.getPlaybackState() == Player.STATE_ENDED) p.seekTo(0);
                    p.play();
                }
                break;
            case "prev":
                if (index > 0) p.seekTo(index - 1, 0);
                else p.seekTo(0);
                break;
            case "next":
                if (index < p.getMediaItemCount() - 1) p.seekTo(index + 1, 0);
                break;
            case "back":
                p.seekTo(Math.max(0, p.getCurrentPosition() - sp.getInt("back", 10) * 1000L));
                break;
            case "fwd": {
                long target = p.getCurrentPosition() + sp.getInt("fwd", 10) * 1000L;
                long duration = p.getDuration();
                p.seekTo(duration > 0 ? Math.min(target, duration) : target);
                break;
            }
            case "mark":
                addMark(c, p);
                break;
            default:
                return;
        }
        update(c);
    }

    // ---- 북마크 ----
    // 북마크는 앱 화면(웹)이 저장한다. 위젯과 알림창에서 누른 북마크는 여기 모아 두었다가 앱이 열릴 때 넘긴다.

    static synchronized void addMark(Context c, Player p) {
        MediaItem item = p.getCurrentMediaItem();
        if (item == null) {
            return;
        }
        long position = Math.max(0, p.getCurrentPosition());
        try {
            JSONObject m = new JSONObject();
            m.put("uri", item.mediaId);
            CharSequence title = item.mediaMetadata.title;
            m.put("title", title == null ? "" : title.toString());
            m.put("folder", PlaybackService.queueFolder == null ? "" : PlaybackService.queueFolder);
            m.put("position", position);
            m.put("duration", Math.max(0, p.getDuration()));
            m.put("at", System.currentTimeMillis());
            SharedPreferences sp = prefs(c);
            JSONArray list = new JSONArray(sp.getString("marks", "[]"));
            list.put(m);
            sp.edit().putString("marks", list.toString()).commit();
            Toast.makeText(c, "북마크를 추가했습니다 · " + fmt(position), Toast.LENGTH_SHORT).show();
        } catch (JSONException e) {
            Toast.makeText(c, "북마크를 추가하지 못했습니다.", Toast.LENGTH_SHORT).show();
        }
    }

    /** 앱이 위젯에서 쌓인 북마크와 재생 요청을 가져간다. 가져가면 비운다. */
    static synchronized JSONObject take(Context c) throws JSONException {
        SharedPreferences sp = prefs(c);
        JSONObject out = new JSONObject();
        out.put("marks", new JSONArray(sp.getString("marks", "[]")));
        out.put("play", pendingPlay);
        out.put("player", pendingPlayer);
        pendingPlay = false;
        pendingPlayer = false;
        sp.edit().remove("marks").commit();
        return out;
    }

    // ---- 앨범아트 ----

    /** 앨범아트 숨기기를 켜고 끄면 같은 트랙이라도 그림을 다시 만든다. */
    static void reloadArt(Context c) {
        artUri = null;
        update(c);
    }

    private static void loadArt(Context c, String uri) {
        if (uri == null ? artUri == null : uri.equals(artUri)) {
            return;
        }
        artUri = uri;
        artFull = null;
        artBlur = null;
        artRound = null;
        artGlobe = null;
        artGlow = null;
        if (uri == null) {
            return;
        }
        boolean hide = PlaybackService.artHidden(c);
        boolean ball = ids(AppWidgetManager.getInstance(c), c, Glow.class).length > 0;
        artWorker.execute(() -> {
            Bitmap full = null, blur = null, round = null, globe = null;
            int[] glow = null;
            try {
                byte[] bytes = MusicPlayerPlugin.embeddedPicture(c, Uri.parse(uri));
                if (bytes != null) {
                    full = decode(bytes, ART_SIZE);
                    if (full != null) {
                        glow = WidgetArt.glow(full);
                        if (hide) {
                            full = ArtLoader.blurForWidget(full);
                        }
                        if (ball) globe = WidgetArt.globe(full);
                        blur = blur(full);
                        round = rounded(full, ART_SIZE * 6 / 100);
                    }
                }
            } catch (Exception ignored) {
                // 앨범아트가 없으면 음표와 테마 색으로 그린다.
            }
            Bitmap f = full, b = blur, r = round, o = globe;
            int[] g = glow;
            main.post(() -> {
                if (uri.equals(artUri) && hide == PlaybackService.artHidden(c)) {
                    artFull = f;
                    artBlur = b;
                    artRound = r;
                    artGlobe = o;
                    artGlow = g;
                    update(c);
                }
            });
        });
    }

    /** 큰 위젯은 앨범아트를 남는 공간에 맞춰 넣으므로, 그림 자체의 모서리를 둥글게 깎아 둔다. */
    private static Bitmap rounded(Bitmap src, float radius) {
        Bitmap out = Bitmap.createBitmap(src.getWidth(), src.getHeight(), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setShader(new BitmapShader(src, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
        canvas.drawRoundRect(new RectF(0, 0, src.getWidth(), src.getHeight()), radius, radius, paint);
        return out;
    }

    static Bitmap decode(byte[] bytes, int size) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = 1;
        while (Math.min(bounds.outWidth, bounds.outHeight) / (options.inSampleSize * 2) >= size) {
            options.inSampleSize *= 2;
        }
        Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        if (bitmap == null) {
            return null;
        }
        // 가운데를 정사각형으로 잘라 size에 맞춘다.
        int side = Math.min(bitmap.getWidth(), bitmap.getHeight());
        Bitmap square = Bitmap.createBitmap(bitmap, (bitmap.getWidth() - side) / 2, (bitmap.getHeight() - side) / 2, side, side);
        Bitmap out = Bitmap.createScaledBitmap(square, size, size, true);
        if (square != bitmap) square.recycle();
        if (out != bitmap) bitmap.recycle();
        return out;
    }

    /** 작게 줄인 뒤 상자 흐림을 세 번 걸면 가우스 흐림과 비슷해진다. 위젯이 늘려서 보여주며 더 부드러워진다. */
    private static Bitmap blur(Bitmap src) {
        return blur(src, BLUR_SIZE, 3);
    }

    /** n칸으로 줄여 반지름 r로 흐린다. r/n이 클수록 많이 흐려진다. */
    static Bitmap blur(Bitmap src, int n, int r) {
        Bitmap small = Bitmap.createScaledBitmap(src, n, n, true);
        int[] px = new int[n * n];
        small.getPixels(px, 0, n, 0, 0, n, n);
        int[] tmp = new int[n * n];
        for (int pass = 0; pass < 3; pass++) {
            boxBlur(px, tmp, n, r, true);
            boxBlur(tmp, px, n, r, false);
        }
        small.setPixels(px, 0, n, 0, 0, n, n);
        return small;
    }

    private static void boxBlur(int[] in, int[] out, int n, int r, boolean horizontal) {
        for (int line = 0; line < n; line++) {
            for (int i = 0; i < n; i++) {
                int a = 0, red = 0, g = 0, b = 0, count = 0;
                for (int k = -r; k <= r; k++) {
                    int j = Math.min(n - 1, Math.max(0, i + k));
                    int p = horizontal ? in[line * n + j] : in[j * n + line];
                    a += p >>> 24;
                    red += (p >> 16) & 0xFF;
                    g += (p >> 8) & 0xFF;
                    b += p & 0xFF;
                    count++;
                }
                int color = ((a / count) << 24) | ((red / count) << 16) | ((g / count) << 8) | (b / count);
                if (horizontal) out[line * n + i] = color;
                else out[i * n + line] = color;
            }
        }
    }

    private static String fmt(long ms) {
        long s = Math.max(0, ms / 1000), h = s / 3600, m = s % 3600 / 60;
        String mm = (h > 0 && m < 10 ? "0" : "") + m;
        return (h > 0 ? h + ":" + mm : (m < 10 ? "0" : "") + m) + ":" + (s % 60 < 10 ? "0" : "") + s % 60;
    }
}
