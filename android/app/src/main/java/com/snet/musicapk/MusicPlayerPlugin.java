package com.snet.musicapk;

import android.Manifest;
import android.content.ComponentName;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.content.ContentResolver;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.media.MediaDataSource;
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.view.Window;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.core.util.Consumer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;
import com.google.common.util.concurrent.ListenableFuture;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "MusicPlayer",
    permissions = {
        @Permission(alias = "audio", strings = { Manifest.permission.READ_MEDIA_AUDIO }),
        @Permission(alias = "storage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE }),
        @Permission(alias = "write", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class MusicPlayerPlugin extends Plugin {

    private static final long TICK_MS = 500;
    private static final int THUMB_SIZE = 144;
    private static final String DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
    private static final int MAX_IMPORT_BYTES = 10 * 1024 * 1024;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService thumbs = Executors.newFixedThreadPool(2);
    private final ExecutorService beats = Executors.newSingleThreadExecutor();
    private final ExecutorService waves = Executors.newSingleThreadExecutor();
    private final ExecutorService ids = Executors.newSingleThreadExecutor();
    private ActivityResultLauncher<IntentSenderRequest> cloudLogin;
    private PluginCall cloudCall;
    private volatile String waveUri; // 마지막으로 파형을 물은 트랙. 바뀌면 재던 것을 그만둔다.
    private ListenableFuture<MediaController> controllerFuture;
    private MediaController controller;

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            emitState();
            if (controller != null && controller.isPlaying()) {
                main.postDelayed(this, TICK_MS);
            }
        }
    };

    private final Player.Listener listener = new Player.Listener() {
        @Override
        public void onEvents(Player player, Player.Events events) {
            main.removeCallbacks(ticker);
            ticker.run();
        }

        @Override
        public void onPlayerError(PlaybackException error) {
            notifyListeners("playError", new JSObject());
        }
    };

    @Override
    public void load() {
        current = new java.lang.ref.WeakReference<>(this);
        dropDriveAccess();
        cloudLogin = getBridge().registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), this::cloudPicked);
        SessionToken token = new SessionToken(getContext(), new ComponentName(getContext(), PlaybackService.class));
        controllerFuture = new MediaController.Builder(getContext(), token).buildAsync();
        controllerFuture.addListener(
            () -> {
                try {
                    controller = controllerFuture.get();
                    controller.addListener(listener);
                    ticker.run();
                } catch (Exception ignored) {
                    controller = null;
                }
            },
            ContextCompat.getMainExecutor(getContext())
        );
    }

    @Override
    protected void handleOnDestroy() {
        main.removeCallbacks(ticker);
        thumbs.shutdownNow();
        beats.shutdownNow();
        waveUri = null;
        waves.shutdownNow();
        ids.shutdownNow();
        if (controllerFuture != null) {
            MediaController.releaseFuture(controllerFuture);
        }
        controller = null;
    }

    /** 2.5.5에만 있던 '드라이브' 기능이 받아 둔 파일 읽기 권한과 목록을 돌려준다. 연결한 폴더(tree)의 권한은 그대로 둔다. */
    private void dropDriveAccess() {
        for (UriPermission p : getContext().getContentResolver().getPersistedUriPermissions()) {
            if (!DocumentsContract.isTreeUri(p.getUri())) {
                int flags = (p.isReadPermission() ? Intent.FLAG_GRANT_READ_URI_PERMISSION : 0) | (p.isWritePermission() ? Intent.FLAG_GRANT_WRITE_URI_PERMISSION : 0);
                try {
                    getContext().getContentResolver().releasePersistableUriPermission(p.getUri(), flags);
                } catch (SecurityException ignored) {
                    // 이미 돌려준 권한이다.
                }
            }
        }
        getContext().deleteSharedPreferences("cloud");
    }

    private void withController(PluginCall call, Consumer<MediaController> action) {
        controllerFuture.addListener(
            () -> {
                if (controller == null) {
                    call.reject("플레이어에 연결하지 못했습니다.");
                    return;
                }
                action.accept(controller);
                call.resolve();
            },
            ContextCompat.getMainExecutor(getContext())
        );
    }

    private void emitState() {
        if (controller == null || controller.getMediaItemCount() == 0) {
            return;
        }
        JSObject state = new JSObject();
        long duration = controller.getDuration();
        state.put("index", controller.getCurrentMediaItemIndex());
        state.put("position", controller.getCurrentPosition());
        state.put("duration", Math.max(duration, 0));
        state.put("speed", PlaybackService.requestedSpeed);
        MediaItem current = controller.getCurrentMediaItem();
        if (current != null) {
            state.put("uri", current.mediaId);
        }
        state.put("folder", PlaybackService.queueFolder);
        state.put("car", PlaybackService.carChanges);
        PlaybackService service = PlaybackService.instance;
        state.put("sleepLeft", service == null ? 0 : service.sleepLeft());
        state.put("sleepEnd", service != null && service.sleepAtEnd());
        state.put("playing", controller.getPlayWhenReady()
            && controller.getPlaybackState() != Player.STATE_ENDED
            && controller.getPlaybackState() != Player.STATE_IDLE);
        notifyListeners("state", state);
    }

    // ---- 권한 ----

    private boolean hasFileAccess() {
        if (BuildConfig.STORE) {
            return !TreeBrowser.roots(getContext()).isEmpty();
        }
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            ? Environment.isExternalStorageManager()
            : getPermissionState("storage") == PermissionState.GRANTED;
    }

    private void resolveAccess(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", hasFileAccess());
        result.put("store", BuildConfig.STORE);
        result.put("version", BuildConfig.VERSION_NAME);
        result.put("restored", MainActivity.restored);
        result.put("eink", isEink());
        call.resolve(result);
    }

    /** 전자잉크 기기인지 제조사와 모델 이름으로 짐작한다. 안드로이드에는 화면 종류를 알려 주는 표준 방법이 없다. 틀리면 설정에서 끄고 켠다. */
    private static boolean isEink() {
        String id = (Build.MANUFACTURER + " " + Build.BRAND + " " + Build.MODEL).toLowerCase(java.util.Locale.ROOT);
        for (String name : new String[] { "onyx", "boox", "boyue", "likebook", "meebook", "bigme", "hanvon", "ireader", "hyread",
            "crema", "ridibooks", "pocketbook", "supernote", "ratta", "viwoods", "dasung", "moaan", "inkpalm" }) {
            if (id.contains(name)) return true;
        }
        return false;
    }

    /** 다른 앱의 화면(폴더 고르기, 파일 고르기, 설정)을 연다. 이북리더기처럼 그 화면을 뺀 기기에서는 앱이 꺼지지 않게 이유를 알린다. */
    private void openScreen(PluginCall call, Intent intent, String callback) {
        try {
            startActivityForResult(call, intent, callback);
        } catch (android.content.ActivityNotFoundException e) {
            call.reject("이 기기에는 파일이나 폴더를 고르는 화면이 없습니다. 기기의 '파일'(Files) 앱이 꺼져 있다면 켠 뒤 다시 해 주세요.");
        }
    }

    @PluginMethod
    public void hasAccess(PluginCall call) {
        resolveAccess(call);
    }

    /** 색상 테마에 맞춰 앱 바탕과 상태 표시줄 아이콘 색을 바꾼다. */
    @PluginMethod
    public void setTheme(PluginCall call) {
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", true));
        boolean statusDark = Boolean.TRUE.equals(call.getBoolean("statusDark", dark)); // 기록 탭은 밝은 테마에서도 상태바 뒤에 앨범아트가 온다.
        int color = Color.parseColor(call.getString("color", "#000000"));
        getActivity().runOnUiThread(() -> {
            Window window = getActivity().getWindow();
            window.getDecorView().setBackgroundColor(color);
            getBridge().getWebView().setBackgroundColor(color);
            WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
            bars.setAppearanceLightStatusBars(!statusDark);
            bars.setAppearanceLightNavigationBars(!dark);
            call.resolve();
        });
    }

    /** ZIP과 폴더를 그대로 보려면 '모든 파일 접근'이 필요하고, 이 권한은 설정 화면에서만 켤 수 있다. */
    @PluginMethod
    public void requestAccess(PluginCall call) {
        if (BuildConfig.STORE) {
            Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                .putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            openScreen(call, picker, "folderPicked");
        } else if (hasFileAccess()) {
            resolveAccess(call);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                Uri.parse("package:" + getContext().getPackageName())
            );
            openScreen(call, intent, "accessResult");
        } else {
            requestPermissionForAlias("storage", call, "accessCallback");
        }
    }

    /** 앱을 다시 켜도 쓸 수 있도록 권한을 저장해 둔다. 파일 삭제·이름 바꾸기·태그 편집에 쓰기 권한도 받는다. */
    @ActivityCallback
    private void folderPicked(PluginCall call, ActivityResult result) {
        Intent data = result.getData();
        if (data != null && data.getData() != null) {
            int granted = data.getFlags() & Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            getContext().getContentResolver().takePersistableUriPermission(data.getData(), granted | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
        resolveAccess(call);
    }

    /**
     * 예전에 읽기 권한만 받고 연결한 폴더에 쓰기 권한을 다시 받는다.
     * 같은 폴더를 다시 골라야 그 폴더의 파일 주소로 쓸 수 있다.
     */
    @PluginMethod
    public void grantWrite(PluginCall call) {
        String uri = call.getString("uri", "");
        if (uri.startsWith(TreeBrowser.ZIP_PREFIX)) {
            uri = uri.substring(TreeBrowser.ZIP_PREFIX.length());
        }
        Uri tree;
        try {
            Uri u = Uri.parse(uri);
            tree = DocumentsContract.buildTreeDocumentUri(u.getAuthority(), DocumentsContract.getTreeDocumentId(u));
        } catch (Exception e) {
            call.reject("폴더를 찾지 못했습니다.");
            return;
        }
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .putExtra(Intent.EXTRA_LOCAL_ONLY, true)
            .putExtra(DocumentsContract.EXTRA_INITIAL_URI, DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree)))
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        call.getData().put("tree", tree.toString());
        openScreen(call, picker, "writePicked");
    }

    @ActivityCallback
    private void writePicked(PluginCall call, ActivityResult result) {
        JSObject out = new JSObject();
        Intent data = result.getData();
        String tree = call.getString("tree", "");
        if (data == null || data.getData() == null) {
            out.put("granted", false);
            call.resolve(out);
            return;
        }
        Uri picked = data.getData();
        boolean same = picked.toString().equals(tree);
        boolean write = (data.getFlags() & Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != 0;
        if (same && write) {
            getContext().getContentResolver().takePersistableUriPermission(picked,
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        }
        out.put("granted", same && write);
        out.put("other", !same);
        call.resolve(out);
    }

    @PluginMethod
    public void removeFolder(PluginCall call) {
        String tree = call.getString("tree");
        if (tree != null) {
            try {
                getContext().getContentResolver().releasePersistableUriPermission(
                    Uri.parse(tree), Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            } catch (SecurityException e) {
                try {
                    // 쓰기 권한 없이 연결한 예전 폴더다.
                    getContext().getContentResolver().releasePersistableUriPermission(Uri.parse(tree), Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (SecurityException ignored) {
                    // 이미 끊긴 연결이다.
                }
            }
        }
        resolveAccess(call);
    }

    @ActivityCallback
    private void accessResult(PluginCall call, ActivityResult result) {
        resolveAccess(call);
    }

    @PermissionCallback
    private void accessCallback(PluginCall call) {
        resolveAccess(call);
    }

    // ---- 라이브러리 ----

    private String audioAlias() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ? "audio" : "storage";
    }

    /** 개인용은 모든 파일 접근으로 읽고, 스토어 버전은 오디오 읽기 권한이 따로 필요하다. */
    private boolean hasLibraryAccess() {
        return BuildConfig.STORE ? getPermissionState(audioAlias()) == PermissionState.GRANTED : hasFileAccess();
    }

    @PluginMethod
    public void getLibrary(PluginCall call) {
        new Thread(() -> {
            JSObject result = new JSObject();
            if (!hasLibraryAccess()) {
                result.put("denied", true);
                call.resolve(result);
                return;
            }
            try {
                JSArray tracks = LibraryScanner.scan(getContext());
                // 스토어판은 연결한 폴더 아래 파일만 보여 준다. 폰 전체의 음원(벨소리 폴더, 다른 앱 녹음 등)이 섞이지 않게.
                if (BuildConfig.STORE) {
                    List<String> roots = TreeBrowser.rootPaths(getContext());
                    JSArray kept = new JSArray();
                    for (int i = 0; i < tracks.length(); i++) {
                        JSONObject t = tracks.optJSONObject(i);
                        if (t != null && TreeBrowser.under(roots, t.optString("dir"))) kept.put(t);
                    }
                    tracks = kept;
                }
                result.put("tracks", tracks);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("트랙 목록을 읽지 못했습니다.");
            }
        }).start();
    }

    @PluginMethod
    public void requestAudio(PluginCall call) {
        if (hasLibraryAccess() || !BuildConfig.STORE) {
            audioCallback(call);
        } else {
            requestPermissionForAlias(audioAlias(), call, "audioCallback");
        }
    }

    @PermissionCallback
    private void audioCallback(PluginCall call) {
        call.resolve(new JSObject().put("granted", hasLibraryAccess()));
    }

    // ---- 시스템 글꼴 ----

    @PluginMethod
    public void getSystemFonts(PluginCall call) {
        if (!SystemFontExporter.supported()) {
            call.resolve(new JSObject().put("fonts", new JSArray()));
            return;
        }
        main.post(() -> {
            try {
                List<Object> found = SystemFontExporter.find(getActivity());
                new Thread(() -> {
                    try {
                        call.resolve(SystemFontExporter.export(getContext(), found));
                    } catch (Exception e) {
                        call.reject("글꼴을 읽지 못했습니다.");
                    }
                }).start();
            } catch (RuntimeException e) {
                call.reject("글꼴을 찾지 못했습니다.");
            }
        });
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || getPermissionState("notifications") == PermissionState.GRANTED) {
            call.resolve();
        } else {
            requestPermissionForAlias("notifications", call, "notificationsCallback");
        }
    }

    @PermissionCallback
    private void notificationsCallback(PluginCall call) {
        call.resolve();
    }

    // ---- 파일 탐색 ----

    @PluginMethod
    public void listDir(PluginCall call) {
        String path = call.getString("path");
        new Thread(() -> {
            try {
                call.resolve(FileBrowser.list(getContext(), path, () -> notifyListeners("zipBusy", new JSObject())));
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "폴더를 읽지 못했습니다." : e.getMessage());
            }
        }).start();
    }

    /** 1, 2, 10 순서가 되도록 숫자를 값으로 비교한다. */
    static Comparator<String> naturalOrder() {
        return (a, b) -> {
            int i = 0, j = 0;
            while (i < a.length() && j < b.length()) {
                char x = a.charAt(i), y = b.charAt(j);
                if (Character.isDigit(x) && Character.isDigit(y)) {
                    int si = i, sj = j;
                    while (i < a.length() && Character.isDigit(a.charAt(i))) i++;
                    while (j < b.length() && Character.isDigit(b.charAt(j))) j++;
                    String n = a.substring(si, i).replaceFirst("^0+(?=.)", "");
                    String m = b.substring(sj, j).replaceFirst("^0+(?=.)", "");
                    int cmp = n.length() != m.length() ? n.length() - m.length() : n.compareTo(m);
                    if (cmp != 0) return cmp;
                } else {
                    int cmp = Character.compare(Character.toLowerCase(x), Character.toLowerCase(y));
                    if (cmp != 0) return cmp;
                    i++;
                    j++;
                }
            }
            return (a.length() - i) - (b.length() - j);
        };
    }

    // ---- 앨범아트 ----

    static void setSource(Context context, MediaMetadataRetriever r, Uri uri) throws IOException {
        if (ZipLibrary.ENTRY_SCHEME.equals(uri.getScheme())) {
            r.setDataSource(new BytesSource(ZipLibrary.readHead(context, uri)));
        } else {
            r.setDataSource(context, uri);
        }
    }

    /** 곡에 들어 있는 앨범아트. 위젯도 같이 쓴다. */
    static byte[] embeddedPicture(Context context, Uri uri) throws IOException {
        try (MediaMetadataRetriever r = new MediaMetadataRetriever()) {
            setSource(context, r, uri);
            return r.getEmbeddedPicture();
        }
    }

    @PluginMethod
    public void getArt(PluginCall call) {
        String uri = call.getString("uri");
        new Thread(() -> {
            JSObject result = new JSObject();
            try {
                byte[] art = embeddedPicture(getContext(), Uri.parse(uri));
                if (art != null) {
                    result.put("dataUrl", toDataUrl(art, 800));
                }
            } catch (Exception ignored) {
                // 앨범아트가 없거나 읽을 수 없으면 기본 이미지를 그대로 둔다.
            }
            call.resolve(result);
        }).start();
    }

    /** 앨범아트 숨기기의 음표 물결용: 트랙의 from~to ms 구간에서 소리가 커지는 순간(비트)을 찾는다. */
    @PluginMethod
    public void scanBeats(PluginCall call) {
        String uriText = call.getString("uri");
        // getLong은 JS 정수(Integer)를 못 읽고 기본값을 준다. 그래서 optLong으로 읽는다.
        long from = call.getData().optLong("from", 0L);
        long to = call.getData().optLong("to", from + 30000);
        if (uriText == null) { call.reject("uri"); return; }
        beats.execute(() -> {
            try {
                Uri uri = Uri.parse(uriText);
                if (ZipLibrary.ENTRY_SCHEME.equals(uri.getScheme())) { call.reject("zip"); return; }
                call.resolve(BeatScanner.scan(getContext(), uri, from, to));
            } catch (Exception e) {
                call.reject("scan");
            }
        });
    }

    /** 다이얼 테마의 파형: 트랙을 points개 지점으로 나눠 잰 소리 크기(0~1). 재는 사이 다른 트랙을 물으면 levels 없이 답한다. */
    @PluginMethod
    public void scanWave(PluginCall call) {
        String uriText = call.getString("uri");
        int points = Math.max(20, Math.min(400, call.getInt("points", 150)));
        if (uriText == null) { call.reject("uri"); return; }
        Uri uri = Uri.parse(uriText);
        if (ZipLibrary.ENTRY_SCHEME.equals(uri.getScheme())) { call.reject("unsupported"); return; }
        waveUri = uriText;
        waves.execute(() -> {
            try {
                double[] levels = WaveScanner.scan(getContext(), uri, points, () -> !uriText.equals(waveUri));
                JSObject result = new JSObject();
                if (levels != null) {
                    JSArray list = new JSArray();
                    for (double v : levels) list.put((Object) (Math.round(v * 100) / 100.0));
                    result.put("levels", list);
                }
                call.resolve(result);
            } catch (Exception e) {
                call.reject("scan");
            }
        });
    }

    /**
     * 리스트용 작은 앨범아트. 한 번 만든 결과는 저장해 둔다.
     * 앨범아트가 없다는 결과는 그때의 파일 크기와 함께 저장하고, 파일 크기가 바뀌면 다시 읽는다.
     * (태그를 고치는 중에 읽어서 '없음'으로 굳어 버리는 일을 막는다.) 읽다가 실패한 결과는 저장하지 않는다.
     */
    @PluginMethod
    public void getThumb(PluginCall call) {
        String uri = call.getString("uri");
        int size = call.getInt("size", THUMB_SIZE);
        thumbs.execute(() -> {
            JSObject result = new JSObject();
            int epoch = thumbEpoch;
            try {
                File dir = new File(getContext().getCacheDir(), "thumbs");
                File cached = new File(dir, Integer.toHexString(uri.hashCode()) + "_" + uri.length() + "_" + size);
                String dataUrl = cached.exists() ? new String(Files.readAllBytes(cached.toPath()), StandardCharsets.UTF_8) : null;
                if (dataUrl != null && !dataUrl.startsWith("data:")) {
                    // '없음' 기록: 크기가 같을 때만 믿는다. 예전 형식(빈 값)은 다시 읽는다.
                    long now = sizeOf(Uri.parse(uri));
                    if (dataUrl.isEmpty() || !dataUrl.equals(NO_ART + now)) dataUrl = null;
                }
                if (dataUrl == null) {
                    byte[] art = null;
                    boolean failed = false;
                    try {
                        art = embeddedPicture(getContext(), Uri.parse(uri));
                    } catch (Exception e) {
                        failed = true;
                    }
                    dataUrl = art == null ? "" : toDataUrl(art, size);
                    // 읽는 사이에 태그를 고쳤으면 저장하지 않는다.
                    if (!failed && epoch == thumbEpoch) {
                        dir.mkdirs();
                        String keep = art == null ? NO_ART + sizeOf(Uri.parse(uri)) : dataUrl;
                        Files.write(cached.toPath(), keep.getBytes(StandardCharsets.UTF_8));
                    }
                }
                if (dataUrl.startsWith("data:")) {
                    result.put("dataUrl", dataUrl);
                }
            } catch (Exception ignored) {
                // 저장에 실패해도 음표 아이콘이 나올 뿐이다.
            }
            call.resolve(result);
        });
    }

    private static final String NO_ART = "none:";
    /** 태그를 고칠 때마다 올라간다. 그 전에 시작한 앨범아트 읽기는 결과를 저장하지 않는다. */
    private volatile int thumbEpoch = 0;

    /** 파일 크기. 알 수 없으면 -1. */
    private long sizeOf(Uri uri) {
        try {
            if ("file".equals(uri.getScheme())) return new File(uri.getPath()).length();
            if (!"content".equals(uri.getScheme())) return -1;
            try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.SIZE }, null, null, null)) {
                int at = c != null && c.moveToFirst() ? c.getColumnIndex(OpenableColumns.SIZE) : -1;
                if (at >= 0 && !c.isNull(at)) return c.getLong(at);
            }
        } catch (Exception ignored) {
            // 크기를 모르면 -1로 둔다.
        }
        return -1;
    }

    // ---- 태그 ----

    private byte[] headOf(Uri uri) throws IOException {
        if (ZipLibrary.ENTRY_SCHEME.equals(uri.getScheme())) {
            return ZipLibrary.readHead(getContext(), uri);
        }
        try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
            return in == null ? new byte[0] : ZipLibrary.readHead(in, Long.MAX_VALUE);
        }
    }

    private static void fill(Map<String, String> tags, MediaMetadataRetriever r, String label, int key) {
        String value = r.extractMetadata(key);
        if (value != null && !value.trim().isEmpty() && !tags.containsKey(label)) {
            tags.put(label, value.trim());
        }
    }

    private static void pair(JSArray out, String label, String value) {
        JSObject item = new JSObject();
        item.put("label", label);
        item.put("value", value);
        out.put(item);
    }

    @PluginMethod
    public void getTags(PluginCall call) {
        String uriText = call.getString("uri");
        new Thread(() -> {
            Uri uri = Uri.parse(uriText);
            Map<String, String> tags = new HashMap<>();
            JSArray tech = new JSArray();
            JSObject result = new JSObject();
            try {
                tags = TagReader.parseId3(headOf(uri));
            } catch (Exception ignored) {
                // 기본 분석기가 읽을 수 있는 만큼 보여 준다.
            }
            // WAV·AIFF는 태그가 파일 끝 쪽에 있어서 앞부분과 기본 분석기로는 읽히지 않는다.
            if (tags.isEmpty() && !ZipLibrary.ENTRY_SCHEME.equals(uri.getScheme())) {
                tags.putAll(WavTags.read(getContext(), uri));
            }
            try (MediaMetadataRetriever r = new MediaMetadataRetriever()) {
                setSource(getContext(), r, uri);
                fill(tags, r, "제목", MediaMetadataRetriever.METADATA_KEY_TITLE);
                fill(tags, r, "아티스트", MediaMetadataRetriever.METADATA_KEY_ARTIST);
                fill(tags, r, "앨범", MediaMetadataRetriever.METADATA_KEY_ALBUM);
                fill(tags, r, "앨범 아티스트", MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST);
                fill(tags, r, "장르", MediaMetadataRetriever.METADATA_KEY_GENRE);
                fill(tags, r, "연도", MediaMetadataRetriever.METADATA_KEY_YEAR);
                fill(tags, r, "트랙", MediaMetadataRetriever.METADATA_KEY_CD_TRACK_NUMBER);
                fill(tags, r, "디스크", MediaMetadataRetriever.METADATA_KEY_DISC_NUMBER);
                fill(tags, r, "작곡가", MediaMetadataRetriever.METADATA_KEY_COMPOSER);
                fill(tags, r, "작사가", MediaMetadataRetriever.METADATA_KEY_WRITER);
                String mime = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE);
                if (mime != null) {
                    pair(tech, "형식", mime);
                }
                String bitrate = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE);
                if (bitrate != null) {
                    pair(tech, "비트레이트", Long.parseLong(bitrate) / 1000 + " kbps");
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    String rate = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_SAMPLERATE);
                    if (rate != null) {
                        pair(tech, "샘플레이트", rate + " Hz");
                    }
                }
            } catch (Exception ignored) {
                // ZIP 안의 일부 형식은 앞부분만으로 분석되지 않는다.
            }
            JSArray list = new JSArray();
            for (String label : TagReader.ORDER) {
                if (tags.containsKey(label)) {
                    pair(list, label, tags.remove(label));
                }
            }
            for (Map.Entry<String, String> extra : tags.entrySet()) {
                pair(list, extra.getKey(), extra.getValue());
            }
            try {
                describeFile(uri, result);
            } catch (Exception ignored) {
                // 경로를 몰라도 태그는 보여 준다.
            }
            result.put("tags", list);
            result.put("tech", tech);
            call.resolve(result);
        }).start();
    }

    private void describeFile(Uri uri, JSObject result) throws Exception {
        String scheme = uri.getScheme();
        if (ZipLibrary.ENTRY_SCHEME.equals(scheme)) {
            String[] info = ZipLibrary.describe(getContext(), uri);
            result.put("path", info[0] + " › " + info[1]);
            try (ZipLibrary.EntryStream entry = ZipLibrary.openEntry(getContext(), uri, 0)) {
                result.put("size", entry.size);
            }
        } else if (DocumentsContract.isDocumentUri(getContext(), uri)) {
            String[] columns = { OpenableColumns.SIZE };
            try (Cursor c = getContext().getContentResolver().query(uri, columns, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    result.put("size", c.getLong(0));
                }
            }
            result.put("path", DocumentsContract.getDocumentId(uri).replaceFirst("^primary:", ""));
        } else if ("file".equals(scheme)) {
            result.put("path", uri.getPath());
            result.put("size", new File(uri.getPath()).length());
        } else {
            String[] columns = { MediaStore.Audio.Media.DATA, MediaStore.Audio.Media.SIZE };
            try (Cursor c = getContext().getContentResolver().query(uri, columns, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    result.put("path", c.getString(0));
                    result.put("size", c.getLong(1));
                }
            }
        }
    }

    // ---- 재생 기록 ----

    /** 재생 서비스가 모아 둔 들은 시간을 넘기고 비운다. 화면이 받아서 달력 기록에 합친다. */
    @PluginMethod
    public void takeListens(PluginCall call) {
        main.post(() -> {
            PlaybackService service = PlaybackService.instance;
            JSObject out = new JSObject();
            try {
                out.put("days", ListenLog.get().take(getContext(), service == null ? null : service.player()));
            } catch (Exception e) {
                out.put("days", new JSObject());
            }
            call.resolve(out);
        });
    }

    // ---- 파일 관리 ----

    private interface FileTask {
        JSObject run() throws Exception;
    }

    private void runFileOp(PluginCall call, FileTask task) {
        new Thread(() -> {
            try {
                JSObject result = task.run();
                call.resolve(result == null ? new JSObject() : result);
            } catch (Exception e) {
                String message = e.getMessage() == null ? "작업을 마치지 못했습니다." : e.getMessage();
                call.reject(message, FileOps.READ_ONLY.equals(message) ? "READ_ONLY" : null);
            }
        }).start();
    }

    @PluginMethod
    public void deleteItem(PluginCall call) {
        String path = call.getString("path");
        runFileOp(call, () -> {
            FileOps.delete(getContext(), path);
            return null;
        });
    }

    @PluginMethod
    public void renameItem(PluginCall call) {
        String path = call.getString("path"), name = call.getString("name");
        boolean keepExt = Boolean.TRUE.equals(call.getBoolean("keepExt", false));
        runFileOp(call, () -> {
            JSObject out = new JSObject();
            ResumeStore resume = new ResumeStore(getContext());
            String before = resume.key(path), after = FileOps.rename(getContext(), path, name, keepExt);
            resume.renamed(before, ResumeStore.filePath(after));
            out.put("path", after);
            return out;
        });
    }

    @PluginMethod
    public void readTags(PluginCall call) {
        String uri = call.getString("uri");
        runFileOp(call, () -> FileOps.readTags(getContext(), uri));
    }

    @PluginMethod
    public void writeTags(PluginCall call) {
        String uri = call.getString("uri");
        JSObject fields = call.getObject("fields", new JSObject());
        String art = call.getString("art");
        boolean removeArt = Boolean.TRUE.equals(call.getBoolean("removeArt", false));
        runFileOp(call, () -> {
            FileOps.writeTags(getContext(), uri, fields, art, removeArt);
            forgetThumbs(uri);
            return null;
        });
    }

    /** 앨범아트를 바꾸면 리스트용 작은 그림을 다시 만들게 한다. */
    private void forgetThumbs(String uri) {
        thumbEpoch++;
        ArtProvider.clear(getContext());
        File[] cached = new File(getContext().getCacheDir(), "thumbs").listFiles();
        String prefix = Integer.toHexString(uri.hashCode()) + "_" + uri.length() + "_";
        if (cached != null) {
            for (File f : cached) {
                if (f.getName().startsWith(prefix)) {
                    f.delete();
                }
            }
        }
    }

    // ---- 내보내기 ----

    /** 안드로이드 9까지는 갤러리와 Download 폴더에 쓰려면 저장소 쓰기 권한이 있어야 한다. 받아야 하면 묻고 true를 돌려준다. */
    private boolean askWrite(PluginCall call, String callback) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q || getPermissionState("write") == PermissionState.GRANTED) {
            return false;
        }
        requestPermissionForAlias("write", call, callback);
        return true;
    }

    @PermissionCallback
    private void saveTextCallback(PluginCall call) {
        if (getPermissionState("write") == PermissionState.GRANTED) saveText(call);
        else call.reject("저장소 권한이 없어 저장하지 못했습니다.");
    }

    @PermissionCallback
    private void saveImageCallback(PluginCall call) {
        if (getPermissionState("write") == PermissionState.GRANTED) saveImage(call);
        else call.reject("저장소 권한이 없어 저장하지 못했습니다.");
    }

    @PluginMethod
    public void saveText(PluginCall call) {
        if (askWrite(call, "saveTextCallback")) {
            return;
        }
        String name = call.getString("name", "bookmarks.txt").replaceAll("[\\\\/:*?\"<>|]", "_");
        String text = call.getString("text", "");
        new Thread(() -> {
            try {
                if (BuildConfig.STORE && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    saveToDownloads(name, text);
                    call.resolve(new JSObject().put("path", "Download/" + name));
                    return;
                }
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                dir.mkdirs();
                File file = new File(dir, name);
                Files.write(file.toPath(), text.getBytes(StandardCharsets.UTF_8));
                // 파일 앱과 PC 연결에서 바로 보이도록 알린다.
                MediaScannerConnection.scanFile(getContext(), new String[] { file.getPath() }, null, null);
                JSObject result = new JSObject();
                result.put("path", file.getPath());
                call.resolve(result);
            } catch (Exception e) {
                call.reject("파일을 저장하지 못했습니다.");
            }
        }).start();
    }

    /** 앱이 떠 있을 때 알림창에서 북마크를 누르면 화면이 바로 가져가게 알린다. */
    static void marksAdded() {
        MusicPlayerPlugin plugin = current == null ? null : current.get();
        if (plugin != null) {
            plugin.notifyListeners("marksAdded", new JSObject());
        }
    }

    private static java.lang.ref.WeakReference<MusicPlayerPlugin> current;

    // ---- 자동 백업 ----

    private static final String BACKUP_DIR = "DIV AUDIO APP 백업";

    /** 물어보지 않고 Download/DIV AUDIO APP 백업 폴더에 저장하고, 이 앱이 만든 오래된 자동 백업은 keep개만 남기고 지운다. */
    @PluginMethod
    public void autoBackup(PluginCall call) {
        if (askWrite(call, "autoBackupCallback")) {
            return;
        }
        String name = safeName(call.getString("name", "backup.json"));
        String prefix = safeName(call.getString("prefix", ""));
        byte[] data = call.getString("text", "").getBytes(StandardCharsets.UTF_8);
        int keep = Math.max(1, call.getInt("keep", 5));
        new Thread(() -> {
            try {
                if (prefix.isEmpty() || !name.startsWith(prefix)) {
                    throw new IOException("이름");
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    backupToDownloads(name, prefix, data, keep);
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), BACKUP_DIR);
                    dir.mkdirs();
                    Files.write(new File(dir, name).toPath(), data);
                    File[] old = dir.listFiles((d, n) -> n.startsWith(prefix) && n.endsWith(".json"));
                    if (old != null) {
                        java.util.Arrays.sort(old, (a, b) -> b.getName().compareTo(a.getName()));
                        for (int i = keep; i < old.length; i++) {
                            old[i].delete();
                        }
                    }
                }
                call.resolve(new JSObject().put("path", "Download/" + BACKUP_DIR + "/" + name));
            } catch (Exception e) {
                call.reject("백업하지 못했습니다.");
            }
        }).start();
    }

    @PermissionCallback
    private void autoBackupCallback(PluginCall call) {
        if (getPermissionState("write") == PermissionState.GRANTED) autoBackup(call);
        else call.reject("저장소 권한이 없어 백업하지 못했습니다.");
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.Q)
    private void backupToDownloads(String name, String prefix, byte[] data, int keep) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, name);
        values.put(MediaStore.Downloads.MIME_TYPE, "application/json");
        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + BACKUP_DIR);
        values.put(MediaStore.Downloads.IS_PENDING, 1); // 쓰다가 끊긴 파일이 백업처럼 보이지 않게
        Uri target = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (target == null) {
            throw new IOException("저장 위치를 만들 수 없습니다.");
        }
        try {
            try (OutputStream out = resolver.openOutputStream(target)) {
                out.write(data);
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.Downloads.IS_PENDING, 0);
            resolver.update(target, done, null, null);
        } catch (Exception e) {
            resolver.delete(target, null, null);
            throw e;
        }
        String where = MediaStore.Downloads.OWNER_PACKAGE_NAME + "=? AND " + MediaStore.Downloads.DISPLAY_NAME + " LIKE ? AND "
            + MediaStore.Downloads.RELATIVE_PATH + " LIKE ?";
        String[] args = { getContext().getPackageName(), prefix + "%", Environment.DIRECTORY_DOWNLOADS + "/" + BACKUP_DIR + "%" };
        try (Cursor c = resolver.query(MediaStore.Downloads.EXTERNAL_CONTENT_URI, new String[] { MediaStore.Downloads._ID },
            where, args, MediaStore.Downloads.DISPLAY_NAME + " DESC")) {
            for (int i = 0; c != null && c.moveToNext(); i++) {
                if (i >= keep) {
                    resolver.delete(android.content.ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, c.getLong(0)), null, null);
                }
            }
        } catch (Exception e) {
            // 오래된 백업을 못 지워도 새 백업은 저장됐다.
        }
    }

    /** 저장소 권한 없이 Download 폴더에 쓴다. */
    @androidx.annotation.RequiresApi(Build.VERSION_CODES.Q)
    private void saveToDownloads(String name, String text) throws IOException {
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, name);
        values.put(MediaStore.Downloads.MIME_TYPE, name.endsWith(".json") ? "application/json" : "text/plain");
        Uri target = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (target == null) {
            throw new IOException("저장 위치를 만들 수 없습니다.");
        }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(target)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    /** 백업 파일이나 발췌 이미지를 다른 앱으로 보낸다. */
    @PluginMethod
    public void shareFile(PluginCall call) {
        String name = safeName(call.getString("name", "share"));
        String mime = call.getString("mime", "application/octet-stream");
        String base64 = call.getString("data");
        String text = call.getString("text", "");
        new Thread(() -> {
            try {
                File dir = new File(getContext().getCacheDir(), "shared");
                ZipLibrary.deleteRecursively(dir);
                dir.mkdirs();
                File file = new File(dir, name);
                Files.write(file.toPath(), base64 != null ? Base64.decode(base64, Base64.DEFAULT) : text.getBytes(StandardCharsets.UTF_8));
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
                Intent send = new Intent(Intent.ACTION_SEND)
                    .setType(mime)
                    .putExtra(Intent.EXTRA_STREAM, uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().startActivity(Intent.createChooser(send, name));
                call.resolve();
            } catch (Exception e) {
                call.reject("공유하지 못했습니다.");
            }
        }).start();
    }

    private static String safeName(String name) {
        return name.replaceAll("[\\\\/:*?\"<>|]", "_");
    }

    /** 발췌 이미지를 갤러리에 저장한다. 안드로이드 10부터는 저장소 권한이 필요 없다. */
    @PluginMethod
    public void saveImage(PluginCall call) {
        if (askWrite(call, "saveImageCallback")) {
            return;
        }
        String name = safeName(call.getString("name", "image.jpg"));
        String base64 = call.getString("data", "");
        new Thread(() -> {
            try {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "DAA");
                    dir.mkdirs();
                    int dot = name.lastIndexOf('.');
                    File file = new File(dir, name);
                    for (int n = 1; file.exists(); n++) { // 같은 이름이 있으면 덮어쓰지 않는다.
                        file = new File(dir, dot < 0 ? name + " (" + n + ")" : name.substring(0, dot) + " (" + n + ")" + name.substring(dot));
                    }
                    Files.write(file.toPath(), Base64.decode(base64, Base64.DEFAULT));
                    MediaScannerConnection.scanFile(getContext(), new String[] { file.getPath() }, null, null);
                    call.resolve();
                    return;
                }
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, name);
                values.put(MediaStore.Images.Media.MIME_TYPE, name.toLowerCase(java.util.Locale.ROOT).endsWith(".gif") ? "image/gif" : "image/jpeg");
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/DAA");
                Uri target = getContext().getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (target == null) {
                    throw new IOException("저장 위치를 만들 수 없습니다.");
                }
                try (OutputStream out = getContext().getContentResolver().openOutputStream(target)) {
                    out.write(Base64.decode(base64, Base64.DEFAULT));
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("이미지를 저장하지 못했습니다.");
            }
        }).start();
    }

    /** 백업 파일을 사용자가 골라서 읽는다. */
    @PluginMethod
    public void pickText(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*")
            .putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "text/plain", "application/json", "application/octet-stream" });
        openScreen(call, intent, "textPicked");
    }

    @ActivityCallback
    private void textPicked(PluginCall call, ActivityResult result) {
        Intent data = result.getData();
        if (data == null || data.getData() == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        Uri uri = data.getData();
        new Thread(() -> {
            try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                if (in == null) {
                    throw new IOException();
                }
                byte[] buffer = new byte[MAX_IMPORT_BYTES + 1];
                int size = AudioProbe.readFully(in, buffer, 0, buffer.length);
                if (size > MAX_IMPORT_BYTES) {
                    call.reject("파일이 너무 큽니다.");
                    return;
                }
                call.resolve(new JSObject().put("text", new String(buffer, 0, size, StandardCharsets.UTF_8)));
            } catch (Exception e) {
                call.reject("파일을 읽지 못했습니다.");
            }
        }).start();
    }

    /** 트랙들의 소리 지문. 읽지 못한 트랙은 빠진다. */
    @PluginMethod
    public void audioIds(PluginCall call) {
        JSArray uris = call.getArray("uris", new JSArray());
        ids.execute(() -> {
            JSObject out = new JSObject();
            for (int i = 0; i < uris.length(); i++) {
                String uri = uris.optString(i);
                try {
                    String id = AudioId.of(getContext(), Uri.parse(uri));
                    if (id != null) {
                        out.put(uri, id);
                    }
                } catch (Exception ignored) {
                    // 지워졌거나 권한이 없는 파일이다.
                }
            }
            call.resolve(new JSObject().put("ids", out));
        });
    }

    // ---- 북마크 연동: 구글 로그인 ----
    // 로그인 화면과 계정은 구글 플레이 서비스가 맡고, 앱은 드라이브의 앱 전용 칸만 쓰는 짧은 허가(토큰)를 받는다.
    // 허가를 쓰려면 Google Cloud에 이 패키지와 서명이 등록되어 있어야 한다(store/google-login.md).

    @PluginMethod
    public void cloudReady(PluginCall call) {
        call.resolve(new JSObject().put("ready", BuildConfig.CLOUD));
    }

    /** interactive가 아니면 창을 띄우지 않고, 허가가 필요하면 login 오류로 답한다. choose면 계정을 다시 고른다. */
    @PluginMethod
    public void cloudToken(PluginCall call) {
        boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", false));
        AuthorizationRequest.Builder request = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope(DRIVE_SCOPE)));
        if (Boolean.TRUE.equals(call.getBoolean("choose", false))) {
            request.setPrompt(AuthorizationRequest.Prompt.SELECT_ACCOUNT);
        }
        Identity.getAuthorizationClient(getActivity()).authorize(request.build())
            .addOnSuccessListener(result -> {
                if (!result.hasResolution()) {
                    sendToken(call, result);
                } else if (!interactive || result.getPendingIntent() == null) {
                    call.reject("login");
                } else {
                    cloudCall = call;
                    cloudLogin.launch(new IntentSenderRequest.Builder(result.getPendingIntent().getIntentSender()).build());
                }
            })
            .addOnFailureListener(e -> call.reject(cloudError(e), e instanceof ApiException ? String.valueOf(((ApiException) e).getStatusCode()) : null));
    }

    private void cloudPicked(ActivityResult result) {
        PluginCall call = cloudCall;
        cloudCall = null;
        if (call == null) {
            return;
        }
        if (result.getData() == null) {
            call.reject("cancelled");
            return;
        }
        try {
            sendToken(call, Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(result.getData()));
        } catch (ApiException e) {
            call.reject(cloudError(e), String.valueOf(e.getStatusCode()));
        }
    }

    private static void sendToken(PluginCall call, AuthorizationResult result) {
        if (result.getAccessToken() == null || !result.getGrantedScopes().contains(DRIVE_SCOPE)) {
            call.reject("scope"); // 동의 화면에서 드라이브 칸을 체크하지 않았다.
            return;
        }
        call.resolve(new JSObject().put("token", result.getAccessToken()));
    }

    private static String cloudError(Exception e) {
        int code = e instanceof ApiException ? ((ApiException) e).getStatusCode() : 0;
        switch (code) {
            case CommonStatusCodes.CANCELED:
            case 12501: // 로그인 창을 닫음
                return "cancelled";
            case CommonStatusCodes.NETWORK_ERROR:
                return "offline";
            case CommonStatusCodes.DEVELOPER_ERROR:
                return "unregistered";
            default:
                return "google";
        }
    }

    /** 기한이 지난 토큰을 버려 다음에 새로 받게 한다. */
    @PluginMethod
    public void cloudClear(PluginCall call) {
        Identity.getAuthorizationClient(getActivity())
            .clearToken(ClearTokenRequest.builder().setToken(call.getString("token", "")).build())
            .addOnCompleteListener(t -> call.resolve());
    }

    @PluginMethod
    public void shareText(PluginCall call) {
        Intent send = new Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_SUBJECT, call.getString("title", ""))
            .putExtra(Intent.EXTRA_TEXT, call.getString("text", ""));
        getActivity().startActivity(Intent.createChooser(send, call.getString("title", "")));
        call.resolve();
    }

    /** ZIP에서 읽은 곡 앞부분을 앨범아트 분석기에 넘긴다. */
    private static final class BytesSource extends MediaDataSource {
        private final byte[] bytes;

        BytesSource(byte[] bytes) {
            this.bytes = bytes;
        }

        @Override
        public int readAt(long position, byte[] buffer, int offset, int size) {
            if (position >= bytes.length) {
                return -1;
            }
            int count = (int) Math.min(size, bytes.length - position);
            System.arraycopy(bytes, (int) position, buffer, offset, count);
            return count;
        }

        @Override
        public long getSize() {
            return bytes.length;
        }

        @Override
        public void close() {}
    }

    static String toDataUrl(byte[] art, int maxSize) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(art, 0, art.length, bounds);
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = 1;
        while (Math.max(bounds.outWidth, bounds.outHeight) / (options.inSampleSize * 2) >= maxSize) {
            options.inSampleSize *= 2;
        }
        Bitmap bitmap = BitmapFactory.decodeByteArray(art, 0, art.length, options);
        int longest = Math.max(bitmap.getWidth(), bitmap.getHeight());
        if (longest > maxSize * 3 / 2) {
            Bitmap scaled = Bitmap.createScaledBitmap(
                bitmap, bitmap.getWidth() * maxSize / longest, bitmap.getHeight() * maxSize / longest, true
            );
            bitmap.recycle();
            bitmap = scaled;
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out);
        bitmap.recycle();
        return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    // ---- 재생 ----

    @PluginMethod
    public void setQueue(PluginCall call) {
        JSONArray tracks = call.getArray("tracks");
        int index = call.getInt("index", 0);
        long position = call.getDouble("position", 0.0).longValue();
        boolean play = call.getBoolean("play", false);
        String folder = call.getString("folder");
        String name = call.getString("name");
        long[] durations = new long[tracks.length()];
        for (int i = 0; i < durations.length; i++) {
            JSONObject t = tracks.optJSONObject(i);
            durations[i] = t == null ? 0 : Math.max(0, t.optLong("duration", 0));
        }
        PlaybackService.queueName = name;
        PlaybackService.queueDurations = durations;
        QueueStore.save(getContext(), folder, name, tracks);
        withController(call, c -> {
            try {
                PlaybackService service = PlaybackService.instance;
                if (service != null) {
                    service.saveNow(); // 목록을 바꾸기 전에 지금 곡의 위치를 남긴다.
                }
                boolean reopened = !play && folder != null && folder.equals(PlaybackService.queueFolder);
                PlaybackService.queueFolder = folder;
                if (folder != null) {
                    new ResumeStore(getContext()).rememberFolder(folder);
                }
                if (sameQueue(c, tracks)) {
                    if (play) {
                        c.seekTo(index, position);
                        recover(c);
                        c.play();
                    }
                    emitState(); // 앱을 다시 열어도 재생 중인 곡을 끊지 않는다.
                    MusicWidget.update(getContext());
                    return;
                }
                List<MediaItem> items = new ArrayList<>(tracks.length());
                for (int i = 0; i < tracks.length(); i++) {
                    JSONObject t = tracks.getJSONObject(i);
                    String uri = t.getString("uri");
                    items.add(new MediaItem.Builder()
                        .setMediaId(uri)
                        .setUri(uri)
                        .setMediaMetadata(new MediaMetadata.Builder().setTitle(t.getString("title")).build())
                        .build());
                }
                if (reopened && c.getPlayWhenReady() && swapAround(c, items)) {
                    emitState();
                    return;
                }
                c.setMediaItems(items, index, position);
                c.prepare();
                c.setPlayWhenReady(play);
            } catch (JSONException e) {
                throw new IllegalArgumentException(e);
            }
        });
    }

    /** 차에서 틀어 둔 폴더를 앱에서 다시 열었는데 순서나 개수가 다르면, 재생 중인 트랙은 그대로 두고 앞뒤만 바꾼다. */
    private static boolean swapAround(MediaController c, List<MediaItem> items) {
        MediaItem now = c.getCurrentMediaItem();
        for (int i = 0; now != null && i < items.size(); i++) {
            if (items.get(i).mediaId.equals(now.mediaId)) {
                int at = c.getCurrentMediaItemIndex();
                c.removeMediaItems(at + 1, c.getMediaItemCount());
                c.removeMediaItems(0, at);
                c.addMediaItems(items.subList(i + 1, items.size()));
                c.addMediaItems(0, items.subList(0, i));
                return true;
            }
        }
        return false;
    }

    private static boolean sameQueue(MediaController c, JSONArray tracks) throws JSONException {
        if (c.getMediaItemCount() != tracks.length() || tracks.length() == 0) {
            return false;
        }
        for (int i = 0; i < tracks.length(); i++) {
            if (!c.getMediaItemAt(i).mediaId.equals(tracks.getJSONObject(i).getString("uri"))) {
                return false;
            }
        }
        return true;
    }

    /** 재생 오류가 나면 플레이어가 멈춘 상태로 남으므로, 다음 조작 때 다시 준비시킨다. */
    private static void recover(MediaController c) {
        if (c.getPlaybackState() == Player.STATE_IDLE) {
            c.prepare();
        }
    }

    @PluginMethod
    public void play(PluginCall call) {
        withController(call, c -> {
            if (c.getPlaybackState() == Player.STATE_ENDED) {
                c.seekTo(c.getCurrentMediaItemIndex(), 0);
            }
            recover(c);
            c.play();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        withController(call, Player::pause);
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        long position = call.getDouble("position", 0.0).longValue();
        withController(call, c -> {
            c.seekTo(position);
            recover(c);
        });
    }

    @PluginMethod
    public void setSpeed(PluginCall call) {
        float speed = call.getFloat("speed", 1f);
        withController(call, c -> {
            PlaybackService.requestedSpeed = speed;
            c.setPlaybackSpeed(speed);
            emitState();
        });
    }

    /** 폴더의 마지막 곡과 곡별 들은 위치를 돌려준다. */
    @PluginMethod
    public void getResume(PluginCall call) {
        ResumeStore store = new ResumeStore(getContext());
        String folder = call.getString("folder", "");
        JSONArray uris = call.getArray("uris");
        JSObject positions = new JSObject();
        JSONArray done = new JSONArray();
        JSObject keys = new JSObject(); // 폴더와 앨범에서 주소가 다른 같은 파일을 화면이 알아보게 한다.
        for (int i = 0; uris != null && i < uris.length(); i++) {
            String uri = uris.optString(i);
            keys.put(uri, store.key(uri));
            long position = store.position(uri);
            if (position > 0) {
                positions.put(uri, position);
            }
            if (store.done(uri)) {
                done.put(uri);
            }
        }
        JSObject result = new JSObject();
        result.put("positions", positions);
        result.put("done", done);
        result.put("keys", keys);
        String last = store.lastUri(folder);
        if (last != null) {
            result.put("uri", last);
        }
        String lastFolder = store.lastFolder();
        if (lastFolder != null) {
            result.put("lastFolder", lastFolder);
        }
        call.resolve(result);
    }

    /** 폴더의 청취 기록을 지운다. 북마크와 재생 기록(달력)은 그대로 둔다. */
    @PluginMethod
    public void resetResume(PluginCall call) {
        String folder = call.getString("folder", "");
        JSONArray uris = call.getArray("uris");
        java.util.List<String> list = new java.util.ArrayList<>();
        for (int i = 0; uris != null && i < uris.length(); i++) {
            list.add(uris.optString(i));
        }
        new ResumeStore(getContext()).reset(folder, list);
        call.resolve();
    }

    /** 전체 내보내기: 트랙별 들은 위치, 다 들음, 폴더별 마지막 트랙 */
    @PluginMethod
    public void exportResume(PluginCall call) {
        try {
            call.resolve(JSObject.fromJSONObject(new ResumeStore(getContext()).dump()));
        } catch (JSONException e) {
            call.reject("이어 듣기 기록을 읽지 못했습니다.");
        }
    }

    /** 전체 들여오기. 이 기기에 없는 위치만 채운다. */
    @PluginMethod
    public void importResume(PluginCall call) {
        JSObject data = call.getObject("data", new JSObject());
        JSObject result = new JSObject();
        result.put("added", new ResumeStore(getContext()).restore(data));
        call.resolve(result);
    }

    @PluginMethod
    public void setSleep(PluginCall call) {
        long delay = call.getDouble("delay", 0.0).longValue();
        boolean endOfTrack = call.getBoolean("endOfTrack", false);
        withController(call, c -> {
            PlaybackService service = PlaybackService.instance;
            if (service != null) {
                service.setSleep(delay, endOfTrack);
            }
            emitState();
        });
    }

    /** 반복 모드: off(순서대로), all(전체 반복), one(한 곡 반복), single(한 곡만 재생) */
    @PluginMethod
    public void setRepeat(PluginCall call) {
        String mode = call.getString("mode", "off");
        withController(call, c -> {
            PlaybackService.playOnce = "single".equals(mode);
            c.setRepeatMode(PlaybackService.repeatMode(mode));
            QueueStore.settings(getContext()).edit().putString("repeat", mode).apply();
            PlaybackService service = PlaybackService.instance;
            if (service != null) {
                service.applyPlayOnce();
            }
        });
    }

    @PluginMethod
    public void setEq(PluginCall call) {
        JSONArray values = call.getArray("gains");
        float[] gains = new float[values == null ? 0 : values.length()];
        for (int i = 0; i < gains.length; i++) {
            gains[i] = (float) values.optDouble(i, 0);
        }
        EqProcessor.configure(call.getBoolean("enabled", false), gains);
        QueueStore.saveEq(getContext(), call.getBoolean("enabled", false), gains);
        call.resolve();
    }

    /** 차 화면용: 앱 화면에만 저장된 재생목록, 즐겨찾기, 고른 앨범 표지를 넘겨받는다. */
    @PluginMethod
    public void syncCar(PluginCall call) {
        QueueStore.saveMirror(getContext(), call.getData());
        call.resolve();
    }

    /** 앨범아트 숨기기: 알림·잠금화면의 앨범아트도 흐리게 한다. */
    @PluginMethod
    public void setHideArt(PluginCall call) {
        boolean hide = call.getBoolean("hide", false);
        getActivity().runOnUiThread(() -> {
            PlaybackService.setHideArt(getContext(), hide);
            call.resolve();
        });
    }

    // ---- 홈 화면 위젯 ----

    @PluginMethod
    public void widgetPrefs(PluginCall call) {
        MusicWidget.setPrefs(getContext(), call.getString("theme", "black"), call.getInt("back", 10), call.getInt("fwd", 10));
        call.resolve();
    }

    @PluginMethod
    public void pinWidget(PluginCall call) {
        JSObject result = new JSObject();
        result.put("ok", MusicWidget.pin(getContext(), call.getString("kind", "")));
        call.resolve(result);
    }

    /** 차에서 말로 찾을 때와 같은 길(PlaybackService의 onSetMediaItems)로 찾아서 튼다. */
    private void playSearch(String query) {
        controllerFuture.addListener(
            () -> {
                if (controller == null) {
                    return;
                }
                controller.setMediaItem(new MediaItem.Builder()
                    .setRequestMetadata(new MediaItem.RequestMetadata.Builder().setSearchQuery(query).build())
                    .build());
                controller.prepare();
                controller.play();
            },
            ContextCompat.getMainExecutor(getContext())
        );
    }

    /** 위젯에서 누른 북마크와 '재생' 요청, 찾아서 틀라는 부탁을 가져간다. */
    @PluginMethod
    public void takeWidget(PluginCall call) {
        try {
            JSObject out = JSObject.fromJSONObject(MusicWidget.take(getContext()));
            // 화면이 마지막 목록을 되살린 뒤에 찾아야 찾은 목록이 덮이지 않는다. 그래서 여기서 튼다.
            String search = MusicWidget.pendingSearch;
            MusicWidget.pendingSearch = null;
            out.put("search", search != null);
            call.resolve(out);
            if (search != null) {
                playSearch(search);
            }
        } catch (JSONException e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void skipTo(PluginCall call) {
        int index = call.getInt("index", 0);
        long position = call.getDouble("position", 0.0).longValue();
        withController(call, c -> {
            c.seekTo(index, position);
            recover(c);
        });
    }
}
