package com.snet.musicapk;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;

/**
 * 차 화면의 목록에 보일 앨범아트. 안드로이드 오토는 다른 앱이라 파일을 직접 못 읽고 content 주소로만 받는다.
 * 주소는 이 폰에서만 쓰는 비밀 값으로 만든 이름이라, 목록을 받지 않은 앱은 짐작해서 열 수 없다.
 */
public class ArtProvider extends ContentProvider {

    private static final int SIZE = 320;
    /** 표지 원본이 클 수 있어 한꺼번에 여러 장을 풀지 않는다. */
    private static final Semaphore slots = new Semaphore(2);
    private static final Map<String, String> sources = new ConcurrentHashMap<>();
    private static volatile String secret;

    private static synchronized String secret(Context context) {
        if (secret == null) {
            SharedPreferences prefs = context.getSharedPreferences("art", Context.MODE_PRIVATE);
            secret = prefs.getString("secret", null);
            if (secret == null) {
                secret = UUID.randomUUID().toString();
                prefs.edit().putString("secret", secret).apply();
            }
        }
        return secret;
    }

    static Uri uriFor(Context context, String track) {
        String name;
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest((secret(context) + track).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 16; i++) {
                hex.append(String.format("%02x", hash[i]));
            }
            name = hex.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
        sources.put(name, track);
        // 숨기기를 켜고 끄면 주소가 달라져야 차가 그림을 다시 읽는다.
        return new Uri.Builder().scheme("content").authority(context.getPackageName() + ".art")
            .appendPath(PlaybackService.artHidden(context) ? "blur" : "art").appendPath(name).build();
    }

    private static File dir(Context context) {
        return new File(context.getCacheDir(), "carart");
    }

    /** 앨범아트를 고쳤을 때 만들어 둔 그림을 버린다. */
    static void clear(Context context) {
        File[] files = dir(context).listFiles();
        for (File f : files == null ? new File[0] : files) {
            f.delete();
        }
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(@NonNull Uri uri, @NonNull String mode) throws FileNotFoundException {
        Context context = getContext();
        String name = uri.getLastPathSegment();
        String track = name == null ? null : sources.get(name);
        if (context == null || track == null || !"r".equals(mode)) {
            throw new FileNotFoundException();
        }
        boolean hide = PlaybackService.artHidden(context);
        File file = new File(dir(context), name + (hide ? "_h" : ""));
        if (!file.exists() && !draw(context, track, hide, file)) {
            file = new File(dir(context), "none"); // 앨범아트가 없는 트랙은 모두 같은 그림
            if (!file.exists() && !write(context, blank(context), file)) {
                throw new FileNotFoundException();
            }
        }
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    /** 트랙의 앨범아트를 줄여 file에 쓴다. 앨범아트가 없으면 false */
    private static boolean draw(Context context, String track, boolean hide, File file) {
        slots.acquireUninterruptibly();
        try {
            byte[] bytes = MusicPlayerPlugin.embeddedPicture(context, Uri.parse(track));
            Bitmap art = bytes == null ? null : MusicWidget.decode(bytes, SIZE);
            if (art == null) {
                return false;
            }
            if (hide) {
                art = ArtLoader.blurForWidget(art);
            }
            return write(context, art, file);
        } catch (IOException | RuntimeException e) {
            return false;
        } finally {
            slots.release();
        }
    }

    private static boolean write(Context context, Bitmap art, File file) {
        dir(context).mkdirs();
        try {
            File temp = File.createTempFile("art", null, dir(context));
            try (OutputStream out = new FileOutputStream(temp)) {
                art.compress(Bitmap.CompressFormat.JPEG, 85, out);
            }
            return temp.renameTo(file);
        } catch (IOException e) {
            return false;
        }
    }

    private static Bitmap blank(Context context) {
        Bitmap out = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        canvas.drawColor(0xFF2B3038);
        Drawable icon = context.getDrawable(R.drawable.car_album);
        if (icon != null) {
            icon.setBounds(SIZE / 4, SIZE / 4, SIZE * 3 / 4, SIZE * 3 / 4);
            icon.setAlpha(150);
            icon.draw(canvas);
        }
        return out;
    }

    @Override
    public String getType(@NonNull Uri uri) {
        return "image/jpeg";
    }

    @Nullable
    @Override
    public Cursor query(@NonNull Uri uri, @Nullable String[] projection, @Nullable String selection, @Nullable String[] args, @Nullable String sort) {
        return null;
    }

    @Nullable
    @Override
    public Uri insert(@NonNull Uri uri, @Nullable ContentValues values) {
        return null;
    }

    @Override
    public int delete(@NonNull Uri uri, @Nullable String selection, @Nullable String[] args) {
        return 0;
    }

    @Override
    public int update(@NonNull Uri uri, @Nullable ContentValues values, @Nullable String selection, @Nullable String[] args) {
        return 0;
    }
}
