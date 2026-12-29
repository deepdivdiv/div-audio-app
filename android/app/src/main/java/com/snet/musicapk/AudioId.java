package com.snet.musicapk;

import android.content.Context;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * 소리 지문. 파일 이름, 폴더, 태그, 앨범아트가 달라도 소리 데이터가 같으면 같은 값이 나온다.
 * 폰과 PC의 북마크를 잇는 열쇠이므로 PC의 src/audio-id.js와 계산이 똑같아야 한다. 규칙을 바꾸면 VERSION도 올린다.
 * 소리 부분의 길이와, 그 1/4·1/2·3/4 지점의 16KB를 SHA-1로 줄인 값이다(소리를 풀지 않는다).
 */
final class AudioId {

    static final String VERSION = "1";
    private static final int CHUNK = 16 * 1024;
    private static final int HEAD = 64 * 1024;
    private static final int OGG_TAIL = 128 * 1024;
    private static final int[][] BITRATES = {
        { 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448 },
        { 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384 },
        { 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320 },
        { 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256 },
        { 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160 }
    };
    private static final int[] SAMPLE_RATES = { 44100, 48000, 32000 };

    interface Source {
        long size();

        /** pos부터 length바이트까지 읽고 읽은 수를 돌려준다. 끝을 넘으면 짧게 읽는다. */
        int read(long pos, byte[] into, int length) throws IOException;
    }

    private AudioId() {}

    static String of(Context context, Uri uri) throws IOException {
        if (ZipLibrary.ENTRY_SCHEME.equals(uri.getScheme())) {
            try (ZipSource zip = new ZipSource(context, uri)) {
                return of(zip);
            }
        }
        try (ParcelFileDescriptor fd = context.getContentResolver().openFileDescriptor(uri, "r")) {
            if (fd == null) {
                throw new IOException();
            }
            try (FileInputStream in = new FileInputStream(fd.getFileDescriptor())) {
                FileChannel file = in.getChannel();
                long size = file.size();
                return of(new Source() {
                    @Override
                    public long size() {
                        return size;
                    }

                    @Override
                    public int read(long pos, byte[] into, int length) throws IOException {
                        ByteBuffer b = ByteBuffer.wrap(into, 0, length);
                        while (b.hasRemaining()) {
                            int n = file.read(b, pos + b.position());
                            if (n < 0) {
                                break;
                            }
                        }
                        return b.position();
                    }
                });
            }
        }
    }

    /** ZIP 안의 트랙. 앞으로 읽을 때는 이어 읽고, 뒤로 갈 때만 다시 연다. */
    private static final class ZipSource implements Source, AutoCloseable {
        private final Context context;
        private final Uri uri;
        private ZipLibrary.EntryStream entry;
        private long at;

        ZipSource(Context context, Uri uri) throws IOException {
            this.context = context;
            this.uri = uri;
            entry = ZipLibrary.openEntry(context, uri, 0);
        }

        @Override
        public long size() {
            return entry.size;
        }

        @Override
        public int read(long pos, byte[] into, int length) throws IOException {
            if (pos < at) {
                entry.close();
                entry = ZipLibrary.openEntry(context, uri, pos);
            } else {
                AudioProbe.skipFully(entry.in, pos - at);
            }
            int n = AudioProbe.readFully(entry.in, into, 0, length);
            at = pos + n;
            return n;
        }

        @Override
        public void close() throws IOException {
            entry.close();
        }
    }

    /** 소리를 찾지 못하면 null */
    static String of(Source s) throws IOException {
        long size = s.size(), start = 0;
        byte[] b = new byte[HEAD];
        int n;
        // ID3v2가 두 번 붙은 파일도 있다.
        for (int i = 0; ; i++) {
            n = read(s, start, b, HEAD);
            if (i >= 4 || n < 10 || !matches(b, 0, "ID3")) {
                break;
            }
            long tag = ((b[6] & 0x7F) << 21) | ((b[7] & 0x7F) << 14) | ((b[8] & 0x7F) << 7) | (b[9] & 0x7F);
            start += tag + 10 + ((b[5] & 0x10) != 0 ? 10 : 0);
        }
        if (n < 12) {
            return null;
        }
        if (matches(b, 0, "OggS")) {
            return ogg(s, start, size);
        }
        long end = trimEnd(s, start, size);
        if (matches(b, 0, "fLaC")) {
            long p = start + 4;
            byte[] h = new byte[4];
            for (int i = 0; i < 10000 && read(s, p, h, 4) == 4; i++) {
                p += 4 + (((h[1] & 0xFF) << 16) | ((h[2] & 0xFF) << 8) | (h[3] & 0xFF));
                if ((h[0] & 0x80) != 0) {
                    break;
                }
            }
            return hash(s, "flac", p, end);
        }
        if (matches(b, 0, "RIFF") && matches(b, 8, "WAVE")) {
            byte[] h = new byte[8];
            long p = start + 12;
            for (int i = 0; i < 10000 && read(s, p, h, 8) == 8; i++) {
                long length = little(h, 4);
                if (matches(h, 0, "data")) {
                    long left = size - p - 8;
                    return hash(s, "wav", p + 8, p + 8 + (length == 0 || length > left ? left : length));
                }
                p += 8 + length + (length & 1);
            }
            return null;
        }
        if (matches(b, 4, "ftyp")) {
            byte[] h = new byte[16];
            long p = start, from = 0, to = 0;
            for (int i = 0; i < 100000 && p < size && read(s, p, h, 16) >= 8; i++) {
                long length = big(h, 0), header = 8;
                if (length == 1) {
                    length = (big(h, 8) << 32) | big(h, 12);
                    header = 16;
                } else if (length == 0) {
                    length = size - p;
                }
                if (length < header) {
                    break;
                }
                if (matches(h, 4, "mdat") && length - header > to - from) {
                    from = p + header;
                    to = Math.min(size, p + length);
                }
                p += length;
            }
            return hash(s, "mp4", from, to);
        }
        // MP3: 태그 편집기가 첫 프레임 앞의 빈칸을 줄이거나 늘리므로 첫 프레임부터 센다.
        for (int i = 0; i + 4 <= n; i++) {
            int frame = frameBytes(b, i, n);
            if (frame > 0 && (i + frame + 4 > n || frameBytes(b, i + frame, n) > 0)) {
                return hash(s, "mpeg", start + i, end);
            }
        }
        return hash(s, "raw", start, end);
    }

    /** 끝에 붙은 ID3v1과 APE 태그를 뺀 자리 */
    private static long trimEnd(Source s, long start, long size) throws IOException {
        long end = size;
        byte[] t = new byte[32];
        for (int i = 0; i < 4; i++) {
            long before = end;
            if (end - start >= 128 && read(s, end - 128, t, 3) == 3 && matches(t, 0, "TAG")) {
                end -= 128;
            }
            if (end - start >= 32 && read(s, end - 32, t, 32) == 32 && matches(t, 0, "APETAGEX")) {
                long length = little(t, 12) + ((t[23] & 0x80) != 0 ? 32 : 0);
                if (length >= 32 && length <= end - start) {
                    end -= length;
                }
            }
            if (end == before) {
                break;
            }
        }
        return end;
    }

    /**
     * OGG는 태그를 고치면 페이지 번호와 검사값이 모두 바뀐다. 그래서 스트림 번호, 끝 위치,
     * 그리고 페이지 머리를 뺀 소리 부분의 앞 16KB를 쓴다.
     */
    private static String ogg(Source s, long start, long size) throws IOException {
        byte[] h = new byte[27 + 255], tail = new byte[OGG_TAIL];
        byte[] body = new byte[CHUNK];
        int filled = 0;
        byte[] serial = null;
        long p = start;
        for (int i = 0; i < 100000 && filled < CHUNK; i++) {
            int n = read(s, p, h, h.length);
            if (n < 27 || !matches(h, 0, "OggS")) {
                break;
            }
            int segments = h[26] & 0xFF, length = 0;
            for (int k = 0; k < segments && 27 + k < n; k++) {
                length += h[27 + k] & 0xFF;
            }
            if (serial == null) {
                serial = new byte[] { h[14], h[15], h[16], h[17] };
            }
            long granule = little(h, 6) | (little(h, 10) << 32);
            if (granule > 0) {
                byte[] part = new byte[Math.min(length, CHUNK - filled)];
                int got = read(s, p + 27 + segments, part, part.length);
                System.arraycopy(part, 0, body, filled, got);
                filled += got;
            }
            p += 27 + segments + length;
        }
        if (serial == null || filled == 0) {
            return null;
        }
        long from = Math.max(start, size - OGG_TAIL);
        int n = read(s, from, tail, OGG_TAIL);
        for (int i = n - 27; i >= 0; i--) {
            if (matches(tail, i, "OggS")) {
                MessageDigest d = digest("ogg", 0);
                d.update(serial);
                d.update(tail, i + 6, 8);
                d.update(body, 0, filled);
                return finish(d);
            }
        }
        return null;
    }

    private static String hash(Source s, String kind, long start, long end) throws IOException {
        long length = end - start;
        if (length <= 0) {
            return null;
        }
        MessageDigest d = digest(kind, length);
        byte[] b = new byte[CHUNK];
        if (length <= CHUNK * 4L) {
            for (long p = start; p < end; ) {
                int n = read(s, p, b, (int) Math.min(CHUNK, end - p));
                if (n <= 0) {
                    return null;
                }
                d.update(b, 0, n);
                p += n;
            }
        } else {
            for (int q = 1; q <= 3; q++) {
                int want = (int) Math.min(CHUNK, length - length / 4 * q);
                if (read(s, start + length / 4 * q, b, want) != want) {
                    return null; // 덜 받은 파일이다.
                }
                d.update(b, 0, want);
            }
        }
        return finish(d);
    }

    private static MessageDigest digest(String kind, long length) {
        try {
            MessageDigest d = MessageDigest.getInstance("SHA-1");
            d.update((VERSION + ":" + kind + ":" + length + ":").getBytes(StandardCharsets.US_ASCII));
            return d;
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String finish(MessageDigest d) {
        StringBuilder out = new StringBuilder(VERSION).append('-');
        byte[] h = d.digest();
        for (int i = 0; i < 12; i++) {
            out.append(Character.forDigit((h[i] >> 4) & 15, 16)).append(Character.forDigit(h[i] & 15, 16));
        }
        return out.toString();
    }

    private static int frameBytes(byte[] b, int i, int length) {
        if (i + 4 > length || (b[i] & 0xFF) != 0xFF || (b[i + 1] & 0xE0) != 0xE0) {
            return 0;
        }
        int version = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3, rate = (b[i + 2] >> 4) & 15, sample = (b[i + 2] >> 2) & 3;
        if (version == 1 || layer == 0 || rate == 0 || rate == 15 || sample == 3) {
            return 0;
        }
        boolean mpeg1 = version == 3;
        int bits = BITRATES[mpeg1 ? 3 - layer : (layer == 3 ? 3 : 4)][rate - 1] * 1000;
        int hz = SAMPLE_RATES[sample] >> (version == 3 ? 0 : version == 2 ? 1 : 2), padding = (b[i + 2] >> 1) & 1;
        int samples = layer == 1 && !mpeg1 ? 576 : 1152;
        return layer == 3 ? (12 * bits / hz + padding) * 4 : samples / 8 * bits / hz + padding;
    }

    private static int read(Source s, long pos, byte[] into, int length) throws IOException {
        return pos < 0 || pos >= s.size() ? 0 : Math.max(0, s.read(pos, into, length));
    }

    private static boolean matches(byte[] b, int i, String text) {
        for (int k = 0; k < text.length(); k++) {
            if (b[i + k] != text.charAt(k)) {
                return false;
            }
        }
        return true;
    }

    private static long big(byte[] b, int i) {
        return ((b[i] & 0xFFL) << 24) | ((b[i + 1] & 0xFFL) << 16) | ((b[i + 2] & 0xFFL) << 8) | (b[i + 3] & 0xFFL);
    }

    private static long little(byte[] b, int i) {
        return (b[i] & 0xFFL) | ((b[i + 1] & 0xFFL) << 8) | ((b[i + 2] & 0xFFL) << 16) | ((b[i + 3] & 0xFFL) << 24);
    }
}
