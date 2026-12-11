package com.snet.musicapk;

import android.content.Context;
import android.net.Uri;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * WAV·AIFF의 태그를 읽는다. 이 형식은 태그를 소리 뒤(파일 끝 쪽)의 "id3 " 덩어리에 붙여 두는데,
 * 안드로이드 기본 분석기와 미디어 목록은 이것을 읽지 않는다. 그래서 태그를 고쳐도 앱에 반영되지 않았다.
 * 덩어리 머리만 읽고 소리 부분은 건너뛰어서 큰 파일도 빠르다.
 */
final class WavTags {

    /** 태그 덩어리가 이보다 크면(앨범아트가 아주 큰 경우) 앞부분만 읽는다. 글자 태그는 앞에 있다. */
    private static final int MAX_TAG = 4 * 1024 * 1024;

    private WavTags() {}

    static boolean handles(String name) {
        String n = name == null ? "" : name.toLowerCase();
        return n.endsWith(".wav") || n.endsWith(".aif") || n.endsWith(".aiff");
    }

    /** 태그가 없거나 읽지 못하면 빈 표를 돌려준다. 키는 TagReader와 같은 한글 이름이다. */
    static Map<String, String> read(Context context, Uri uri) {
        try (InputStream in = context.getContentResolver().openInputStream(uri)) {
            return in == null ? new LinkedHashMap<>() : read(in);
        } catch (Exception e) {
            return new LinkedHashMap<>();
        }
    }

    static Map<String, String> read(InputStream in) throws IOException {
        Map<String, String> tags = new LinkedHashMap<>();
        byte[] head = new byte[12];
        readFully(in, head, 12);
        String kind = ascii(head, 0);
        boolean riff = kind.equals("RIFF") || kind.equals("RF64");
        boolean aiff = kind.equals("FORM");
        if (!riff && !aiff) {
            return tags;
        }
        Map<String, String> info = new LinkedHashMap<>();
        byte[] chunk = new byte[8];
        try {
        while (true) {
            readFully(in, chunk, 8);
            String id = ascii(chunk, 0);
            long size = riff ? le32(chunk, 4) : be32(chunk, 4);
            long padded = size + (size & 1);
            if (id.equalsIgnoreCase("id3 ") && size >= 10) {
                byte[] body = new byte[(int) Math.min(size, MAX_TAG)];
                readFully(in, body, body.length);
                skip(in, padded - body.length);
                for (Map.Entry<String, String> e : TagReader.parseId3(body).entrySet()) {
                    tags.putIfAbsent(e.getKey(), e.getValue());
                }
            } else if (riff && id.equals("LIST") && size >= 4 && size < 1024 * 1024) {
                byte[] body = new byte[(int) size];
                readFully(in, body, body.length);
                skip(in, padded - size);
                if (ascii(body, 0).equals("INFO")) {
                    readInfo(body, info);
                }
            } else {
                skip(in, padded);
            }
        }
        } catch (EOFException end) {
            // 파일 끝. 길이가 잘못 적힌 파일도 읽은 데까지는 쓴다.
        }
        // ID3가 우선이고, 없는 칸만 RIFF INFO로 채운다.
        for (Map.Entry<String, String> e : info.entrySet()) {
            tags.putIfAbsent(e.getKey(), e.getValue());
        }
        return tags;
    }

    /** RIFF INFO: INAM 제목, IART 아티스트, IPRD 앨범, IGNR 장르, ICRD 연도, ITRK 트랙, ICMT 코멘트 */
    private static void readInfo(byte[] b, Map<String, String> out) {
        int pos = 4;
        while (pos + 8 <= b.length) {
            String id = ascii(b, pos);
            int size = (int) le32(b, pos + 4);
            int data = pos + 8;
            if (size < 0 || data + size > b.length) {
                break;
            }
            String label = infoLabel(id);
            if (label != null) {
                String value = text(b, data, size);
                if (!value.isEmpty()) {
                    out.putIfAbsent(label, value);
                }
            }
            pos = data + size + (size & 1);
        }
    }

    private static String infoLabel(String id) {
        switch (id) {
            case "INAM": return "제목";
            case "IART": return "아티스트";
            case "IPRD": return "앨범";
            case "IGNR": return "장르";
            case "ICRD": return "연도";
            case "ITRK": case "IPRT": return "트랙";
            case "ICMT": return "코멘트";
            default: return null;
        }
    }

    /** INFO 글자는 대개 UTF-8이고, 오래된 한국 프로그램은 EUC-KR로 쓴다. */
    private static String text(byte[] b, int from, int len) {
        int end = from + len;
        while (end > from && b[end - 1] == 0) {
            end--;
        }
        String utf8 = new String(b, from, end - from, StandardCharsets.UTF_8);
        if (utf8.indexOf('�') >= 0) {
            try {
                return new String(b, from, end - from, Charset.forName("EUC-KR")).trim();
            } catch (Exception ignored) {
                // 그대로 쓴다.
            }
        }
        return utf8.trim();
    }

    private static String ascii(byte[] b, int at) {
        return new String(b, at, 4, StandardCharsets.ISO_8859_1);
    }

    private static long le32(byte[] b, int at) {
        return (b[at] & 0xFFL) | (b[at + 1] & 0xFFL) << 8 | (b[at + 2] & 0xFFL) << 16 | (b[at + 3] & 0xFFL) << 24;
    }

    private static long be32(byte[] b, int at) {
        return (b[at] & 0xFFL) << 24 | (b[at + 1] & 0xFFL) << 16 | (b[at + 2] & 0xFFL) << 8 | (b[at + 3] & 0xFFL);
    }

    private static void readFully(InputStream in, byte[] b, int len) throws IOException {
        int got = 0;
        while (got < len) {
            int n = in.read(b, got, len - got);
            if (n < 0) {
                throw new EOFException();
            }
            got += n;
        }
    }

    private static void skip(InputStream in, long n) throws IOException {
        while (n > 0) {
            long s = in.skip(n);
            if (s <= 0) {
                if (in.read() < 0) {
                    throw new EOFException();
                }
                s = 1;
            }
            n -= s;
        }
    }
}
