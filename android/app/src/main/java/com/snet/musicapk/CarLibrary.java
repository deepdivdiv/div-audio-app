package com.snet.musicapk;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.icu.text.Collator;
import android.icu.text.RuleBasedCollator;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import androidx.annotation.Nullable;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.session.MediaConstants;
import java.io.IOException;
import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 안드로이드 오토의 차 화면에 보일 목록. 화면은 구글이 그리고 앱은 이름과 그림만 넘긴다.
 * 탭 4개(차 화면의 한도): 이어 듣기, 폴더, 앨범, 재생목록.
 *
 * 항목 이름(mediaId): 탭은 tab:…, 들어가는 목록은 b␁경로, 이어 듣기는 r␁경로, 트랙은 t␁경로␁트랙 주소.
 * 경로는 앱 화면(웹)과 같은 것을 쓴다(폴더 경로, lib:album:…, pl:…). 그래야 이어 듣기 위치가 폰과 차에서 같다.
 * 파일을 읽으므로 메인 스레드에서 부르지 않는다.
 */
final class CarLibrary {

    static final String ROOT = "root";
    private static final String RECENT = "tab:recent", FOLDERS = "tab:folders", ALBUMS = "tab:albums", PLAYLISTS = "tab:playlists", TIP = "tip";
    private static final char SEP = '\u0001';
    private static final long LIBRARY_MS = 120_000;
    /** 한 번에 보내는 양에 한도(256KB)가 있어 트랙이 많으면 뒤가 잘린다. 이보다 많으면 PART개씩 묶어 보여 준다. */
    private static final int MANY = 150, PART = 100;
    /**
     * 앱에 든 샘플 트랙(res/raw/daa_sample*.ogg, 직접 합성한 피아노 소리). 폰에 트랙이 없거나 폴더를 연결하지 않아
     * 차 화면에 보일 것이 없을 때만 나온다. 안드로이드 오토 심사는 준비 없이 연결해 보므로 이것이 없으면 '콘텐츠를 불러오지 못함'으로 떨어진다.
     */
    static final String SAMPLE = "sample:";
    private static final String[][] SAMPLES = {
        { "daa_sample1", "샘플 트랙 1 · 아침", "75000" },
        { "daa_sample2", "샘플 트랙 2 · 산책", "80000" },
        { "daa_sample3", "샘플 트랙 3 · 밤", "90000" },
    };

    static final class Track {
        String uri, title, shown, artist = "", dir = "";
        long duration, number;
    }

    /** 이어서 재생되는 한 묶음: 폴더, 앨범, 재생목록 */
    static final class Group {
        final String path;
        String name = "", artist = "";
        final List<Track> tracks = new ArrayList<>();

        Group(String path, String name) {
            this.path = path;
            this.name = name;
        }
    }

    /** 재생할 묶음과 시작할 곳 */
    static final class Start {
        Group group;
        int index;
        long position;
    }

    private final Context context;
    private final ResumeStore resume;
    private final Comparator<Object> exact = collator(Collator.TERTIARY), loose = collator(Collator.PRIMARY);
    private JSONArray library;
    private List<Group> albums; // library로 만든 것. 정렬이 오래 걸려서 함께 기억한다.
    private long libraryAt;

    CarLibrary(Context context) {
        this.context = context.getApplicationContext();
        resume = new ResumeStore(context);
    }

    // ---- 정렬: www/libutil.js와 같은 순서. 앱을 열었을 때 트랙 순서가 달라지지 않게 한다 ----

    private static Comparator<Object> collator(int strength) {
        Collator c = Collator.getInstance(Locale.KOREAN);
        c.setStrength(strength);
        if (c instanceof RuleBasedCollator) {
            ((RuleBasedCollator) c).setNumericCollation(true);
        }
        return c.freeze(); // 여러 스레드에서 함께 쓴다.
    }

    /** 한글, 영어, 그 외 */
    static int rank(String name) {
        String s = name.trim();
        char c = s.isEmpty() ? 0 : s.charAt(0);
        return c >= 0xAC00 && c <= 0xD7A3 ? 0 : (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ? 1 : 2;
    }

    private int byName(String a, String b) {
        int d = rank(a) - rank(b);
        return d != 0 ? d : loose.compare(a, b);
    }

    private int inOrder(Track a, Track b) {
        int d = exact.compare(a.dir, b.dir);
        if (d == 0) d = Long.compare(a.number, b.number);
        return d != 0 ? d : byName(a.title, b.title);
    }

    private static String label(String value) {
        return value.isEmpty() ? "알 수 없음" : value;
    }

    // ---- 읽기 ----

    private boolean canReadLibrary() {
        if (!BuildConfig.STORE) {
            return true;
        }
        String permission = Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_AUDIO : Manifest.permission.READ_EXTERNAL_STORAGE;
        return context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private synchronized JSONArray library() {
        if (library != null && SystemClock.elapsedRealtime() - libraryAt < LIBRARY_MS) {
            return library;
        }
        JSONArray kept = new JSONArray();
        if (canReadLibrary()) {
            JSONArray all = LibraryScanner.scan(context);
            List<String> roots = BuildConfig.STORE ? TreeBrowser.rootPaths(context) : null;
            for (int i = 0; i < all.length(); i++) {
                JSONObject t = all.optJSONObject(i);
                if (t != null && (roots == null || TreeBrowser.under(roots, t.optString("dir")))) {
                    kept.put(t);
                }
            }
        }
        library = kept.length() > 0 ? kept : null; // 비었으면 기억하지 않는다. 폰에서 방금 폴더를 연결했을 수 있다.
        albums = null;
        libraryAt = SystemClock.elapsedRealtime();
        return kept;
    }

    private static Track track(JSONObject t) {
        Track out = new Track();
        out.uri = t.optString("uri");
        out.title = t.optString("title");
        String tag = t.optString("tag");
        out.shown = tag.isEmpty() ? out.title : tag;
        out.duration = t.optLong("duration");
        out.dir = t.optString("dir");
        out.number = t.optLong("track");
        out.artist = t.optString("albumArtist").isEmpty() ? t.optString("artist") : t.optString("albumArtist");
        return out;
    }

    private static void fill(Group group, @Nullable JSONArray tracks) {
        for (int i = 0; tracks != null && i < tracks.length(); i++) {
            JSONObject t = tracks.optJSONObject(i);
            if (t != null && !t.optString("uri").isEmpty()) {
                group.tracks.add(track(t));
            }
        }
    }

    /**
     * 앱 화면(JavaScript)이 쓰는 앨범 번호. 안드로이드의 번호는 19자리까지 있어서 JavaScript에서는 끝자리가 반올림된다.
     * 경로가 글자까지 같아야 이어 듣기 위치와 목록이 폰과 차에서 이어진다.
     */
    static String webNumber(long id) {
        double value = (double) id;
        for (int digits = 15; id != 0 && digits < 18; digits++) {
            BigDecimal rounded = new BigDecimal(value).round(new MathContext(digits, RoundingMode.HALF_EVEN));
            if (rounded.doubleValue() == value) {
                return rounded.toBigInteger().toString();
            }
        }
        return id == 0 ? "" : Long.toString(id);
    }

    private synchronized List<Group> albums() {
        JSONArray all = library();
        if (albums != null) {
            return albums;
        }
        Map<String, Group> map = new LinkedHashMap<>();
        for (int i = 0; i < all.length(); i++) {
            JSONObject t = all.optJSONObject(i);
            String album = t.optString("album"), key = webNumber(t.optLong("albumId")) + SEP + album;
            map.computeIfAbsent(key, k -> new Group("lib:album:" + k, label(album))).tracks.add(track(t));
        }
        List<Group> list = new ArrayList<>(map.values());
        for (Group g : list) {
            g.tracks.sort(this::inOrder);
            g.artist = label(g.tracks.get(0).artist);
        }
        list.sort((a, b) -> byName(a.name, b.name));
        albums = list;
        return list;
    }

    private List<Group> playlists() {
        List<Group> out = new ArrayList<>();
        JSONArray list = QueueStore.mirror(context).optJSONArray("playlists");
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject p = list.optJSONObject(i);
            Group g = new Group("pl:" + p.optString("id"), p.optString("name"));
            fill(g, p.optJSONArray("tracks"));
            if (!g.tracks.isEmpty()) {
                out.add(g);
            }
        }
        return out;
    }

    @Nullable
    private static Group find(List<Group> list, String path) {
        for (Group g : list) {
            if (g.path.equals(path)) {
                return g;
            }
        }
        return null;
    }

    /** 아티스트나 장르에서 듣던 것. 앨범 이름 순서, 앨범 안에서는 트랙 순서 */
    private Group byField(String path, String field, String value) {
        Group g = new Group(path, value);
        Map<Track, String> albumOf = new java.util.IdentityHashMap<>();
        JSONArray all = library();
        for (int i = 0; i < all.length(); i++) {
            JSONObject t = all.optJSONObject(i);
            if (label(t.optString(field)).equals(value)) {
                Track k = track(t);
                albumOf.put(k, label(t.optString("album")));
                g.tracks.add(k);
            }
        }
        g.tracks.sort((a, b) -> {
            int d = byName(albumOf.get(a), albumOf.get(b));
            return d != 0 ? d : inOrder(a, b);
        });
        return g;
    }

    /** 경로의 트랙 전체. 찾지 못하면 null */
    @Nullable
    private Group open(String path) {
        Group g = null;
        try {
            if (path.equals(SAMPLE)) {
                return sample();
            } else if (path.startsWith("pl:")) {
                g = find(playlists(), path);
            } else if (path.startsWith("lib:album:")) {
                g = find(albums(), path);
            } else if (path.startsWith("lib:artist:")) {
                g = byField(path, "artist", path.substring(11));
            } else if (path.startsWith("lib:genre:")) {
                g = byField(path, "genre", path.substring(10));
            } else if (!path.startsWith("lib:")) {
                JSONObject dir = FileBrowser.list(context, path, FileBrowser.QUICK);
                g = new Group(path, dir.optString("name"));
                fill(g, dir.optJSONArray("tracks"));
            }
        } catch (IOException | JSONException | RuntimeException e) {
            g = null; // 폴더가 사라졌거나 연결이 끊겼다.
        }
        if (g == null || g.tracks.isEmpty()) {
            Group last = lastQueue();
            return last != null && last.path.equals(path) ? last : null;
        }
        return g;
    }

    private Group sample() {
        Group g = new Group(SAMPLE, "샘플 트랙");
        g.artist = "DIV AUDIO APP";
        for (String[] s : SAMPLES) {
            Track t = new Track();
            t.uri = "android.resource://" + context.getPackageName() + "/raw/" + s[0];
            t.title = t.shown = s[1];
            t.artist = g.artist;
            t.duration = Long.parseLong(s[2]);
            g.tracks.add(t);
        }
        return g;
    }

    static boolean isSample(@Nullable String path) {
        return SAMPLE.equals(path);
    }

    @Nullable
    private Group lastQueue() {
        JSONObject saved = QueueStore.load(context);
        if (saved == null) {
            return null;
        }
        Group g = new Group(saved.optString("folder"), saved.optString("name"));
        fill(g, saved.optJSONArray("tracks"));
        return g.tracks.isEmpty() ? null : g;
    }

    // ---- 재생할 것 고르기 ----

    private Start resumeAt(Group g) {
        Start s = new Start();
        s.group = g;
        String last = resume.lastUri(g.path);
        s.index = Math.max(0, indexOf(g, last));
        s.position = resume.position(g.tracks.get(s.index).uri);
        return s;
    }

    private static int indexOf(Group g, @Nullable String uri) {
        for (int i = 0; i < g.tracks.size(); i++) {
            if (g.tracks.get(i).uri.equals(uri)) {
                return i;
            }
        }
        return -1;
    }

    /**
     * 마지막으로 듣던 목록과 위치. 앱이 꺼져 있을 때 차가 '재생'을 보내면 이것을 튼다. 아직 들은 것이 없으면 첫 작품을,
     * 폰에 트랙이 하나도 없으면 샘플 트랙을 튼다.
     */
    Start last() {
        Group g = lastQueue();
        if (g == null) {
            List<Group> all = new ArrayList<>(playlists());
            all.addAll(albums());
            g = all.isEmpty() ? sample() : all.get(0);
        }
        return resumeAt(g);
    }

    /** 재생할 것이 없을 때 차 화면에 보일 말. 폰을 봐야 하는 일이면 세운 뒤에 하라고 함께 알린다. */
    String emptyReason() {
        if (BuildConfig.STORE && TreeBrowser.roots(context).isEmpty()) {
            return "연결한 폴더가 없습니다. 안전한 곳에 세운 뒤 폰에서 DIV AUDIO APP을 열어 폴더를 연결해 주세요.";
        }
        return library().length() == 0 && lastQueue() == null
            ? "재생할 트랙이 없습니다. 안전한 곳에 세운 뒤 폰에서 DIV AUDIO APP을 열어 확인해 주세요."
            : "이 트랙을 찾지 못했습니다. 다른 트랙을 골라 주세요.";
    }

    /** 빈 탭에 놓는 안내. 누르면 재생할 것이 없는 까닭(emptyReason)을 알린다. */
    private MediaItem tip(String title, String sub) {
        return item(TIP, title, sub, icon(R.drawable.car_info), true, new Bundle());
    }

    private MediaItem connectTip() {
        return tip("폰에서 폴더를 연결해 주세요", "안전한 곳에 세운 뒤 DIV AUDIO APP을 열어 주세요");
    }

    /** 보일 것이 없는 탭: 바로 들어 볼 수 있는 샘플 트랙과, 내 트랙을 보려면 할 일 */
    private void addEmpty(List<MediaItem> out, MediaItem tip) {
        out.add(item("b" + SEP + SAMPLE, "샘플 트랙", "앱에 들어 있는 트랙 3개", icon(R.drawable.car_album), false, small(null)));
        out.add(tip);
    }

    static boolean handles(MediaItem item) {
        String id = item.mediaId;
        return id.equals(TIP) || id.startsWith("r" + SEP) || id.startsWith("t" + SEP) || item.requestMetadata.searchQuery != null;
    }

    /** 차 화면에서 누른 항목이나 말로 부탁한 것 */
    @Nullable
    Start start(MediaItem item) {
        String id = item.mediaId;
        if (id.equals(TIP)) {
            return null;
        }
        if (id.startsWith("r" + SEP)) {
            Group g = open(id.substring(2));
            return g == null ? null : resumeAt(g);
        }
        if (id.startsWith("t" + SEP)) {
            int cut = id.lastIndexOf(SEP);
            Group g = open(id.substring(2, cut));
            int at = g == null ? -1 : indexOf(g, id.substring(cut + 1));
            if (at < 0) {
                return null;
            }
            Start s = new Start();
            s.group = g;
            s.index = at;
            s.position = resume.position(g.tracks.get(at).uri);
            return s;
        }
        String query = item.requestMetadata.searchQuery;
        List<Start> found = query == null || squash(query).isEmpty() ? new ArrayList<>() : search(query);
        return found.isEmpty() ? last() : found.get(0); // 못 찾았거나 "틀어 줘"라고만 했으면 듣던 것을 잇는다.
    }

    // ---- 찾기 ----

    static String squash(String text) {
        return text.toLowerCase(Locale.ROOT).replaceAll("\\s+", "");
    }

    /** 이름이 똑같은 것, 이름에 들어 있는 것, 트랙 순서 */
    private List<Start> search(String query) {
        String q = squash(query);
        List<Start> same = new ArrayList<>(), part = new ArrayList<>(), songs = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        List<Group> groups = new ArrayList<>(playlists());
        List<Group> albums = albums();
        if (groups.isEmpty() && albums.isEmpty()) {
            albums = java.util.Collections.singletonList(sample()); // 폰에 트랙이 없으면 샘플 트랙에서 찾는다.
        }
        groups.addAll(albums);
        JSONArray recents = QueueStore.recents(context);
        for (int i = 0; i < recents.length(); i++) {
            JSONObject r = recents.optJSONObject(i);
            if (squash(r.optString("name")).contains(q)) {
                Group g = open(r.optString("folder"));
                if (g != null) {
                    groups.add(0, g);
                }
            }
        }
        for (Group g : groups) {
            String name = squash(g.name);
            if ((name.contains(q) || squash(g.artist).contains(q)) && seen.add(g.path)) {
                (name.equals(q) ? same : part).add(resumeAt(g));
            }
        }
        for (Group g : albums) {
            for (int i = 0; i < g.tracks.size(); i++) {
                Track t = g.tracks.get(i);
                if (squash(t.shown).contains(q) || squash(t.title).contains(q)) {
                    Start s = new Start();
                    s.group = g;
                    s.index = i;
                    s.position = resume.position(t.uri);
                    songs.add(s);
                }
            }
        }
        same.addAll(part);
        same.addAll(songs);
        return same;
    }

    List<MediaItem> results(String query) {
        List<MediaItem> out = new ArrayList<>();
        Set<String> groups = new HashSet<>();
        String q = squash(query);
        for (Start s : q.isEmpty() ? new ArrayList<Start>() : search(query)) {
            Group g = s.group;
            boolean whole = squash(g.name).contains(q) || squash(g.artist).contains(q);
            if (whole && groups.add(g.path)) {
                out.add(item("r" + SEP + g.path, g.name, g.artist, g.tracks.get(0).uri, true, new Bundle()));
            } else {
                out.add(trackItem(g, g.tracks.get(s.index)));
            }
        }
        return out;
    }

    // ---- 차 화면에 보일 목록 ----

    private static MediaItem item(String id, String title, @Nullable String sub, @Nullable Uri art, boolean playable, Bundle extras) {
        return new MediaItem.Builder().setMediaId(id).setMediaMetadata(new MediaMetadata.Builder()
            .setTitle(title).setSubtitle(sub).setArtworkUri(art)
            .setIsPlayable(playable).setIsBrowsable(!playable)
            .setMediaType(playable ? MediaMetadata.MEDIA_TYPE_AUDIO_BOOK_CHAPTER : MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
            .setExtras(extras).build()).build();
    }

    private MediaItem item(String id, String title, @Nullable String sub, @Nullable String artOf, boolean playable, Bundle extras) {
        return item(id, title, sub, artOf == null ? null : ArtProvider.uriFor(context, artOf), playable, extras);
    }

    private Uri icon(int id) {
        return Uri.parse("android.resource://" + context.getPackageName() + "/drawable/" + context.getResources().getResourceEntryName(id));
    }

    private static Bundle under(@Nullable String group) {
        Bundle b = new Bundle();
        if (group != null) {
            b.putString(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_GROUP_TITLE, group);
        }
        return b;
    }

    /** 표지 대신 아이콘이 나오는 줄. 차 화면이 아이콘을 표지만큼 키우지 않고 작게 그린다. */
    private static Bundle small(@Nullable String group) {
        Bundle b = under(group);
        b.putInt(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_SINGLE_ITEM, MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_CATEGORY_LIST_ITEM);
        return b;
    }

    /** 앨범은 표지를 크게(격자), 나머지는 목록으로 */
    private static Bundle style(boolean grid) {
        Bundle b = new Bundle();
        b.putInt(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_BROWSABLE,
            grid ? MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM : MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM);
        b.putInt(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_PLAYABLE, MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM);
        return b;
    }

    static MediaItem root() {
        return item(ROOT, "DIV AUDIO APP", null, (Uri) null, false, style(false));
    }

    static String time(long ms) {
        long s = ms / 1000;
        return s >= 3600 ? String.format(Locale.ROOT, "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String.format(Locale.ROOT, "%d:%02d", s / 60, s % 60);
    }

    /** 들은 만큼을 차 화면의 진행 표시로 */
    private Bundle progress(Bundle b, String uri, long duration) {
        long at = resume.position(uri);
        boolean done = at == 0 && resume.done(uri);
        b.putInt(MediaConstants.EXTRAS_KEY_COMPLETION_STATUS, done ? MediaConstants.EXTRAS_VALUE_COMPLETION_STATUS_FULLY_PLAYED
            : at > 0 ? MediaConstants.EXTRAS_VALUE_COMPLETION_STATUS_PARTIALLY_PLAYED : MediaConstants.EXTRAS_VALUE_COMPLETION_STATUS_NOT_PLAYED);
        if (at > 0 && duration > 0) {
            b.putDouble(MediaConstants.EXTRAS_KEY_COMPLETION_PERCENTAGE, Math.min(1.0, (double) at / duration));
        }
        return b;
    }

    private MediaItem trackItem(Group g, Track t) {
        return item("t" + SEP + g.path + SEP + t.uri, t.shown, t.duration > 0 ? time(t.duration) : null, t.uri, true, progress(new Bundle(), t.uri, t.duration));
    }

    /** 묶음을 열었을 때: 듣던 트랙이 있으면 맨 위에 '이어 듣기' */
    private void addTracks(List<MediaItem> out, Group g) {
        int at = indexOf(g, resume.lastUri(g.path));
        if (at >= 0) {
            Track t = g.tracks.get(at);
            long position = resume.position(t.uri);
            String sub = position > 0 ? t.shown + " · " + time(position) : t.shown;
            out.add(item("r" + SEP + g.path, "이어 듣기", sub, t.uri, true, progress(new Bundle(), t.uri, t.duration)));
        }
        if (g.tracks.size() > MANY) {
            for (int from = 0; from < g.tracks.size(); from += PART) {
                int to = Math.min(g.tracks.size(), from + PART);
                String sub = g.tracks.get(from).shown + " ~ " + g.tracks.get(to - 1).shown;
                out.add(item("c" + SEP + from + SEP + g.path, "트랙 " + (from + 1) + "~" + to, sub, icon(R.drawable.car_playlist), false, small(null)));
            }
            return;
        }
        for (Track t : g.tracks) {
            out.add(trackItem(g, t));
        }
    }

    private void addFolder(List<MediaItem> out, String path) throws IOException, JSONException {
        JSONObject dir = FileBrowser.list(context, path, FileBrowser.QUICK);
        JSONArray dirs = dir.getJSONArray("dirs"), zips = dir.getJSONArray("zips"), tracks = dir.getJSONArray("tracks");
        if (path.isEmpty() && dirs.length() == 1 && zips.length() + tracks.length() == 0) {
            addFolder(out, dirs.getJSONObject(0).getString("path")); // 연결한 폴더가 하나면 바로 그 안을 보여 준다.
            return;
        }
        for (JSONArray list : new JSONArray[] { dirs, zips }) {
            for (int i = 0; i < list.length(); i++) {
                JSONObject d = list.getJSONObject(i);
                out.add(item("b" + SEP + d.getString("path"), ZipLibrary.isZip(d.getString("name")) ? ZipLibrary.stripExtension(d.getString("name")) : d.getString("name"),
                    null, icon(R.drawable.car_folder), false, small(null)));
            }
        }
        Group g = new Group(dir.optString("path", path), dir.optString("name"));
        fill(g, tracks);
        addTracks(out, g);
    }

    List<MediaItem> children(String id) {
        List<MediaItem> out = new ArrayList<>();
        JSONObject mirror = QueueStore.mirror(context);
        try {
            switch (id) {
                case ROOT:
                    out.add(item(RECENT, "이어 듣기", null, icon(R.drawable.car_resume), false, style(false)));
                    out.add(item(FOLDERS, "폴더", null, icon(R.drawable.car_folder), false, style(false)));
                    out.add(item(ALBUMS, "앨범", null, icon(R.drawable.car_album), false, style(true)));
                    out.add(item(PLAYLISTS, "재생목록", null, icon(R.drawable.car_playlist), false, style(false)));
                    break;
                case RECENT: {
                    JSONArray list = QueueStore.recents(context);
                    for (int i = 0; i < list.length(); i++) {
                        JSONObject r = list.getJSONObject(i);
                        String uri = r.getString("uri"), name = r.optString("name");
                        out.add(item("r" + SEP + r.getString("folder"), name.isEmpty() ? r.optString("title") : name, r.optString("title"), uri, true,
                            progress(new Bundle(), uri, r.optLong("duration"))));
                    }
                    break;
                }
                case FOLDERS: {
                    if (BuildConfig.STORE && TreeBrowser.roots(context).isEmpty()) {
                        break; // 아래에서 샘플 트랙과 폴더 연결 안내를 놓는다.
                    }
                    JSONArray favs = mirror.optJSONArray("favorites");
                    for (int i = 0; favs != null && i < favs.length(); i++) {
                        JSONObject f = favs.getJSONObject(i);
                        out.add(item("b" + SEP + f.getString("path"), f.optString("name"), null, icon(R.drawable.car_folder), false, small("즐겨찾기")));
                    }
                    int from = out.size();
                    addFolder(out, "");
                    if (from > 0) {
                        for (int i = from; i < out.size(); i++) {
                            MediaItem m = out.get(i);
                            Bundle b = new Bundle(m.mediaMetadata.extras);
                            b.putAll(under("모든 폴더"));
                            out.set(i, m.buildUpon().setMediaMetadata(m.mediaMetadata.buildUpon().setExtras(b).build()).build());
                        }
                    }
                    break;
                }
                case ALBUMS: {
                    JSONArray saved = mirror.optJSONArray("albumFavs");
                    JSONObject covers = mirror.optJSONObject("albumCovers");
                    Set<String> favs = new HashSet<>();
                    for (int i = 0; saved != null && i < saved.length(); i++) {
                        favs.add(saved.optString(i));
                    }
                    List<MediaItem> rest = new ArrayList<>();
                    List<Group> albums = albums();
                    boolean split = albums.stream().anyMatch(a -> favs.contains(a.name + SEP + a.artist));
                    for (Group a : albums) {
                        String key = a.name + SEP + a.artist;
                        boolean fav = favs.contains(key);
                        JSONObject cover = covers == null ? null : covers.optJSONObject(key);
                        int at = cover == null ? -1 : indexOf(a, cover.optString("uri"));
                        (fav ? out : rest).add(item("b" + SEP + a.path, a.name, a.artist, a.tracks.get(Math.max(0, at)).uri, false,
                            under(!split ? null : fav ? "즐겨찾기" : "모든 앨범")));
                    }
                    out.addAll(rest);
                    break;
                }
                case PLAYLISTS:
                    for (Group p : playlists()) {
                        out.add(item("b" + SEP + p.path, p.name, "트랙 " + p.tracks.size() + "개", p.tracks.get(0).uri, false, under(null)));
                    }
                    break;
                default: {
                    if (id.startsWith("c" + SEP)) {
                        int cut = id.indexOf(SEP, 2), from = Integer.parseInt(id.substring(2, cut));
                        Group g = open(id.substring(cut + 1));
                        for (int i = from; g != null && i < Math.min(g.tracks.size(), from + PART); i++) {
                            out.add(trackItem(g, g.tracks.get(i)));
                        }
                        break;
                    }
                    if (!id.startsWith("b" + SEP)) {
                        break;
                    }
                    String path = id.substring(2);
                    if (path.startsWith("lib:") || path.startsWith("pl:") || isSample(path)) {
                        Group g = open(path);
                        if (g != null) {
                            addTracks(out, g);
                        }
                    } else {
                        addFolder(out, path);
                    }
                }
            }
        } catch (IOException | JSONException | RuntimeException e) {
            // 연결이 끊긴 폴더다. 읽은 데까지만 보여 준다.
        }
        if (out.isEmpty()) {
            boolean unlinked = BuildConfig.STORE && TreeBrowser.roots(context).isEmpty();
            MediaItem tip = unlinked && !id.equals(PLAYLISTS) ? connectTip()
                : id.equals(RECENT) ? tip("아직 들은 작품이 없습니다", "폴더나 앨범에서 골라 들으면 여기에 나옵니다")
                : id.equals(ALBUMS) ? tip("앨범이 없습니다", "폴더 탭에서 골라 주세요")
                : id.equals(PLAYLISTS) ? tip("재생목록이 없습니다", "폰의 앱에서 만든 재생목록이 나옵니다")
                : tip("재생할 트랙이 없습니다", "다른 폴더를 골라 주세요");
            if (id.equals(RECENT) || id.equals(FOLDERS) || id.equals(ALBUMS) || id.equals(PLAYLISTS)) {
                addEmpty(out, tip); // 탭이 비었으면 샘플 트랙을 함께 놓는다. 폴더 안이 빈 것은 안내만.
            } else {
                out.add(tip);
            }
        }
        return out;
    }

    /** 플레이어에 넣을 트랙. 앱 화면이 넣는 것과 같은 모양이다. */
    static List<MediaItem> playable(Group g) {
        List<MediaItem> out = new ArrayList<>(g.tracks.size());
        for (Track t : g.tracks) {
            out.add(new MediaItem.Builder().setMediaId(t.uri).setUri(t.uri)
                .setMediaMetadata(new MediaMetadata.Builder().setTitle(t.title).build()).build());
        }
        return out;
    }

    static JSONArray json(Group g) {
        JSONArray out = new JSONArray();
        try {
            for (Track t : g.tracks) {
                out.put(new JSONObject().put("uri", t.uri).put("title", t.title).put("duration", t.duration));
            }
        } catch (JSONException ignored) {
            // 글자와 숫자만 넣으므로 일어나지 않는다.
        }
        return out;
    }
}
