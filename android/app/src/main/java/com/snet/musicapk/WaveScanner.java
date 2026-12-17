package com.snet.musicapk;

import android.content.Context;
import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;
import java.util.function.BooleanSupplier;

/**
 * 다이얼 테마의 파형. 트랙 전체를 풀면 오래 걸리므로 고른 간격의 지점마다 짧게(0.15초)만 풀어 소리 크기를 잰다.
 * 결과는 지점마다 0~1. 가장 큰 편인 소리를 1로, 그보다 30dB 넘게 작은 소리는 0으로 본다.
 */
final class WaveScanner {
    private static final long WINDOW_US = 150_000;
    private static final long TIMEOUT_US = 10_000;
    private static final double RANGE_DB = 30;

    private WaveScanner() {}

    /** stale이 참이 되면(다른 트랙으로 넘어감) 그만두고 null을 돌려준다. */
    static double[] scan(Context context, Uri uri, int points, BooleanSupplier stale) throws IOException {
        MediaExtractor ex = new MediaExtractor();
        MediaCodec codec = null;
        try {
            ex.setDataSource(context, uri, null);
            MediaFormat format = null;
            for (int i = 0; i < ex.getTrackCount(); i++) {
                MediaFormat f = ex.getTrackFormat(i);
                String mime = f.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) { ex.selectTrack(i); format = f; break; }
            }
            if (format == null || !format.containsKey(MediaFormat.KEY_DURATION)) throw new IOException("no audio");
            long duration = format.getLong(MediaFormat.KEY_DURATION);
            codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));
            codec.configure(format, null, null, 0);
            codec.start();
            double[] db = new double[points];
            for (int i = 0; i < points; i++) {
                if (stale.getAsBoolean()) return null;
                if (i > 0) codec.flush();
                ex.seekTo((long) ((i + 0.5) * duration / points), MediaExtractor.SEEK_TO_CLOSEST_SYNC);
                db[i] = 10 * Math.log10(energy(ex, codec, format) + 1e-9);
            }
            double[] sorted = db.clone();
            Arrays.sort(sorted);
            double top = sorted[(int) (points * 0.95)];
            for (int i = 0; i < points; i++) db[i] = top < -80 ? 0 : Math.max(0, Math.min(1, (db[i] - top + RANGE_DB) / RANGE_DB));
            return db;
        } finally {
            if (codec != null) {
                try { codec.stop(); } catch (Exception ignored) { /* 이미 멈춤 */ }
                codec.release();
            }
            ex.release();
        }
    }

    /** 지금 위치부터 WINDOW_US만큼 풀어 평균 에너지를 잰다. */
    private static double energy(MediaExtractor ex, MediaCodec codec, MediaFormat source) {
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        double sum = 0;
        long count = 0, heardUs = 0;
        boolean inputDone = false;
        int idle = 0;
        while (heardUs < WINDOW_US && idle < 30) {
            if (!inputDone) {
                int in = codec.dequeueInputBuffer(0);
                if (in >= 0) {
                    ByteBuffer buf = codec.getInputBuffer(in);
                    int size = buf == null ? -1 : ex.readSampleData(buf, 0);
                    if (size < 0) {
                        codec.queueInputBuffer(in, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                        inputDone = true;
                    } else {
                        codec.queueInputBuffer(in, 0, size, ex.getSampleTime(), 0);
                        ex.advance();
                    }
                }
            }
            int out = codec.dequeueOutputBuffer(info, TIMEOUT_US);
            if (out < 0) { idle++; continue; }
            idle = 0;
            ByteBuffer buf = codec.getOutputBuffer(out);
            if (buf != null && info.size > 0) {
                MediaFormat of = codec.getOutputFormat();
                int rate = of.containsKey(MediaFormat.KEY_SAMPLE_RATE) ? of.getInteger(MediaFormat.KEY_SAMPLE_RATE) : source.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                int channels = of.containsKey(MediaFormat.KEY_CHANNEL_COUNT) ? of.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : source.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                int encoding = of.containsKey(MediaFormat.KEY_PCM_ENCODING) ? of.getInteger(MediaFormat.KEY_PCM_ENCODING) : AudioFormat.ENCODING_PCM_16BIT;
                int width = encoding == AudioFormat.ENCODING_PCM_FLOAT || encoding == AudioFormat.ENCODING_PCM_32BIT ? 4 : encoding == AudioFormat.ENCODING_PCM_24BIT_PACKED ? 3 : encoding == AudioFormat.ENCODING_PCM_8BIT ? 1 : 2;
                int stride = channels * width, frames = info.size / stride;
                buf.order(ByteOrder.nativeOrder());
                for (int f = 0; f < frames; f += 2) { // 크기만 재므로 첫 채널을 하나 걸러 읽는다.
                    int at = info.offset + f * stride;
                    double v;
                    if (encoding == AudioFormat.ENCODING_PCM_FLOAT) v = buf.getFloat(at);
                    else if (width == 4) v = buf.getInt(at) / 2147483648.0;
                    else if (width == 3) v = ((buf.get(at) & 0xff) | ((buf.get(at + 1) & 0xff) << 8) | (buf.get(at + 2) << 16)) / 8388608.0;
                    else if (width == 1) v = ((buf.get(at) & 0xff) - 128) / 128.0;
                    else v = buf.getShort(at) / 32768.0;
                    sum += v * v;
                    count++;
                }
                heardUs += frames * 1_000_000L / Math.max(1, rate);
            }
            codec.releaseOutputBuffer(out, false);
            if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break;
        }
        return count == 0 ? 0 : sum / count;
    }
}
