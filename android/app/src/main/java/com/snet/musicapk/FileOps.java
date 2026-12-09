package com.snet.musicapk;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.graphics.BitmapFactory;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.logging.Level;
import java.util.logging.Logger;
import org.jaudiotagger.audio.AudioFile;
import org.jaudiotagger.audio.AudioFileIO;
import org.jaudiotagger.audio.exceptions.CannotReadException;
import org.jaudiotagger.tag.FieldKey;
import org.jaudiotagger.tag.Tag;
import org.jaudiotagger.tag.TagOptionSingleton;
import org.jaudiotagger.tag.id3.valuepair.TextEncoding;
import org.jaudiotagger.tag.images.Artwork;
import org.jaudiotagger.tag.images.AndroidArtwork;
import org.jaudiotagger.tag.reference.ID3V2Version;
import org.jaudiotagger.tag.reference.PictureTypes;
import org.json.JSONObject;

/**
 * 파일·폴더 삭제, 이름 바꾸기, 태그 편집.
 * 개인용은 파일 경로로 직접 다루고, 스토어 버전은 사용자가 연결한 폴더의 문서 주소로 다룬다.
 */
final class FileOps {

    /** 화면에서 쓰는 이름과 태그 키. */
    static final String[] KEYS = { "title", "artist", "album", "albumArtist", "genre", "year", "track", "disc", "composer", "lyricist", "comment" };
    private static final FieldKey[] FIELDS = {
        FieldKey.TITLE, FieldKey.ARTIST, FieldKey.ALBUM, FieldKey.ALBUM_ARTIST, FieldKey.GENRE, FieldKey.YEAR,
        FieldKey.TRACK, FieldKey.DISC_NO, FieldKey.COMPOSER, FieldKey.LYRICIST, FieldKey.COMMENT
    };
    private static final String BAD_NAME = "[\\\\/:*?\"<>|]";
    static final String READ_ONLY = "이 폴더는 읽기 전용으로 연결되어 있습니다. 설정에서 연결을 해제하고 다시 연결해 주세요.";
    private static boolean configured;

    private FileOps() {}

    /** 파일 경로 또는 문서 주소 중 하나. */
    static final class Target {
        File file;
        Uri doc;

        String name() {
            return file != null ? file.getName() : null;
        }
    }

    static Target resolve(Context context, String path) throws IOException {
        if (path == null || path.isEmpty()) {
            throw new IOException("대상을 찾을 수 없습니다.");
        }
        if (path.startsWith(TreeBrowser.ZIP_PREFIX)) {
            path = path.substring(TreeBrowser.ZIP_PREFIX.length());
        }
        Target t = new Target();
        if (path.startsWith("/")) {
            t.file = new File(path);
            return t;
        }
        Uri uri = Uri.parse(path);
        String scheme = uri.getScheme();
        if ("file".equals(scheme)) {
            t.file = new File(uri.getPath());
        } else if (ContentResolver.SCHEME_CONTENT.equals(scheme) && DocumentsContract.isDocumentUri(context, uri)) {
            t.doc = uri;
        } else if (ContentResolver.SCHEME_CONTENT.equals(scheme)) {
            String[] columns = { MediaStore.MediaColumns.DATA };
            try (Cursor c = context.getContentResolver().query(uri, columns, null, null, null)) {
                if (c != null && c.moveToFirst() && c.getString(0) != null) {
                    t.file = new File(c.getString(0));
                }
            }
            if (t.file == null) {
                throw new IOException("파일 위치를 찾을 수 없습니다.");
            }
        } else {
            throw new IOException("ZIP 안의 파일은 바꿀 수 없습니다.");
        }
        return t;
    }

    // ---- 삭제 ----

    static void delete(Context context, String path) throws IOException {
        Target t = resolve(context, path);
        if (t.doc != null) {
            try {
                if (!DocumentsContract.deleteDocument(context.getContentResolver(), t.doc)) {
                    throw new IOException("삭제하지 못했습니다.");
                }
            } catch (SecurityException e) {
                throw new IOException(READ_ONLY);
            }
            return;
        }
        if (!t.file.exists()) {
            throw new IOException("파일을 찾을 수 없습니다.");
        }
        List<String> gone = new ArrayList<>();
        deleteTree(t.file, gone);
        scan(context, gone);
    }

    private static void deleteTree(File f, List<String> gone) throws IOException {
        File[] children = f.isDirectory() ? f.listFiles() : null;
        if (children != null) {
            for (File c : children) {
                deleteTree(c, gone);
            }
        }
        String path = f.getPath();
        if (!f.delete()) {
            throw new IOException("'" + f.getName() + "'을(를) 삭제하지 못했습니다.");
        }
        if (f.isDirectory() || ZipLibrary.isAudio(f.getName())) {
            gone.add(path);
        }
    }

    // ---- 이름 바꾸기 ----

    /**
     * 바뀐 경로를 돌려준다. 개인용은 파일 경로, 스토어 버전은 문서 주소다.
     * keepExt면 name은 확장자를 뺀 이름이고 원래 확장자를 붙인다.
     */
    static String rename(Context context, String path, String name, boolean keepExt) throws IOException {
        name = name == null ? "" : name.trim();
        if (name.isEmpty() || name.equals(".") || name.equals("..") || name.matches(".*" + BAD_NAME + ".*")) {
            throw new IOException("이름에 쓸 수 없는 문자가 있습니다. (\\ / : * ? \" < > |)");
        }
        boolean zip = path.startsWith(TreeBrowser.ZIP_PREFIX);
        Target t = resolve(context, path);
        if (keepExt) {
            String ext = extension(t.doc != null ? displayName(context, t.doc) : t.name());
            if (!ext.isEmpty()) {
                name = name + "." + ext;
            }
        }
        if (t.doc != null) {
            try {
                Uri renamed = DocumentsContract.renameDocument(context.getContentResolver(), t.doc, name);
                if (renamed == null) {
                    throw new IOException("이름을 바꾸지 못했습니다.");
                }
                return (zip ? TreeBrowser.ZIP_PREFIX : "") + renamed;
            } catch (SecurityException e) {
                throw new IOException(READ_ONLY);
            } catch (IllegalStateException e) {
                throw new IOException("같은 이름이 이미 있습니다.");
            }
        }
        File from = t.file, to = new File(from.getParentFile(), name);
        if (from.getName().equals(name)) {
            return from.getPath();
        }
        // 대소문자만 바꾸는 경우는 같은 파일로 보이므로 막지 않는다.
        if (to.exists() && !from.getName().equalsIgnoreCase(name)) {
            throw new IOException("같은 이름이 이미 있습니다.");
        }
        List<String> before = audioPaths(from);
        if (!from.renameTo(to)) {
            throw new IOException("이름을 바꾸지 못했습니다.");
        }
        List<String> after = audioPaths(to);
        before.addAll(after);
        scan(context, before);
        return to.getPath();
    }

    private static List<String> audioPaths(File f) {
        List<String> out = new ArrayList<>();
        collect(f, out, 0);
        return out;
    }

    private static void collect(File f, List<String> out, int depth) {
        if (out.size() > 3000 || depth > 8) {
            return;
        }
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) {
                    collect(c, out, depth + 1);
                }
            }
        } else if (ZipLibrary.isAudio(f.getName())) {
            out.add(f.getPath());
        }
    }

    /** 연결한 폴더(문서 주소)의 파일도 미디어 저장소가 다시 읽게 해서 라이브러리 탭에 바뀐 태그가 보이게 한다. 내장 메모리만 된다. */
    private static void scanDocument(Context context, Uri doc) {
        try {
            String id = DocumentsContract.getDocumentId(doc);
            if (id.startsWith("primary:")) {
                List<String> paths = new ArrayList<>();
                paths.add(android.os.Environment.getExternalStorageDirectory().getPath() + "/" + id.substring("primary:".length()));
                scan(context, paths);
            }
        } catch (Exception ignored) {
            // 다시 읽지 못해도 파일은 저장됐다. 미디어 저장소가 나중에 스스로 고친다.
        }
    }

    /** 미디어 저장소를 고쳐서 라이브러리 탭에 바뀐 내용이 보이게 한다. 없어진 경로는 지워진다. */
    private static void scan(Context context, List<String> paths) {
        if (!paths.isEmpty()) {
            MediaScannerConnection.scanFile(context, paths.toArray(new String[0]), null, null);
        }
    }

    // ---- 태그 ----

    static synchronized void configure() {
        if (configured) {
            return;
        }
        Logger.getLogger("org.jaudiotagger").setLevel(Level.OFF);
        TagOptionSingleton o = TagOptionSingleton.getInstance();
        o.setAndroid(true);
        // 윈도우 탐색기와 대부분의 기기가 읽는 ID3v2.3, 한글이 깨지지 않게 UTF-16으로 쓴다.
        o.setID3V2Version(ID3V2Version.ID3_V23);
        o.setId3v23DefaultTextEncoding(TextEncoding.UTF_16);
        o.setResetTextEncodingForExistingFrames(true);
        o.setWriteMp3GenresAsText(true);
        configured = true;
    }

    private static String extension(String name) {
        int dot = name == null ? -1 : name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    private static String displayName(Context context, Uri doc) {
        String[] columns = { OpenableColumns.DISPLAY_NAME };
        try (Cursor c = context.getContentResolver().query(doc, columns, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                return c.getString(0);
            }
        }
        return "";
    }

    /** 문서 주소는 jaudiotagger가 파일로만 다룰 수 있어서 캐시에 복사해 고친 뒤 되돌려 쓴다. */
    private static File workingCopy(Context context, Uri doc, String ext) throws IOException {
        File dir = new File(context.getCacheDir(), "tagedit");
        dir.mkdirs();
        File tmp = new File(dir, "edit." + ext);
        try (InputStream in = context.getContentResolver().openInputStream(doc); OutputStream out = new FileOutputStream(tmp)) {
            if (in == null) {
                throw new IOException("파일을 열지 못했습니다.");
            }
            copy(in, out);
        }
        return tmp;
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
        }
    }

    private static AudioFile open(File file, String ext) throws IOException {
        configure();
        if (!isTaggable(ext)) {
            throw new IOException(ext.toUpperCase(Locale.ROOT) + " 형식은 태그 편집을 지원하지 않습니다.");
        }
        try {
            return AudioFileIO.readAs(file, ext);
        } catch (CannotReadException e) {
            throw new IOException(ext.toUpperCase(Locale.ROOT) + " 형식은 태그 편집을 지원하지 않습니다.");
        } catch (Exception e) {
            throw new IOException("태그를 읽지 못했습니다. 파일이 손상되었을 수 있습니다.");
        }
    }

    /** jaudiotagger가 쓸 수 있는 형식. ADTS AAC와 OPUS에는 태그를 쓸 수 없다. */
    static boolean isTaggable(String ext) {
        switch (ext) {
            case "mp3": case "flac": case "m4a": case "m4b": case "mp4": case "ogg": case "wav": case "aif": case "aiff": case "dsf":
                return true;
            default:
                return false;
        }
    }

    static JSObject readTags(Context context, String uriText) throws IOException {
        Target t = resolve(context, uriText);
        String ext = extension(t.doc != null ? displayName(context, t.doc) : t.name());
        File file = t.doc != null ? workingCopy(context, t.doc, ext) : t.file;
        try {
            AudioFile af = open(file, ext);
            Tag tag = af.getTag();
            JSObject fields = new JSObject();
            for (int i = 0; i < KEYS.length; i++) {
                fields.put(KEYS[i], tag == null ? "" : first(tag, FIELDS[i]));
            }
            if (tag != null) {
                fields.put("track", joinTotal(first(tag, FieldKey.TRACK), first(tag, FieldKey.TRACK_TOTAL)));
                fields.put("disc", joinTotal(first(tag, FieldKey.DISC_NO), first(tag, FieldKey.DISC_TOTAL)));
            }
            JSObject out = new JSObject();
            out.put("fields", fields);
            out.put("format", ext.toUpperCase(Locale.ROOT));
            Artwork art = tag == null ? null : tag.getFirstArtwork();
            if (art != null && art.getBinaryData() != null && art.getBinaryData().length > 0) {
                try {
                    out.put("art", MusicPlayerPlugin.toDataUrl(art.getBinaryData(), 600));
                } catch (Exception ignored) {
                    // 그림을 읽지 못하면 없는 것으로 보여 준다.
                }
            }
            return out;
        } finally {
            if (t.doc != null) {
                file.delete();
            }
        }
    }

    private static String first(Tag tag, FieldKey key) {
        try {
            String v = tag.getFirst(key);
            return v == null ? "" : v;
        } catch (Exception e) {
            return "";
        }
    }

    private static String joinTotal(String n, String total) {
        if (n.contains("/") || total.isEmpty() || "0".equals(total)) {
            return n;
        }
        return n + "/" + total;
    }

    /**
     * fields에 들어 있는 키만 바꾼다. 빈 문자열은 그 태그를 지운다.
     * art는 base64 이미지, removeArt면 앨범아트를 지운다.
     */
    static void writeTags(Context context, String uriText, JSONObject fields, String art, boolean removeArt) throws IOException {
        Target t = resolve(context, uriText);
        String ext = extension(t.doc != null ? displayName(context, t.doc) : t.name());
        File file = t.doc != null ? workingCopy(context, t.doc, ext) : t.file;
        try {
            if (t.doc == null && !file.canWrite()) {
                throw new IOException("파일에 쓸 수 없습니다.");
            }
            Map<String, String> values = new HashMap<>();
            if (fields != null) {
                for (Iterator<String> it = fields.keys(); it.hasNext();) {
                    String key = it.next();
                    values.put(key, fields.optString(key, ""));
                }
            }
            Artwork picture = art != null && !art.isEmpty() ? artwork(art) : null;
            AudioFile af = open(file, ext);
            try {
                apply(af.getTagOrCreateAndSetDefault(), values, picture, removeArt);
                af.commit();
            } catch (IOException e) {
                throw e;
            } catch (Exception e) {
                throw new IOException("태그를 저장하지 못했습니다. (" + e.getClass().getSimpleName() + ")");
            }
            if (t.doc != null) {
                try (InputStream in = new FileInputStream(file);
                     OutputStream out = context.getContentResolver().openOutputStream(t.doc, "wt")) {
                    if (out == null) {
                        throw new IOException("파일에 쓰지 못했습니다.");
                    }
                    copy(in, out);
                } catch (SecurityException e) {
                    throw new IOException(READ_ONLY);
                }
                scanDocument(context, t.doc);
            } else {
                List<String> paths = new ArrayList<>();
                paths.add(file.getPath());
                scan(context, paths);
            }
        } finally {
            if (t.doc != null) {
                file.delete();
            }
        }
    }

    /** 들어 있는 키만 바꾼다. 빈 문자열은 그 태그를 지운다. picture가 있으면 기존 앨범아트를 바꾼다. */
    static void apply(Tag tag, Map<String, String> values, Artwork picture, boolean removeArt) throws Exception {
        for (Map.Entry<String, String> e : values.entrySet()) {
            int i = indexOf(e.getKey());
            if (i < 0) {
                continue;
            }
            String value = e.getValue() == null ? "" : e.getValue().trim();
            if ("track".equals(e.getKey())) {
                setNumber(tag, FieldKey.TRACK, FieldKey.TRACK_TOTAL, value);
            } else if ("disc".equals(e.getKey())) {
                setNumber(tag, FieldKey.DISC_NO, FieldKey.DISC_TOTAL, value);
            } else {
                set(tag, FIELDS[i], value);
            }
        }
        if (removeArt || picture != null) {
            tag.deleteArtworkField();
        }
        if (picture != null) {
            tag.setField(picture);
        }
    }

    private static int indexOf(String key) {
        for (int i = 0; i < KEYS.length; i++) {
            if (KEYS[i].equals(key)) {
                return i;
            }
        }
        return -1;
    }

    private static void set(Tag tag, FieldKey key, String value) throws Exception {
        if (value.isEmpty()) {
            try {
                tag.deleteField(key);
            } catch (Exception ignored) {
                // 이 형식에 없는 태그다.
            }
        } else {
            tag.setField(key, value);
        }
    }

    /** '3' 또는 '3/12'. 숫자만 받는다. */
    private static void setNumber(Tag tag, FieldKey number, FieldKey total, String value) throws Exception {
        String[] parts = value.split("/", 2);
        String n = parts[0].trim(), all = parts.length > 1 ? parts[1].trim() : "";
        if (!n.isEmpty() && !n.matches("\\d+")) {
            throw new IOException("트랙·디스크 번호는 숫자로 입력해 주세요. (예: 3 또는 3/12)");
        }
        if (!all.isEmpty() && !all.matches("\\d+")) {
            throw new IOException("트랙·디스크 번호는 숫자로 입력해 주세요. (예: 3 또는 3/12)");
        }
        set(tag, number, n);
        set(tag, total, all);
    }

    private static Artwork artwork(String base64) throws IOException {
        byte[] data = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, bounds);
        if (bounds.outWidth <= 0) {
            throw new IOException("그림 파일을 읽지 못했습니다.");
        }
        return picture(data, bounds.outMimeType != null ? bounds.outMimeType : "image/jpeg", bounds.outWidth, bounds.outHeight);
    }

    /**
     * jaudiotagger의 안드로이드용 그림은 FLAC·OGG에 쓸 때 크기를 다시 재려다 실패한다.
     * 크기는 미리 넣어 두므로 그 단계를 건너뛴다.
     */
    static final class Picture extends AndroidArtwork {
        @Override
        public boolean setImageFromData() {
            return true;
        }
    }

    static Artwork picture(byte[] data, String mime, int width, int height) {
        Artwork a = new Picture();
        a.setBinaryData(data);
        a.setMimeType(mime);
        a.setDescription("");
        a.setPictureType(PictureTypes.DEFAULT_ID);
        a.setWidth(width);
        a.setHeight(height);
        return a;
    }
}
