package com.snet.musicapk;

import android.content.ContentUris;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** 폰의 음원 전체를 태그와 함께 읽는다. 앨범, 아티스트, 장르 화면이 이 목록으로 만들어진다. */
final class LibraryScanner {

    private LibraryScanner() {}

    /** WAV·AIFF에서 직접 읽은 태그. 파일이 바뀌지 않았으면(수정 시각·크기) 다시 읽지 않는다. */
    private static final Map<String, Object[]> wavCache = new ConcurrentHashMap<>();

    private static Map<String, String> wavTags(Context context, Uri uri, long modified, long size) {
        String key = uri.toString();
        Object[] hit = wavCache.get(key);
        if (hit != null && (long) hit[0] == modified && (long) hit[1] == size) {
            @SuppressWarnings("unchecked")
            Map<String, String> tags = (Map<String, String>) hit[2];
            return tags;
        }
        Map<String, String> tags = WavTags.read(context, uri);
        wavCache.put(key, new Object[] { modified, size, tags });
        return tags;
    }

    /** "3/12"처럼 적힌 값에서 앞의 숫자만 꺼낸다. */
    private static long leadingNumber(String value) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("^\\s*(\\d+)").matcher(value == null ? "" : value);
        try {
            return m.find() ? Long.parseLong(m.group(1)) : 0;
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    /** 안드로이드 미디어 목록은 WAV·AIFF의 태그를 읽지 않아서, 파일에 있는 태그로 덮어쓴다. */
    private static void applyFileTags(JSObject t, Map<String, String> tags) {
        String[][] fields = { { "제목", "tag" }, { "아티스트", "artist" }, { "앨범", "album" }, { "앨범 아티스트", "albumArtist" }, { "장르", "genre" } };
        for (String[] f : fields) {
            String v = tags.get(f[0]);
            if (v != null && !v.trim().isEmpty()) {
                t.put(f[1], v.trim());
            }
        }
        long year = leadingNumber(tags.get("연도"));
        if (year > 0) {
            t.put("year", year);
        }
        long track = leadingNumber(tags.get("트랙"));
        if (track > 0) {
            long disc = leadingNumber(tags.get("디스크"));
            t.put("track", disc > 0 ? disc * 1000 + track : track); // 안드로이드와 같은 방식(디스크×1000 + 트랙)
        }
    }

    private static String text(Cursor c, String column) {
        int index = c.getColumnIndex(column);
        String value = index < 0 ? null : c.getString(index);
        return value == null || value.equals("<unknown>") ? "" : value.trim();
    }

    private static long number(Cursor c, String column) {
        int index = c.getColumnIndex(column);
        return index < 0 ? 0 : c.getLong(index);
    }

    static JSArray scan(Context context) {
        Uri collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        List<String> columns = new ArrayList<>(List.of(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.ALBUM_ID,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.DATA,
            MediaStore.Audio.Media.TRACK,
            MediaStore.Audio.Media.YEAR,
            MediaStore.Audio.Media.DATE_ADDED,
            MediaStore.Audio.Media.DATE_MODIFIED,
            MediaStore.Audio.Media.SIZE
        ));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            columns.add(MediaStore.Audio.Media.ALBUM_ARTIST);
            columns.add(MediaStore.Audio.Media.GENRE);
        }
        // 벨소리, 알림음처럼 음악이 아닌 시스템 소리는 뺀다.
        String selection = MediaStore.Audio.Media.IS_MUSIC + " != 0";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            selection += " OR " + MediaStore.Audio.Media.IS_AUDIOBOOK + " != 0";
        }
        JSArray out = new JSArray();
        List<JSObject> retagged = new ArrayList<>();
        Map<String, Long> albumIds = new java.util.HashMap<>(); // 폴더+앨범 이름 → 안드로이드가 매긴 앨범 번호
        try (Cursor c = context.getContentResolver().query(collection, columns.toArray(new String[0]), selection, null, null)) {
            if (c == null) {
                return out;
            }
            while (c.moveToNext()) {
                String name = text(c, MediaStore.Audio.Media.DISPLAY_NAME);
                if (!ZipLibrary.isAudio(name)) {
                    continue;
                }
                String data = text(c, MediaStore.Audio.Media.DATA);
                JSObject t = new JSObject();
                String id = ContentUris.withAppendedId(collection, number(c, MediaStore.Audio.Media._ID)).toString();
                t.put("uri", id);
                ResumeStore.learn(id, data);
                t.put("title", ZipLibrary.stripExtension(name));
                t.put("tag", text(c, MediaStore.Audio.Media.TITLE));
                t.put("artist", text(c, MediaStore.Audio.Media.ARTIST));
                t.put("album", text(c, MediaStore.Audio.Media.ALBUM));
                t.put("albumId", number(c, MediaStore.Audio.Media.ALBUM_ID));
                t.put("albumArtist", text(c, "album_artist"));
                t.put("genre", text(c, "genre"));
                t.put("year", number(c, MediaStore.Audio.Media.YEAR));
                t.put("track", number(c, MediaStore.Audio.Media.TRACK));
                t.put("added", number(c, MediaStore.Audio.Media.DATE_ADDED));
                t.put("duration", number(c, MediaStore.Audio.Media.DURATION));
                t.put("dir", data.isEmpty() ? "" : new File(data).getParent());
                if (WavTags.handles(name)) {
                    Uri uri = ContentUris.withAppendedId(collection, number(c, MediaStore.Audio.Media._ID));
                    applyFileTags(t, wavTags(context, uri, number(c, MediaStore.Audio.Media.DATE_MODIFIED), number(c, MediaStore.Audio.Media.SIZE)));
                    retagged.add(t);
                } else {
                    albumIds.putIfAbsent(t.optString("dir") + "\u0001" + t.optString("album"), t.optLong("albumId"));
                }
                out.put(t);
            }
        }
        // 태그를 직접 읽은 WAV는 안드로이드가 폴더 이름으로 앨범 번호를 매겨 두었다.
        // 같은 폴더에 앨범 이름이 같은 다른 곡(mp3 등)이 있으면 그 번호를 써서 한 앨범으로 묶는다.
        for (JSObject t : retagged) {
            Long id = albumIds.get(t.optString("dir") + "\u0001" + t.optString("album"));
            if (id != null) {
                t.put("albumId", id);
            }
        }
        new ResumeStore(context).migrate(); // 오디오 권한이 없어서 못 옮겼던 기록이 있으면 지금 옮긴다.
        return out;
    }
}
