package com.snet.musicapk;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

/** 디자인 테마 위젯의 그림. LP는 레코드만, 다이얼은 다이얼만 그리고 나머지는 투명하다. 비율은 앱 화면(theme.css, dial.js)과 같다. */
final class WidgetArt {

    private static final int SIZE = 480;
    private static final float C = SIZE / 2f;
    /** 다이얼 눈금은 위를 0도로 -140~140도 */
    private static final float SWEEP = 140f;

    private WidgetArt() {}

    private static Paint paint() {
        return new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    }

    private static Paint line(int color, float width) {
        Paint p = paint();
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeCap(Paint.Cap.ROUND);
        p.setStrokeWidth(width);
        p.setColor(color);
        return p;
    }

    private static Paint fill(int color) {
        Paint p = paint();
        p.setColor(color);
        return p;
    }

    private static Paint shade(Shader shader) {
        Paint p = paint();
        p.setShader(shader);
        return p;
    }

    private static void icon(Context c, Canvas canvas, boolean playing, int color, float size) {
        Drawable d = ContextCompat.getDrawable(c, playing ? R.drawable.wg_pause : R.drawable.wg_play);
        if (d == null) {
            return;
        }
        d = d.mutate();
        d.setTint(color);
        d.setBounds(Math.round(C - size / 2), Math.round(C - size / 2), Math.round(C + size / 2), Math.round(C + size / 2));
        d.draw(canvas);
    }

    /** 앨범아트가 없거나 무채색일 때의 빛 고리 색 */
    static final int[] PLAIN_GLOW = {0xFFFFDDB5, 0xFFC4D8FF};

    /** 빛 고리 색: 표지에서 가장 두드러진 색과, 그것과 확실히 다른 두 번째 색. 빛으로 보이게 밝게 한다. */
    static int[] glow(Bitmap art) {
        int n = 32, bins = 24;
        Bitmap small = Bitmap.createScaledBitmap(art, n, n, true);
        int[] px = new int[n * n];
        small.getPixels(px, 0, n, 0, 0, n, n);
        float[] weight = new float[bins], hsv = new float[3];
        float all = 0;
        for (int p : px) {
            Color.colorToHSV(p, hsv);
            float w = hsv[1] * hsv[1] * hsv[2];
            weight[(int) (hsv[0] / 360 * bins) % bins] += w;
            all += w;
        }
        if (all < n * n * .012f) {
            return PLAIN_GLOW;
        }
        int first = 0;
        for (int i = 1; i < bins; i++) {
            if (weight[i] > weight[first]) first = i;
        }
        int second = -1;
        for (int i = 0; i < bins; i++) {
            int gap = Math.min(Math.abs(i - first), bins - Math.abs(i - first));
            if (gap >= 3 && (second < 0 || weight[i] > weight[second])) second = i;
        }
        // 한 가지 색뿐인 표지는 이웃한 색을 짝으로 쓴다.
        float a = (first + .5f) * 360 / bins, b = weight[second] > weight[first] * .08f ? (second + .5f) * 360 / bins : (a + 40) % 360;
        return new int[] {Color.HSVToColor(new float[] {a, .6f, 1}), Color.HSVToColor(new float[] {b, .55f, 1})};
    }

    /** LP 위젯에서 도는 층: 재생 화면처럼 판 전체에 인쇄된 앨범아트와 소리골. 앨범아트가 없으면 소리골만 돈다(바이닐은 레이아웃의 wg_vinyl).
        angle은 지난번에 멈춘 각도다. 나머지 층(wg_lp_*.webp)은 재생 화면의 CSS를 그대로 찍어 둔 그림이다. */
    static Bitmap spin(Context c, @Nullable Bitmap art, float angle) {
        Bitmap out = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        canvas.rotate(angle, C, C);
        if (art != null) {
            float face = (C - 8) * .92f;
            BitmapShader shader = new BitmapShader(art, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
            Matrix m = new Matrix();
            float scale = 2 * face / Math.min(art.getWidth(), art.getHeight());
            m.setScale(scale, scale);
            m.postTranslate(C - art.getWidth() * scale / 2, C - art.getHeight() * scale / 2);
            shader.setLocalMatrix(m);
            canvas.drawCircle(C, C, face, shade(shader));
        }
        Bitmap grooves = BitmapFactory.decodeResource(c.getResources(), R.drawable.wg_lp_grooves);
        if (grooves != null) {
            canvas.drawBitmap(grooves, null, new RectF(0, 0, SIZE, SIZE), paint());
            grooves.recycle();
        }
        return out;
    }

    /** 스노우볼의 반지름과, 유리벽이 시작되는 자리(반지름의 비율). 눈·유리 그림(wg_globe_*.webp)과 같은 값이다. */
    private static final float BALL = 228f, WALL = .9f;

    /** 유리구슬의 굴절: 구슬 가운데에서 p만큼 떨어진 곳에 앨범아트의 어디가 비치는지(둘 다 0~1).
        안쪽은 볼록 렌즈라 가운데가 커지고 가장자리가 눌린다. 유리벽에서는 상이 뒤집혀 빠르게 되감긴다. */
    private static float lens(float p) {
        if (p < WALL) {
            float t = p / WALL;
            return .99f * (.62f * t + .38f * (float) Math.pow(t, 3.6));
        }
        float t = (p - WALL) / (1 - WALL);
        return .99f - .75f * t * t * (1.6f - .6f * t);
    }

    /** 유리구슬 속의 앨범아트. 가장자리로 갈수록 빨강과 파랑이 조금씩 갈라진다(유리의 색 번짐). 점마다 계산하므로 작업 스레드에서 트랙마다 한 번만 부른다. */
    static Bitmap globe(Bitmap art) {
        int n = SIZE, side = Math.min(art.getWidth(), art.getHeight());
        Bitmap square = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888);
        float scale = (float) n / side;
        Matrix m = new Matrix();
        m.setScale(scale, scale);
        m.postTranslate((n - art.getWidth() * scale) / 2, (n - art.getHeight() * scale) / 2);
        new Canvas(square).drawBitmap(art, m, paint());
        int[] src = new int[n * n], out = new int[n * n];
        square.getPixels(src, 0, n, 0, 0, n, n);
        square.recycle();
        for (int y = 0; y < n; y++) {
            for (int x = 0; x < n; x++) {
                float dx = (x + .5f - C) / BALL, dy = (y + .5f - C) / BALL, p = (float) Math.sqrt(dx * dx + dy * dy);
                if (p > 1.006f) {
                    continue;
                }
                float q = Math.min(p, 1), bend = lens(q) / Math.max(q, 1e-4f) * C;
                float split = .003f + .05f * (float) Math.pow(q, 7), shade = .66f + .4f * (float) Math.sqrt(1 - q * q);
                int red = sample(src, n, dx * bend * (1 + split), dy * bend * (1 + split), 16, shade);
                int green = sample(src, n, dx * bend, dy * bend, 8, shade);
                int blue = sample(src, n, dx * bend * (1 - split), dy * bend * (1 - split), 0, shade);
                int alpha = Math.round(255 * Math.max(0, Math.min(1, (1 - p) * BALL + .5f)));
                out[y * n + x] = alpha << 24 | red << 16 | green << 8 | blue;
            }
        }
        return Bitmap.createBitmap(out, n, n, Bitmap.Config.ARGB_8888);
    }

    /** 가운데에서 (u, v)만큼 떨어진 곳의 색 하나(shift로 고른다)를 둘레 네 점에서 섞어 읽는다. */
    private static int sample(int[] px, int n, float u, float v, int shift, float shade) {
        u = Math.max(0, Math.min(n - 1.001f, u + n / 2f));
        v = Math.max(0, Math.min(n - 1.001f, v + n / 2f));
        int i = (int) u, j = (int) v, k = j * n + i;
        float f = u - i, g = v - j;
        float top = (px[k] >> shift & 255) * (1 - f) + (px[k + 1] >> shift & 255) * f;
        float low = (px[k + n] >> shift & 255) * (1 - f) + (px[k + n + 1] >> shift & 255) * f;
        return Math.min(255, Math.round((top * (1 - g) + low * g) * shade));
    }

    /** 다이얼: 바깥은 폴더 전체 막대, 안쪽 눈금은 지금 트랙, 가운데는 시간과 재생 단추. */
    static Bitmap dial(Context c, int bg, int ink, int accent, boolean dark, float track, float folder, String now, String total, boolean playing) {
        Bitmap out = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        float r = C - 8, d = 2 * r * .97f;
        Paint base = fill(dark ? 0xFF121214 : bg);
        base.setShadowLayer(6, 0, 2, 0x55000000);
        canvas.drawCircle(C, C, r, base);
        int rgb = ink & 0x00FFFFFF;
        float bar = d * .472f;
        RectF box = new RectF(C - bar, C - bar, C + bar, C + bar);
        canvas.drawArc(box, -90 - SWEEP, 2 * SWEEP, false, line(rgb | 0x38000000, 4));
        if (folder > 0) {
            canvas.drawArc(box, -90 - SWEEP, 2 * SWEEP * folder, false, line(rgb | 0xC8000000, 4));
        }
        double end = angle(folder);
        canvas.drawCircle(C + (float) Math.cos(end) * bar, C + (float) Math.sin(end) * bar, 8, fill(ink));
        int ticks = 91;
        for (int i = 0; i < ticks; i++) {
            float f = i / (ticks - 1f);
            double a = angle(f);
            float from = d * .35f, to = from + d * (i % 10 == 0 ? .06f : .038f), x = (float) Math.cos(a), y = (float) Math.sin(a);
            boolean played = f <= track;
            canvas.drawLine(C + x * from, C + y * from, C + x * to, C + y * to, line(played ? accent : rgb | 0x55000000, 4));
        }
        // 무광 금속 손잡이
        float knob = d * .325f;
        Paint body = fill(dark ? 0xFF101113 : 0xFFC9CDD4);
        body.setShadowLayer(16, 0, 9, dark ? 0xA0000000 : 0x40000000);
        canvas.drawCircle(C, C, knob, body);
        int[] face = dark ? new int[] {0xFF4A4B4F, 0xFF313235, 0xFF1F2022} : new int[] {0xFFFFFFFF, 0xFFF8F9FB, 0xFFE8EAEF};
        float in = knob * .94f;
        canvas.drawCircle(C, C, in, shade(new LinearGradient(C - in * .7f, C - in * .8f, C + in * .6f, C + in * .85f, face, new float[] {0, .45f, 1}, Shader.TileMode.CLAMP)));
        canvas.drawCircle(C, C, in - 1, line(dark ? 0x2EFFFFFF : 0xCCFFFFFF, 2));
        // 가운데 단추
        float button = d * .115f;
        canvas.drawCircle(C, C, button, fill(dark ? 0xFF26272A : 0xFFFBFCFD));
        canvas.drawCircle(C, C, button, line(accent, 3));
        icon(c, canvas, playing, accent, button * .95f);
        Paint text = fill(ink);
        text.setTextAlign(Paint.Align.CENTER);
        text.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        text.setTextSize(d * .075f);
        canvas.drawText(now, C, C - d * .165f, text);
        text.setTypeface(Typeface.DEFAULT);
        text.setTextSize(d * .048f);
        text.setAlpha(0xC0);
        canvas.drawText(total, C, C + d * .215f, text);
        return out;
    }

    private static double angle(float f) {
        return Math.toRadians(-90 - SWEEP + 2 * SWEEP * Math.min(1, Math.max(0, f)));
    }
}
