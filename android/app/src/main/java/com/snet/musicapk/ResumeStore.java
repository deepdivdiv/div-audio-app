package com.snet.musicapk;

import android.content.ContentUris;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.provider.MediaStore;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 곡별 들은 위치와 폴더별 마지막 곡을 저장한다.
 * 재생 서비스가 직접 쓰기 때문에 화면이 꺼져 있거나 앱 화면이 정리되어도 위치를 잃지 않는다.
 *
 * 같은 파일이라도 폴더 탭은 문서 주소, 앨범 탭은 미디어 저장소 번호로 부른다. 그래서 들은 위치(p:)와
 * 다 들음(d:)은 주소가 아니라 실제 파일 경로로 저장해 어디서 들어도 진행률이 같게 한다.
 */
final class ResumeStore {

    /** 곡이 이만큼 남았으면 다 들은 것으로 본다. */
    static final long END_MARGIN_MS = 3000;

    private static final String DOCUMENTS = "content://com.android.externalstorage.documents/";
    private static final String MEDIA = "content://media/";
    /** 미디어 저장소 주소 → 파일 경로. 라이브러리를 읽을 때 한꺼번에 채운다. */
    private static final Map<String, String> mediaPaths = new ConcurrentHashMap<>();
    private static boolean migrated;
    private static String internal = "/storage/emulated/0"; // 내장 메모리(둘째 사용자·업무 프로필이면 번호가 다르다)

    private final Context context;
    private final SharedPreferences prefs;

    ResumeStore(Context context) {
        this.context = context.getApplicationContext();
        prefs = context.getSharedPreferences("resume", Context.MODE_PRIVATE);
        synchronized (ResumeStore.class) {
            if (!migrated) {
                internal = android.os.Environment.getExternalStorageDirectory().getPath();
                migrated = true;
                migrate();
            }
        }
    }

    // ---- 같은 파일은 같은 이름으로 ----

    /** 문서 주소와 file 주소를 파일 경로로 바꾼다. 경로를 알 수 없는 주소(미디어 저장소, 다른 앱)는 그대로 돌려준다. */
    static String filePath(String uri) {
        try {
            if (uri.startsWith("file://")) {
                return decode(uri.substring(7));
            }
            int at = uri.startsWith(DOCUMENTS) ? uri.lastIndexOf("/document/") : -1;
            if (at < 0) {
                return uri;
            }
            String id = decode(uri.substring(at + 10));
            int colon = id.indexOf(':');
            if (colon <= 0) {
                return uri;
            }
            String volume = id.substring(0, colon), rest = id.substring(colon + 1);
            String root = volume.equals("primary") ? internal : volume.equals("home") ? internal + "/Documents" : "/storage/" + volume;
            return rest.isEmpty() ? root : root + "/" + rest;
        } catch (Exception e) {
            return uri;
        }
    }

    private static String decode(String s) throws java.io.UnsupportedEncodingException {
        return URLDecoder.decode(s.replace("+", "%2B"), "UTF-8"); // '+'가 빈칸으로 바뀌지 않게 한다.
    }

    /** 라이브러리를 읽으면서 알게 된 경로 */
    static void learn(String mediaUri, String path) {
        if (!path.isEmpty()) {
            mediaPaths.put(mediaUri, path);
        }
    }

    String key(String uri) {
        if (!uri.startsWith(MEDIA)) {
            return filePath(uri);
        }
        String path = mediaPaths.get(uri);
        if (path == null) {
            lookUp(java.util.Collections.singletonList(uri));
            path = mediaPaths.get(uri);
        }
        return path == null ? uri : path;
    }

    private void lookUp(List<String> uris) {
        Uri collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        for (int from = 0; from < uris.size(); from += 400) {
            Map<Long, List<String>> ids = new HashMap<>();
            for (String uri : uris.subList(from, Math.min(uris.size(), from + 400))) {
                try {
                    ids.computeIfAbsent(ContentUris.parseId(Uri.parse(uri)), k -> new ArrayList<>()).add(uri);
                } catch (RuntimeException ignored) {
                    // 번호가 없는 주소다.
                }
            }
            if (ids.isEmpty()) {
                continue;
            }
            String in = ids.keySet().toString().replace('[', '(').replace(']', ')');
            String[] columns = { MediaStore.Audio.Media._ID, MediaStore.Audio.Media.DATA };
            try (Cursor c = context.getContentResolver().query(collection, columns, MediaStore.Audio.Media._ID + " IN " + in, null, null)) {
                while (c != null && c.moveToNext()) {
                    String path = c.getString(1);
                    List<String> same = ids.get(c.getLong(0));
                    if (path != null && same != null) {
                        for (String uri : same) {
                            learn(uri, path);
                        }
                    }
                }
            } catch (RuntimeException ignored) {
                // 오디오 읽기 권한이 아직 없다. 권한을 받아 라이브러리를 읽은 뒤 다시 옮긴다.
                return;
            }
        }
    }

    /**
     * 예전에 주소로 저장한 위치를 파일 경로로 옮긴다. 폴더와 앨범에서 따로 들은 기록이 둘 다 있으면 더 많이 들은 쪽을 남긴다.
     * 경로를 알 수 없는 것은 그대로 두었다가 다음에 다시 시도한다.
     */
    void migrate() {
        Map<String, ?> all = prefs.getAll();
        Set<String> uris = new HashSet<>();
        List<String> media = new ArrayList<>();
        for (String k : all.keySet()) {
            if (!k.startsWith("p:") && !k.startsWith("d:")) {
                continue;
            }
            String uri = k.substring(2);
            if ((uri.startsWith("content:") || uri.startsWith("file:")) && uris.add(uri) && uri.startsWith(MEDIA) && !mediaPaths.containsKey(uri)) {
                media.add(uri);
            }
        }
        if (uris.isEmpty()) {
            return;
        }
        lookUp(media);
        Map<String, String> keys = new HashMap<>();
        for (String uri : uris) {
            String known = uri.startsWith(MEDIA) ? mediaPaths.get(uri) : filePath(uri);
            if (known != null && !known.equals(uri)) {
                keys.put(uri, known);
            }
        }
        apply(all, merged(all, keys));
    }

    /** 주소로 된 기록을 경로로 합친 결과. 값이 null이면 지울 것이다. */
    static Map<String, Object> merged(Map<String, ?> all, Map<String, String> keys) {
        Map<String, Object> out = new HashMap<>();
        Map<String, List<String>> groups = new HashMap<>();
        for (Map.Entry<String, String> e : keys.entrySet()) {
            groups.computeIfAbsent(e.getValue(), k -> new ArrayList<>()).add(e.getKey());
        }
        for (Map.Entry<String, List<String>> g : groups.entrySet()) {
            String path = g.getKey();
            List<String> names = g.getValue();
            names.add(path);
            long far = 0;
            boolean done = false, whole = false;
            for (String name : names) {
                Object p = all.get("p:" + name);
                boolean d = Boolean.TRUE.equals(all.get("d:" + name));
                long at = p instanceof Long ? (Long) p : 0;
                far = Math.max(far, at);
                done |= d;
                whole |= d && at == 0; // 끝까지 듣고 다시 듣지 않은 기록
                out.put("p:" + name, null);
                out.put("d:" + name, null);
            }
            out.put("p:" + path, far > 0 && !whole ? (Object) far : null);
            out.put("d:" + path, done ? (Object) true : null);
        }
        return out;
    }

    private void apply(Map<String, ?> all, Map<String, Object> changes) {
        SharedPreferences.Editor edit = prefs.edit();
        for (Map.Entry<String, Object> e : changes.entrySet()) {
            if (e.getValue() instanceof Long) {
                edit.putLong(e.getKey(), (Long) e.getValue());
            } else if (e.getValue() != null) {
                edit.putBoolean(e.getKey(), true);
            } else if (all.containsKey(e.getKey())) {
                edit.remove(e.getKey());
            }
        }
        edit.apply();
    }

    /** 앱에서 파일이나 폴더 이름을 바꾸면 들은 위치도 새 경로로 옮긴다. */
    void renamed(String from, String to) {
        if (from.equals(to) || !from.startsWith("/") || !to.startsWith("/")) {
            return;
        }
        Map<String, ?> all = prefs.getAll();
        Map<String, Object> changes = new HashMap<>();
        for (Map.Entry<String, ?> e : all.entrySet()) {
            String k = e.getKey();
            if (!k.startsWith("p:") && !k.startsWith("d:")) {
                continue;
            }
            String path = k.substring(2);
            if (path.equals(from) || path.startsWith(from + "/")) {
                changes.putIfAbsent(k, null);
                changes.put(k.substring(0, 2) + to + path.substring(from.length()), e.getValue());
            }
        }
        mediaPaths.clear();
        apply(all, changes);
    }

    // ---- 위치 ----

    static boolean finished(long position, long duration) {
        return duration > 0 && position >= duration - END_MARGIN_MS;
    }

    /** 다 들은 곡은 처음부터, 나머지는 들은 위치부터 시작한다. */
    static long positionToKeep(long position, long duration) {
        return finished(position, duration) ? 0 : Math.max(position, 0);
    }

    /** 다 들었으면 다음에 열 때 다음 곡부터 시작하도록 nextUri를 마지막 곡으로 둔다. */
    void save(String folder, String uri, long position, long duration, String nextUri) {
        long kept = positionToKeep(position, duration);
        String key = key(uri);
        SharedPreferences.Editor edit = prefs.edit();
        if (kept > 0) {
            edit.putLong("p:" + key, kept);
        } else {
            edit.remove("p:" + key);
        }
        if (finished(position, duration)) {
            edit.putBoolean("d:" + key, true);
        }
        if (folder != null) {
            edit.putString("f:" + folder, finished(position, duration) && nextUri != null ? nextUri : uri);
            if (!CarLibrary.isSample(folder)) {
                edit.putString("last", folder); // 차에서 들은 샘플 트랙은 폰 앱이 열 마지막 폴더로 삼지 않는다.
            }
        }
        edit.apply();
    }

    /** 다음 곡으로 자동으로 넘어간 곡은 다 들은 곡이다. */
    void clear(String uri) {
        String key = key(uri);
        prefs.edit().remove("p:" + key).putBoolean("d:" + key, true).apply();
    }

    /** 폴더의 청취 기록 초기화: 트랙별 들은 위치와 다 들음 표시, 폴더의 마지막 트랙을 지운다. */
    void reset(String folder, Iterable<String> uris) {
        SharedPreferences.Editor edit = prefs.edit();
        for (String uri : uris) {
            String key = key(uri);
            edit.remove("p:" + key).remove("d:" + key).remove("p:" + uri).remove("d:" + uri);
        }
        if (folder != null && !folder.isEmpty()) {
            edit.remove("f:" + folder);
        }
        edit.apply();
    }

    /** 끝까지 들은 적이 있는 트랙. 목록에 100%로 표시한다. */
    boolean done(String uri) {
        return prefs.getBoolean("d:" + key(uri), false);
    }

    void rememberFolder(String folder) {
        prefs.edit().putString("last", folder).apply();
    }

    long position(String uri) {
        return prefs.getLong("p:" + key(uri), 0);
    }

    String lastUri(String folder) {
        return prefs.getString("f:" + folder, null);
    }

    String lastFolder() {
        return prefs.getString("last", null);
    }

    /** 전체 내보내기: { p: {경로: 위치}, d: [경로], f: {폴더: uri}, last: 폴더 } */
    org.json.JSONObject dump() throws org.json.JSONException {
        org.json.JSONObject p = new org.json.JSONObject(), f = new org.json.JSONObject(), out = new org.json.JSONObject();
        org.json.JSONArray d = new org.json.JSONArray();
        for (java.util.Map.Entry<String, ?> e : prefs.getAll().entrySet()) {
            String k = e.getKey();
            Object v = e.getValue();
            if (k.startsWith("p:") && v instanceof Long) p.put(k.substring(2), v);
            else if (k.startsWith("d:") && Boolean.TRUE.equals(v)) d.put(k.substring(2));
            else if (k.startsWith("f:") && v instanceof String) f.put(k.substring(2), v);
        }
        out.put("p", p).put("d", d).put("f", f);
        String last = lastFolder();
        if (last != null) out.put("last", last);
        return out;
    }

    /** 전체 들여오기. 이 기기에 이미 있는 위치와 마지막 트랙은 그대로 두고 없는 것만 채운다. 돌려주는 값: 채운 위치 수 */
    int restore(org.json.JSONObject in) {
        SharedPreferences.Editor edit = prefs.edit();
        int added = 0;
        org.json.JSONObject p = in.optJSONObject("p"), f = in.optJSONObject("f");
        org.json.JSONArray d = in.optJSONArray("d");
        if (p != null) {
            for (java.util.Iterator<String> it = p.keys(); it.hasNext(); ) {
                String uri = it.next(), key = key(uri); // 예전에 내보낸 파일에는 주소가 들어 있다.
                long pos = p.optLong(uri, 0);
                if (pos > 0 && !prefs.contains("p:" + key)) { edit.putLong("p:" + key, pos); added++; }
            }
        }
        for (int i = 0; d != null && i < d.length(); i++) edit.putBoolean("d:" + key(d.optString(i)), true);
        if (f != null) {
            for (java.util.Iterator<String> it = f.keys(); it.hasNext(); ) {
                String folder = it.next();
                if (!prefs.contains("f:" + folder)) edit.putString("f:" + folder, f.optString(folder));
            }
        }
        String last = in.optString("last", "");
        if (!last.isEmpty() && lastFolder() == null) edit.putString("last", last);
        edit.apply();
        return added;
    }
}
