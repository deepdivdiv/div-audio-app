package com.snet.musicapk;

import android.content.Context;
import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.List;

/**
 * 앨범아트 숨기기의 음표 물결을 소리에 맞추려고, 트랙의 한 구간(보통 30초)을 미리 풀어 소리가 커지는 순간(비트)을 찾는다.
 * 재생 중인 소리를 엿듣지 않고 파일을 따로 읽으므로 마이크 권한이 필요 없고, 시간은 트랙 안의 위치(ms)라서
 * 배속·이동·블루투스 지연과 상관없이 화면의 재생 위치에 맞춰 터뜨리면 된다.
 */
final class BeatScanner {
    private static final int HOP_MS = 20;       // 소리 크기를 재는 간격
    private static final int MIN_GAP_MS = 180;  // 비트 사이 최소 간격(둠칫의 '칫'까지는 잡는다)
    private static final long TIMEOUT_US = 10_000;

    private BeatScanner() {}

    static JSObject scan(Context context, Uri uri, long fromMs, long toMs) throws IOException {
        MediaExtractor ex = new MediaExtractor();
        MediaCodec codec = null;
        try {
            ex.setDataSource(context, uri, null);
            int track = -1;
            MediaFormat format = null;
            for (int i = 0; i < ex.getTrackCount(); i++) {
                MediaFormat f = ex.getTrackFormat(i);
                String mime = f.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) { track = i; format = f; break; }
            }
            if (track < 0) throw new IOException("no audio");
            ex.selectTrack(track);
            ex.seekTo(fromMs * 1000, MediaExtractor.SEEK_TO_PREVIOUS_SYNC);
            codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));
            codec.configure(format, null, null, 0);
            codec.start();

            int rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
            int channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
            int encoding = AudioFormat.ENCODING_PCM_16BIT;
            List<long[]> hops = new ArrayList<>(); // [시각 ms, 에너지 ×1e6]
            double sum = 0;
            int count = 0, hopFrames = Math.max(1, rate * HOP_MS / 1000);
            long hopStartMs = -1;
            boolean inputDone = false, outputDone = false;
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            while (!outputDone) {
                boolean busy = false;
                // 넣을 수 있는 만큼 넣고(기다리지 않음), 나온 만큼 꺼낸다. 아무 일도 없을 때만 잠깐 기다린다.
                while (!inputDone) {
                    int in = codec.dequeueInputBuffer(0);
                    if (in < 0) break;
                    busy = true;
                    ByteBuffer buf = codec.getInputBuffer(in);
                    int size = buf == null ? -1 : ex.readSampleData(buf, 0);
                    if (size < 0 || ex.getSampleTime() > toMs * 1000) {
                        codec.queueInputBuffer(in, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                        inputDone = true;
                    } else {
                        codec.queueInputBuffer(in, 0, size, ex.getSampleTime(), 0);
                        ex.advance();
                    }
                }
                while (true) {
                    int out = codec.dequeueOutputBuffer(info, busy ? 0 : TIMEOUT_US);
                    if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        MediaFormat of = codec.getOutputFormat();
                        rate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                        channels = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                        encoding = of.containsKey(MediaFormat.KEY_PCM_ENCODING) ? of.getInteger(MediaFormat.KEY_PCM_ENCODING) : AudioFormat.ENCODING_PCM_16BIT;
                        hopFrames = Math.max(1, rate * HOP_MS / 1000);
                        continue;
                    }
                    if (out < 0) break;
                    busy = true;
                    ByteBuffer buf = codec.getOutputBuffer(out);
                    if (buf != null && info.size > 0) {
                        buf.position(info.offset).limit(info.offset + info.size);
                        buf.order(ByteOrder.nativeOrder());
                        int width = encoding == AudioFormat.ENCODING_PCM_FLOAT || encoding == AudioFormat.ENCODING_PCM_32BIT ? 4 : encoding == AudioFormat.ENCODING_PCM_24BIT_PACKED ? 3 : encoding == AudioFormat.ENCODING_PCM_8BIT ? 1 : 2;
                        int frames = info.size / (channels * width);
                        long baseUs = info.presentationTimeUs;
                        int stride = channels * width;
                        for (int f = 0; f < frames; f++) {
                            // 첫 채널만 읽는다(비트 찾기에는 충분하고 빠르다).
                            int at = info.offset + f * stride;
                            double v;
                            if (encoding == AudioFormat.ENCODING_PCM_FLOAT) v = buf.getFloat(at);
                            else if (width == 4) v = buf.getInt(at) / 2147483648.0;
                            else if (width == 3) v = ((buf.get(at) & 0xff) | ((buf.get(at + 1) & 0xff) << 8) | (buf.get(at + 2) << 16)) / 8388608.0;
                            else if (width == 1) v = ((buf.get(at) & 0xff) - 128) / 128.0;
                            else v = buf.getShort(at) / 32768.0;
                            if (count == 0) hopStartMs = (baseUs + (long) f * 1_000_000 / rate) / 1000;
                            sum += v * v;
                            if (++count >= hopFrames) {
                                if (hopStartMs >= fromMs && hopStartMs <= toMs) hops.add(new long[] { hopStartMs, (long) (sum / count * 1e6) });
                                sum = 0; count = 0;
                            }
                        }
                    }
                    codec.releaseOutputBuffer(out, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) { outputDone = true; break; }
                }
            }
            return detect(hops, fromMs, toMs);
        } finally {
            if (codec != null) {
                try { codec.stop(); } catch (Exception ignored) { /* 이미 멈춤 */ }
                codec.release();
            }
            ex.release();
        }
    }

    /**
     * 소리 크기(dB)가 바로 앞 구간보다 확 커지는 순간을 비트로 본다. 문턱은 그 구간의 평균+표준편차로 그때그때 정한다.
     * 세기(0~1)는 물결의 크기와 진하기에 쓴다.
     */
    private static JSObject detect(List<long[]> hops, long fromMs, long toMs) {
        int n = hops.size();
        double[] db = new double[n], flux = new double[n];
        for (int i = 0; i < n; i++) db[i] = 10 * Math.log10(hops.get(i)[1] / 1e6 + 1e-9);
        for (int i = 0; i < n; i++) {
            double prev = 0; int k = 0;
            for (int j = Math.max(0, i - 8); j < i; j++) { prev += db[j]; k++; }
            prev = k == 0 ? db[i] : prev / k;
            flux[i] = db[i] > -50 ? Math.max(0, db[i] - prev) : 0; // 거의 무음은 빼고
        }
        double mean = 0, sq = 0;
        for (double f : flux) { mean += f; sq += f * f; }
        mean = n == 0 ? 0 : mean / n;
        double std = n == 0 ? 0 : Math.sqrt(Math.max(0, sq / n - mean * mean));
        double threshold = Math.max(2.5, mean + std);
        double top = threshold;
        for (double f : flux) top = Math.max(top, f);
        JSArray times = new JSArray(), power = new JSArray();
        long last = Long.MIN_VALUE / 2;
        for (int i = 1; i + 1 < n; i++) {
            if (flux[i] < threshold || flux[i] < flux[i - 1] || flux[i] < flux[i + 1]) continue;
            long t = hops.get(i)[0];
            if (t - last < MIN_GAP_MS) continue;
            last = t;
            times.put(t);
            power.put((Object) (Math.round(Math.min(1, 0.35 + 0.65 * (flux[i] - threshold) / Math.max(1e-6, top - threshold)) * 100) / 100.0)); // put(double)은 예외를 던진다
        }
        JSObject out = new JSObject();
        out.put("from", fromMs);
        out.put("to", n == 0 ? toMs : hops.get(n - 1)[0]);
        out.put("times", times);
        out.put("power", power);
        return out;
    }
}
