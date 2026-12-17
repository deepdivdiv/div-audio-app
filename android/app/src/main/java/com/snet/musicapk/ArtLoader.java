package com.snet.musicapk;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.Paint;
import android.net.Uri;
import androidx.annotation.NonNull;
import androidx.media3.common.util.BitmapLoader;
import androidx.media3.datasource.DataSourceBitmapLoader;
import androidx.media3.session.CacheBitmapLoader;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 알림·잠금화면·블루투스 기기에 보내는 앨범아트. '앨범아트 숨기기'가 켜져 있으면 흐리게 해서 보낸다. */
final class ArtLoader implements BitmapLoader {

    /** 흐린 그림의 긴 변. 작은 그림을 그대로 보내면 카드가 늘리면서 각이 져 보인다. */
    private static final int SIZE = 480;
    /** 흐린 세기. 세부는 뭉개지고 형체는 알아볼 만큼만(더 세게 하면 색 덩어리만 남는다). */
    private static final int BLUR_SIZE = 120, BLUR_RADIUS = 1;
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();

    /** 같은 트랙이면 같은 future를 돌려주므로, 흐린 그림도 그것에 맞춰 하나만 기억한다. */
    private final BitmapLoader source;
    private ListenableFuture<Bitmap> blurredFrom, blurred;

    ArtLoader(Context context) {
        source = new CacheBitmapLoader(new DataSourceBitmapLoader(context));
    }

    @Override
    public boolean supportsMimeType(@NonNull String mimeType) {
        return source.supportsMimeType(mimeType);
    }

    @NonNull
    @Override
    public ListenableFuture<Bitmap> decodeBitmap(@NonNull byte[] data) {
        return hide(source.decodeBitmap(data));
    }

    @NonNull
    @Override
    public ListenableFuture<Bitmap> loadBitmap(@NonNull Uri uri) {
        return hide(source.loadBitmap(uri));
    }

    private synchronized ListenableFuture<Bitmap> hide(ListenableFuture<Bitmap> art) {
        if (!PlaybackService.hideArt) {
            return art;
        }
        if (art != blurredFrom) {
            blurredFrom = art;
            blurred = Futures.transform(art, ArtLoader::blur, worker);
        }
        return blurred;
    }

    /** 시스템이 카드에 어두운 막을 덧씌우므로, 어두운 표지는 흐리게만 하면 검은 판으로 보인다. 평균 밝기를 이만큼 올린다. */
    private static final float TARGET_LUMA = 185f;
    private static final float MAX_GAIN = 5f;
    private static final float SATURATION = 1.5f;

    private static Bitmap brighten(Bitmap src) {
        int w = src.getWidth(), h = src.getHeight();
        int[] px = new int[w * h];
        src.getPixels(px, 0, w, 0, 0, w, h);
        float sum = 0;
        for (int p : px) {
            sum += 0.299f * Color.red(p) + 0.587f * Color.green(p) + 0.114f * Color.blue(p);
        }
        float gain = Math.min(MAX_GAIN, Math.max(1f, TARGET_LUMA / Math.max(1f, sum / px.length)));
        ColorMatrix color = new ColorMatrix();
        color.setSaturation(SATURATION);
        ColorMatrix light = new ColorMatrix();
        light.setScale(gain, gain, gain, 1f);
        color.postConcat(light);
        Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Paint paint = new Paint();
        paint.setColorFilter(new ColorMatrixColorFilter(color));
        new Canvas(out).drawBitmap(src, 0, 0, paint);
        return out;
    }

    private static Bitmap blur(Bitmap art) {
        return enlarge(art, brighten(MusicWidget.blur(art, BLUR_SIZE, BLUR_RADIUS)));
    }

    /** 위젯용. 위젯에는 시스템이 어두운 막을 씌우지 않으므로 밝기는 그대로 둔다. */
    static Bitmap blurForWidget(Bitmap art) {
        return enlarge(art, MusicWidget.blur(art, BLUR_SIZE, BLUR_RADIUS));
    }

    private static Bitmap enlarge(Bitmap art, Bitmap small) {
        float scale = (float) SIZE / Math.max(art.getWidth(), art.getHeight());
        return Bitmap.createScaledBitmap(
            small,
            Math.max(1, Math.round(art.getWidth() * scale)),
            Math.max(1, Math.round(art.getHeight() * scale)),
            true
        );
    }
}
