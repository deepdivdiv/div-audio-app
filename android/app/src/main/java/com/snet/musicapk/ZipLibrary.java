package com.snet.musicapk;

import android.content.Context;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.BufferedInputStream;
import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.ZipException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * ZIP을 풀지 않고 폴더처럼 다룬다. 목차와 각 곡의 앞부분만 읽어서 금방 열리고,
 * 곡은 ZipDataSource가 ZIP에서 바로 읽으므로 저장 공간도 더 쓰지 않는다.
 * 앱 내부에는 목록(meta.json)만 남겨 다음에는 ZIP을 읽지 않고 연다.
 * 같은 ZIP은 같은 id와 파일명을 가지므로 북마크가 이어진다.
 */
final class ZipLibrary {

    static final String PATH_PREFIX = "zip:";
    static final String ENTRY_SCHEME = "zipentry";
    /** ZIP 안에 든 ZIP. zipin:{바깥 ZIP의 id}/{안쪽 ZIP의 순번} */
    static final String INNER_PREFIX = "zipin:";
    /** 안쪽 ZIP을 풀어 두는 캐시의 한도. 넘으면 오래 안 쓴 것부터 지우고, 다시 열 때 또 푼다. */
    private static final long INNER_LIMIT = 3L * 1024 * 1024 * 1024;
    private static final String META = "meta.json";
    private static final int MAX_HEAD = 16 * 1024 * 1024;

    private static final Set<String> PLAYABLE = new HashSet<>(Arrays.asList(
        "mp3", "wav", "flac", "ogg", "oga", "opus", "m4a", "m4b", "aac", "amr", "awb", "3ga", "mka", "weba"
    ));
    private static final Set<String> UNPLAYABLE = new HashSet<>(Arrays.asList(
        "wma", "ape", "aif", "aiff", "aifc", "alac", "dsf", "dff", "mid", "midi", "wv", "tta", "mpc", "ra", "rm", "m4p"
    ));

    private ZipLibrary() {}

    private static File root(Context context) {
        return new File(context.getFilesDir(), "zips");
    }

    static final class Entry {
        String source;
        String file;
        String title;
        int index;
        long duration;
    }

    /** ZIP 안 한 곡을 읽는 스트림. 닫으면 ZIP도 닫힌다. */
    static final class EntryStream implements Closeable {
        final InputStream in;
        final long size;
        private final ZipReader reader;

        EntryStream(ZipReader reader, InputStream in, long size) {
            this.reader = reader;
            this.in = in;
            this.size = size;
        }

        @Override
        public void close() throws IOException {
            try {
                in.close();
            } finally {
                reader.close();
            }
        }
    }

    /** ZIP의 위치. ref는 파일 경로이거나, 스토어 버전에서는 문서 주소다. */
    static final class Source {
        final String name;
        final long size;
        final String ref;

        Source(String name, long size, String ref) {
            this.name = name;
            this.size = size;
            this.ref = ref;
        }

        static Source of(File file) {
            return new Source(file.getName(), file.length(), file.getPath());
        }
    }

    private static String extension(String name) {
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    /** 재생할 수 있는 음원. */
    static boolean isAudio(String name) {
        return PLAYABLE.contains(extension(name));
    }

    /** 음원이지만 재생 엔진에 해석기가 없어서 목록에만 표시한다. */
    static boolean isUnplayableAudio(String name) {
        return UNPLAYABLE.contains(extension(name));
    }

    static boolean isZip(String name) {
        return name.toLowerCase(Locale.ROOT).endsWith(".zip");
    }

    static String stripExtension(String name) {
        return isAudio(name) || isUnplayableAudio(name) ? name.substring(0, name.lastIndexOf('.')) : name;
    }

    private static String id(Source zip) {
        return hash(zip.name + "/" + zip.size);
    }

    /** 처음 열 때만 목록을 만들고, 그 뒤로는 저장해 둔 목록으로 바로 연다. */
    static JSObject open(Context context, Source zip, Runnable onSlowOpen) throws IOException, JSONException {
        String id = id(zip);
        File dir = new File(root(context), id);
        File metaFile = new File(dir, META);
        if (metaFile.exists()) {
            JSONObject meta = readMeta(metaFile);
            if (isIndexed(meta)) {
                boolean moved = !zip.ref.equals(meta.optString("source"));
                if (moved) {
                    meta.put("source", zip.ref); // 파일을 옮겨도 계속 재생되게 한다.
                }
                boolean added = !meta.has("zips") && addInner(context, zip, meta);
                if (moved || added) {
                    Files.write(metaFile.toPath(), meta.toString().getBytes(StandardCharsets.UTF_8));
                }
                return load(context, PATH_PREFIX + id);
            }
        }
        onSlowOpen.run();
        List<Entry> entries;
        JSONArray inner;
        try (ZipReader reader = reader(context, zip.ref)) {
            entries = scan(reader);
            inner = scanInner(reader);
        } catch (ZipException e) {
            throw new IOException("손상된 ZIP이거나 지원하지 않는 형식입니다.");
        }
        if (entries.isEmpty() && inner.length() == 0) {
            throw new IOException("ZIP 안에 재생할 수 있는 파일이 없습니다.");
        }
        JSONArray tracks = new JSONArray();
        for (Entry e : entries) {
            tracks.put(new JSONObject()
                .put("file", e.file)
                .put("title", e.title)
                .put("index", e.index)
                .put("duration", e.duration));
        }
        JSONObject meta = new JSONObject()
            .put("name", zip.name.replaceFirst("(?i)\\.zip$", ""))
            .put("source", zip.ref)
            .put("tracks", tracks)
            .put("zips", inner);
        deleteRecursively(dir); // 예전 버전이 풀어 둔 사본이 있으면 공간을 돌려준다.
        if (!dir.mkdirs()) {
            throw new IOException("저장 공간을 만들 수 없습니다.");
        }
        Files.write(metaFile.toPath(), meta.toString().getBytes(StandardCharsets.UTF_8));
        return load(context, PATH_PREFIX + id);
    }

    // ---- ZIP 안의 ZIP ----

    /** 안에 든 ZIP의 목록. 이름순이다. */
    private static JSONArray scanInner(ZipReader reader) throws JSONException {
        List<ZipReader.Item> found = new ArrayList<>();
        for (ZipReader.Item item : reader.items()) {
            String name = baseName(item.name);
            if (!item.directory && isZip(name) && !name.startsWith("._") && !item.name.startsWith("__MACOSX/")) {
                found.add(item);
            }
        }
        Comparator<String> order = MusicPlayerPlugin.naturalOrder();
        found.sort((a, b) -> order.compare(a.name, b.name));
        JSONArray out = new JSONArray();
        for (ZipReader.Item item : found) {
            out.put(new JSONObject().put("name", baseName(item.name)).put("index", item.index).put("size", item.size));
        }
        return out;
    }

    private static String baseName(String name) {
        String path = name.replace('\\', '/');
        return path.substring(path.lastIndexOf('/') + 1);
    }

    /** 예전 버전이 만든 목록에는 안쪽 ZIP이 없다. 목차만 다시 읽어 더한다. 못 읽으면 다음에 다시 해 본다. */
    private static boolean addInner(Context context, Source zip, JSONObject meta) throws JSONException {
        try (ZipReader reader = reader(context, zip.ref)) {
            meta.put("zips", scanInner(reader));
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    /** 안쪽 ZIP이 들어 있는 바깥 ZIP의 경로(zip:id). 안쪽 ZIP이 아니면 null */
    static String outerOf(String ref) {
        return ref != null && ref.matches(INNER_PREFIX + "[0-9a-f]+/\\d+") ? PATH_PREFIX + ref.substring(INNER_PREFIX.length(), ref.indexOf('/')) : null;
    }

    private static int innerIndex(String ref) {
        return Integer.parseInt(ref.substring(ref.indexOf('/') + 1));
    }

    private static JSONObject outerMeta(Context context, String ref) throws IOException, JSONException {
        File dir = dirFor(context, outerOf(ref));
        if (dir == null || !new File(dir, META).exists()) {
            throw new IOException("바깥 ZIP을 찾을 수 없습니다. 바깥 ZIP을 먼저 열어 주세요.");
        }
        return readMeta(new File(dir, META));
    }

    static Source inner(Context context, String ref) throws IOException, JSONException {
        JSONArray zips = outerMeta(context, ref).optJSONArray("zips");
        for (int i = 0; zips != null && i < zips.length(); i++) {
            JSONObject z = zips.getJSONObject(i);
            if (z.getInt("index") == innerIndex(ref)) {
                return new Source(z.getString("name"), z.getLong("size"), ref);
            }
        }
        throw new IOException("ZIP 안에서 파일을 찾을 수 없습니다.");
    }

    /** 안쪽 ZIP은 압축돼 있어 가운데부터 읽을 수 없다. 캐시에 한 번 풀어 두고 쓴다. 여러 곳에서 동시에 열어도 한 번만 푼다. */
    private static File innerFile(Context context, String ref) throws IOException {
        File dir = new File(context.getCacheDir(), "zips");
        File file = new File(dir, ref.substring(INNER_PREFIX.length()).replace('/', '-') + ".zip");
        synchronized (INNER_LOCK) {
            if (file.exists()) {
                file.setLastModified(System.currentTimeMillis());
                return file;
            }
            String outer;
            try {
                outer = outerMeta(context, ref).getString("source");
            } catch (JSONException e) {
                throw new IOException("바깥 ZIP을 찾을 수 없습니다.");
            }
            dir.mkdirs();
            File part = new File(dir, file.getName() + ".part");
            try (ZipReader reader = reader(context, outer)) {
                ZipReader.Item item = reader.item(innerIndex(ref));
                if (item.encrypted) {
                    throw new IOException("암호가 걸린 ZIP은 열 수 없습니다.");
                }
                makeRoom(dir, item.size);
                try (InputStream in = reader.open(item, 0); OutputStream out = new FileOutputStream(part)) {
                    byte[] buffer = new byte[256 * 1024];
                    for (int n; (n = in.read(buffer)) >= 0; ) {
                        out.write(buffer, 0, n);
                    }
                }
                if (part.length() != item.size || !part.renameTo(file)) {
                    throw new IOException("ZIP 안의 ZIP을 풀지 못했습니다.");
                }
            } finally {
                part.delete();
            }
            return file;
        }
    }

    private static final Object INNER_LOCK = new Object();

    private static void makeRoom(File dir, long size) throws IOException {
        File[] files = dir.listFiles();
        if (files != null) {
            Arrays.sort(files, Comparator.comparingLong(File::lastModified));
            long total = size;
            for (File f : files) {
                total += f.length();
            }
            for (File f : files) {
                if (total <= INNER_LIMIT && dir.getUsableSpace() > size + SPARE) {
                    break;
                }
                total -= f.length();
                f.delete();
            }
        }
        if (dir.getUsableSpace() < size + SPARE) {
            throw new IOException("저장 공간이 부족해 ZIP 안의 ZIP을 풀 수 없습니다.");
        }
    }

    private static final long SPARE = 200L * 1024 * 1024;

    /** 스토어 버전은 경로 없이 파일 설명자로만 ZIP을 읽을 수 있다. */
    private static ZipReader reader(Context context, String ref) throws IOException {
        if (outerOf(ref) != null) {
            return ZipReader.open(innerFile(context, ref));
        }
        if (!ref.startsWith("content:")) {
            return ZipReader.open(new File(ref));
        }
        ParcelFileDescriptor descriptor;
        try {
            descriptor = context.getContentResolver().openFileDescriptor(Uri.parse(ref), "r");
        } catch (SecurityException e) {
            throw new IOException("폴더 연결이 끊겼습니다. 다시 연결해 주세요.");
        }
        if (descriptor == null) {
            throw new IOException("ZIP 파일을 열 수 없습니다.");
        }
        FileInputStream in = new FileInputStream(descriptor.getFileDescriptor());
        return new ZipReader(in.getChannel(), () -> {
            in.close();
            descriptor.close();
        });
    }

    private static boolean isIndexed(JSONObject meta) throws JSONException {
        JSONArray tracks = meta.getJSONArray("tracks");
        return tracks.length() > 0 ? tracks.getJSONObject(0).has("index") : meta.has("zips");
    }

    private static JSONObject readMeta(File metaFile) throws IOException, JSONException {
        return new JSONObject(new String(Files.readAllBytes(metaFile.toPath()), StandardCharsets.UTF_8));
    }

    static List<Entry> scan(File zipFile) throws IOException {
        try (ZipReader reader = ZipReader.open(zipFile)) {
            return scan(reader);
        }
    }

    /** 재생할 곡을 정렬해서 돌려준다. file은 ZIP 안 순번이라 같은 ZIP이면 항상 같다. */
    static List<Entry> scan(ZipReader zip) throws IOException {
        List<Entry> entries = new ArrayList<>();
        for (ZipReader.Item item : zip.items()) {
            String source = item.name.replace('\\', '/');
            if (item.directory || source.startsWith("__MACOSX/") || !isAudio(source)) {
                continue;
            }
            String base = source.substring(source.lastIndexOf('/') + 1);
            if (base.startsWith("._")) {
                continue;
            }
            if (item.encrypted) {
                throw new IOException("암호가 걸린 ZIP은 열 수 없습니다.");
            }
            // 항목 이름을 경로로 쓰지 않으므로 ../ 같은 이름이 앱 폴더 밖으로 나갈 수 없다.
            String extension = base.substring(base.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
            Entry e = new Entry();
            e.source = source;
            e.file = String.format(Locale.ROOT, "%05d.%s", entries.size(), extension);
            e.title = stripExtension(base);
            e.index = item.index;
            try (InputStream in = zip.open(item, 0)) {
                e.duration = AudioProbe.durationMs(in, item.size, base);
            }
            entries.add(e);
        }
        Comparator<String> order = MusicPlayerPlugin.naturalOrder();
        entries.sort((a, b) -> order.compare(a.source, b.source));
        return entries;
    }

    private static EntryStream openEntry(ZipReader reader, int index, long position) throws IOException {
        try {
            ZipReader.Item item = reader.item(index);
            return new EntryStream(reader, reader.open(item, position), item.size);
        } catch (IOException | RuntimeException e) {
            reader.close();
            throw e;
        }
    }

    /** ZIP 안 index번째 항목을 position부터 읽는다. */
    static EntryStream openEntry(File zipFile, int index, long position) throws IOException {
        return openEntry(ZipReader.open(zipFile), index, position);
    }

    /** zipentry://id/파일명 주소를 실제 ZIP 항목으로 찾아 연다. */
    static EntryStream openEntry(Context context, Uri uri, long position) throws IOException {
        try {
            File dir = dirFor(context, PATH_PREFIX + uri.getHost());
            if (dir == null) {
                throw new IOException("잘못된 ZIP 주소입니다.");
            }
            JSONObject meta = readMeta(new File(dir, META));
            JSONArray tracks = meta.getJSONArray("tracks");
            for (int i = 0; i < tracks.length(); i++) {
                JSONObject t = tracks.getJSONObject(i);
                if (t.getString("file").equals(uri.getLastPathSegment())) {
                    return openEntry(reader(context, meta.getString("source")), t.getInt("index"), position);
                }
            }
            throw new IOException("ZIP 안에서 파일을 찾을 수 없습니다.");
        } catch (JSONException e) {
            throw new IOException(e);
        }
    }

    /** 태그와 앨범아트가 들어 있는 곡 앞부분을 읽는다. */
    static byte[] readHead(Context context, Uri uri) throws IOException {
        try (EntryStream entry = openEntry(context, uri, 0)) {
            return readHead(entry.in, entry.size);
        }
    }

    static byte[] readHead(InputStream in, long total) throws IOException {
        byte[] head = new byte[10];
        int got = AudioProbe.readFully(in, head, 0, 10);
        long tag = 0;
        if (got == 10 && head[0] == 'I' && head[1] == 'D' && head[2] == '3') {
            tag = ((head[6] & 0x7F) << 21) | ((head[7] & 0x7F) << 14) | ((head[8] & 0x7F) << 7) | (head[9] & 0x7F);
        }
        // ID3가 없는 형식(FLAC 등)은 앨범아트 위치를 모르므로 앞부분을 넉넉히 읽는다.
        long wanted = tag > 0 ? tag + 10 + 64 * 1024 : 4 * 1024 * 1024;
        int size = (int) Math.min(Math.min(total, wanted), MAX_HEAD);
        byte[] out = new byte[size];
        System.arraycopy(head, 0, out, 0, Math.min(got, size));
        int read = got >= size ? 0 : AudioProbe.readFully(in, out, got, size - got);
        return read + got == size ? out : Arrays.copyOf(out, read + got);
    }

    /** zipentry 주소의 곡이 들어 있는 ZIP 경로와 곡 제목. ZIP 안의 ZIP이면 맨 바깥 ZIP의 경로이고, 제목 앞에 안쪽 ZIP 이름이 붙는다. */
    static String[] describe(Context context, Uri uri) throws IOException, JSONException {
        File dir = dirFor(context, PATH_PREFIX + uri.getHost());
        if (dir == null) {
            throw new IOException("잘못된 ZIP 주소입니다.");
        }
        JSONObject meta = readMeta(new File(dir, META));
        JSONArray tracks = meta.getJSONArray("tracks");
        for (int i = 0; i < tracks.length(); i++) {
            JSONObject t = tracks.getJSONObject(i);
            if (t.getString("file").equals(uri.getLastPathSegment())) {
                String source = meta.getString("source"), title = t.getString("title");
                while (outerOf(source) != null) {
                    title = meta.getString("name") + " › " + title;
                    meta = outerMeta(context, source);
                    source = meta.getString("source");
                }
                return new String[] { source, title };
            }
        }
        throw new IOException("ZIP 안에서 파일을 찾을 수 없습니다.");
    }

    /** 윈도우에서 만든 ZIP은 파일명이 CP949인 경우가 많다. */
    static String decodeName(String name) {
        for (int i = 0; i < name.length(); i++) {
            if (name.charAt(i) > 0xFF) {
                return name; // ZIP이 UTF-8로 표시해 둔 이름은 이미 올바르게 풀려 있다.
            }
        }
        byte[] bytes = name.getBytes(StandardCharsets.ISO_8859_1);
        try {
            return StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes))
                .toString();
        } catch (CharacterCodingException notUtf8) {
            return new String(bytes, koreanCharset());
        }
    }

    private static Charset koreanCharset() {
        for (String candidate : new String[] { "windows-949", "MS949", "x-windows-949", "EUC-KR" }) {
            if (Charset.isSupported(candidate)) {
                return Charset.forName(candidate);
            }
        }
        return StandardCharsets.UTF_8;
    }

    /** 앞부분으로 먼저 계산하고, 안 되는 파일만 느린 전체 분석을 한다. */
    static long readDuration(File file) {
        try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
            long duration = AudioProbe.durationMs(in, file.length(), file.getName());
            if (duration > 0) {
                return duration;
            }
        } catch (IOException ignored) {
            // 아래의 전체 분석으로 넘어간다.
        }
        try (MediaMetadataRetriever r = new MediaMetadataRetriever()) {
            r.setDataSource(file.getPath());
            String value = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            return value == null ? 0 : Long.parseLong(value);
        } catch (Exception e) {
            return 0; // 재생이 시작되면 플레이어가 실제 길이를 알려준다.
        }
    }

    /** 저장해 둔 목록을 폴더 형태로 읽는다. 예전 버전이 풀어 둔 곡은 파일 주소로 재생한다. */
    static JSObject load(Context context, String path) throws IOException, JSONException {
        File dir = dirFor(context, path);
        if (dir == null || !new File(dir, META).exists()) {
            throw new IOException("ZIP을 찾을 수 없습니다.");
        }
        JSONObject meta = readMeta(new File(dir, META));
        JSONArray source = meta.getJSONArray("tracks");
        JSArray tracks = new JSArray();
        for (int i = 0; i < source.length(); i++) {
            JSONObject t = source.getJSONObject(i);
            JSObject track = new JSObject();
            track.put("uri", t.has("index")
                ? ENTRY_SCHEME + "://" + dir.getName() + "/" + t.getString("file")
                : Uri.fromFile(new File(dir, t.getString("file"))).toString());
            track.put("title", t.getString("title"));
            track.put("duration", t.getLong("duration"));
            tracks.put(track);
        }
        JSONArray inner = meta.optJSONArray("zips");
        JSArray zips = new JSArray();
        for (int i = 0; inner != null && i < inner.length(); i++) {
            JSONObject z = inner.getJSONObject(i);
            zips.put(new JSObject().put("name", z.getString("name")).put("size", z.getLong("size"))
                .put("path", INNER_PREFIX + dir.getName() + "/" + z.getInt("index")));
        }
        JSObject folder = new JSObject();
        folder.put("path", path);
        folder.put("name", meta.getString("name"));
        folder.put("tracks", tracks);
        folder.put("zips", zips);
        if (meta.has("source")) {
            folder.put("source", meta.getString("source"));
        }
        return folder;
    }

    /** path는 화면에서 넘어오는 값이므로 zips 바로 아래 폴더만 가리키게 한다. */
    static File dirFor(Context context, String path) {
        if (path == null || !path.startsWith(PATH_PREFIX)) {
            return null;
        }
        String id = path.substring(PATH_PREFIX.length());
        return id.matches("[0-9a-f]+") ? new File(root(context), id) : null;
    }

    static void deleteRecursively(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteRecursively(child);
            }
        }
        file.delete();
    }

    private static String hash(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-1").digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder();
            for (int i = 0; i < 8; i++) {
                out.append(String.format(Locale.ROOT, "%02x", digest[i]));
            }
            return out.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
