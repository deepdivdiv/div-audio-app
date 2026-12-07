package com.snet.musicapk;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.InputStream;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;
import org.jaudiotagger.audio.AudioFile;
import org.jaudiotagger.audio.AudioFileIO;
import org.jaudiotagger.tag.FieldKey;
import org.jaudiotagger.tag.Tag;
import org.jaudiotagger.tag.images.Artwork;
import org.junit.Test;

/** 태그 편집이 앱의 태그 읽기와 맞는지 확인한다. */
public class TagWriteTest {

    private static File copy(String name) throws Exception {
        File out = File.createTempFile("tag", "." + name.substring(name.lastIndexOf('.') + 1));
        out.deleteOnExit();
        try (InputStream in = TagWriteTest.class.getResourceAsStream("/" + name)) {
            Files.write(out.toPath(), in.readAllBytes());
        }
        return out;
    }

    private static Artwork art(byte[] data) {
        return FileOps.picture(data, "image/png", 1, 1);
    }

    private static final byte[] PNG = {
        (byte) 0x89, 'P', 'N', 'G', 13, 10, 26, 10, 0, 0, 0, 13, 'I', 'H', 'D', 'R', 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, (byte) 0xc4, (byte) 0x89
    };

    private static void edit(File f, Map<String, String> values, Artwork picture, boolean removeArt) throws Exception {
        FileOps.configure();
        AudioFile af = AudioFileIO.read(f);
        FileOps.apply(af.getTagOrCreateAndSetDefault(), values, picture, removeArt);
        af.commit();
    }

    @Test
    public void mp3KoreanTagsReadBackByAppReader() throws Exception {
        for (String name : new String[] { "tag_v23.mp3", "tag_v24.mp3", "noheader.mp3" }) {
            File f = copy(name);
            Map<String, String> v = new HashMap<>();
            v.put("title", "가을 강의 1화");
            v.put("artist", "홍길동");
            v.put("album", "샘플 앨범 1");
            v.put("track", "3/12");
            v.put("comment", "");
            edit(f, v, art(PNG), false);

            Map<String, String> tags = TagReader.parseId3(Files.readAllBytes(f.toPath()));
            assertEquals(name, "가을 강의 1화", tags.get("제목"));
            assertEquals(name, "홍길동", tags.get("아티스트"));
            assertEquals(name, "샘플 앨범 1", tags.get("앨범"));

            Tag tag = AudioFileIO.read(f).getTag();
            assertEquals(name, "3", tag.getFirst(FieldKey.TRACK));
            assertEquals(name, "12", tag.getFirst(FieldKey.TRACK_TOTAL));
            assertArrayEquals(name, PNG, tag.getFirstArtwork().getBinaryData());

            // 바꾸지 않은 태그는 그대로, 앨범아트만 지운다.
            Map<String, String> only = new HashMap<>();
            only.put("artist", "김철수");
            edit(f, only, null, true);
            tag = AudioFileIO.read(f).getTag();
            assertEquals(name, "가을 강의 1화", tag.getFirst(FieldKey.TITLE));
            assertEquals(name, "김철수", tag.getFirst(FieldKey.ARTIST));
            assertNull(name, tag.getFirstArtwork());
        }
    }

    @Test
    public void flacAndOggTags() throws Exception {
        for (String name : new String[] { "tone.flac", "tone.ogg", "moov_start.m4a" }) {
            File f = copy(name);
            Map<String, String> v = new HashMap<>();
            v.put("title", "무손실 음원");
            v.put("albumArtist", "여러 아티스트");
            v.put("disc", "1/2");
            edit(f, v, art(PNG), false);
            Tag tag = AudioFileIO.read(f).getTag();
            assertEquals(name, "무손실 음원", tag.getFirst(FieldKey.TITLE));
            assertEquals(name, "여러 아티스트", tag.getFirst(FieldKey.ALBUM_ARTIST));
            assertEquals(name, "1", tag.getFirst(FieldKey.DISC_NO));
            assertFalse(name, tag.getArtworkList().isEmpty());
        }
    }

    @Test
    public void rejectsNonNumericTrack() throws Exception {
        File f = copy("tag_v23.mp3");
        Map<String, String> v = new HashMap<>();
        v.put("track", "셋");
        try {
            edit(f, v, null, false);
            throw new AssertionError("숫자가 아닌 트랙 번호를 받았다");
        } catch (java.io.IOException expected) {
            assertTrue(expected.getMessage().contains("숫자"));
        }
    }

    @Test
    public void taggableFormats() {
        assertTrue(FileOps.isTaggable("mp3"));
        assertTrue(FileOps.isTaggable("flac"));
        assertFalse(FileOps.isTaggable("opus"));
        assertFalse(FileOps.isTaggable("aac"));
    }
}
