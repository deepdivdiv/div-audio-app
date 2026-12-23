package com.snet.musicapk;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 앱 화면(웹) 없이도 이어서 재생하는 데 필요한 것을 파일로 남긴다.
 * 차에 연결되면 앱이 꺼져 있어도 재생 서비스만 켜져서, 마지막 목록과 재생목록을 여기서 읽는다.
 */
final class QueueStore {

    private static final String QUEUE = "queue.json"; // { folder, name, tracks: [{uri, title, duration}] }
    private static final String RECENT = "recent.json"; // [{ folder, name, uri, title, duration }] 최근에 들은 순서
    private static final String MIRROR = "car.json"; // 웹이 넘긴 재생목록, 즐겨찾기, 고른 앨범 표지
    private static final int MAX_RECENT = 12;

    private QueueStore() {}

    private static File file(Context context, String name) {
        return new File(context.getFilesDir(), name);
    }

    /** 쓰는 도중에 꺼져도 반쪽 파일이 남지 않게 옆에 쓰고 바꿔 넣는다. */
    private static void write(Context context, String name, String text) {
        File to = file(context, name), temp = file(context, name + ".tmp");
        try {
            Files.write(temp.toPath(), text.getBytes(StandardCharsets.UTF_8));
            Files.move(temp.toPath(), to.toPath(), StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException ignored) {
            // 저장하지 못하면 다음에 목록을 열 때 다시 쓴다.
        }
    }

    @Nullable
    private static String read(Context context, String name) {
        try {
            return new String(Files.readAllBytes(file(context, name).toPath()), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return null;
        }
    }

    static boolean exists(Context context) {
        return file(context, QUEUE).length() > 0;
    }

    static synchronized void save(Context context, @Nullable String folder, @Nullable String name, JSONArray tracks) {
        if (tracks.length() == 0) {
            return;
        }
        try {
            JSONArray kept = new JSONArray();
            for (int i = 0; i < tracks.length(); i++) {
                JSONObject t = tracks.getJSONObject(i);
                kept.put(new JSONObject().put("uri", t.getString("uri")).put("title", t.optString("title")).put("duration", t.optLong("duration")));
            }
            write(context, QUEUE, new JSONObject().put("folder", folder).put("name", name).put("tracks", kept).toString());
        } catch (JSONException ignored) {
            // 주소가 없는 트랙은 재생할 수도 없다.
        }
    }

    @Nullable
    static synchronized JSONObject load(Context context) {
        String text = read(context, QUEUE);
        try {
            return text == null ? null : new JSONObject(text);
        } catch (JSONException e) {
            return null;
        }
    }

    // ---- 최근에 들은 작품 ----

    static synchronized void addRecent(Context context, String folder, String name, String uri, String title, long duration) {
        JSONArray old = recents(context), list = new JSONArray();
        try {
            list.put(new JSONObject().put("folder", folder).put("name", name).put("uri", uri).put("title", title).put("duration", duration));
            for (int i = 0; i < old.length() && list.length() < MAX_RECENT; i++) {
                if (!folder.equals(old.getJSONObject(i).optString("folder"))) {
                    list.put(old.getJSONObject(i));
                }
            }
            write(context, RECENT, list.toString());
        } catch (JSONException ignored) {
            // 최근 목록은 없어도 재생에 지장이 없다.
        }
    }

    static synchronized JSONArray recents(Context context) {
        String text = read(context, RECENT);
        try {
            return text == null ? new JSONArray() : new JSONArray(text);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    // ---- 웹에만 있는 것(재생목록, 즐겨찾기, 앨범 표지) ----

    static synchronized void saveMirror(Context context, JSONObject data) {
        write(context, MIRROR, data.toString());
    }

    static synchronized JSONObject mirror(Context context) {
        String text = read(context, MIRROR);
        try {
            return text == null ? new JSONObject() : new JSONObject(text);
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    // ---- 반복과 이퀄라이저: 앱을 열지 않고 이어 들어도 같은 설정으로 나오게 한다 ----

    static SharedPreferences settings(Context context) {
        return context.getSharedPreferences("playback", Context.MODE_PRIVATE);
    }

    static void saveEq(Context context, boolean enabled, float[] gains) {
        StringBuilder text = new StringBuilder();
        for (float g : gains) {
            text.append(text.length() == 0 ? "" : ",").append(g);
        }
        settings(context).edit().putBoolean("eqOn", enabled).putString("eq", text.toString()).apply();
    }

    static void restoreEq(Context context) {
        String text = settings(context).getString("eq", "");
        if (text.isEmpty()) {
            return;
        }
        String[] parts = text.split(",");
        float[] gains = new float[parts.length];
        for (int i = 0; i < parts.length; i++) {
            gains[i] = Float.parseFloat(parts[i]);
        }
        EqProcessor.configure(settings(context).getBoolean("eqOn", false), gains);
    }
}
