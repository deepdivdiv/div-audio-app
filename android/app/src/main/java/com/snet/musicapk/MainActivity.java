package com.snet.musicapk;

import android.content.Intent;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.ViewGroup;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    /**
     * 시스템이 화면을 다시 만든 경우(true)인지, 사용자가 앱을 새로 연 경우(false)인지.
     * 플립을 접거나 펴면 삼성이 configChanges와 상관없이 화면을 다시 만든다. 이때 웹 화면은 보던 곳을 복원한다.
     */
    static volatile boolean restored = false;
    private int displayId = -1;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        restored = savedInstanceState != null;
        if (!restored) {
            MusicWidget.checkLaunch(getIntent());
        }
        registerPlugin(MusicPlayerPlugin.class);
        super.onCreate(savedInstanceState);
        if (BuildConfig.WEB_DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        displayId = currentDisplayId();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        MusicWidget.checkLaunch(intent);
        // 앱이 이미 떠 있을 때(퀵패널을 내렸다 올린 경우 등)는 화면이 다시 보이는 이벤트가 없어서 직접 알린다.
        if (getBridge() != null) getBridge().triggerWindowJSEvent("daaLaunch");
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        int id = currentDisplayId();
        if (id != displayId) {
            displayId = id;
            // 갤럭시 플립: 커버화면(디스플레이 1)에서 켜고 펼치면 앱이 메인 디스플레이(0)로 옮겨 가는데,
            // 웹뷰는 처음 붙은 디스플레이의 배율로 계속 그려서 화면이 90%로 줄어든다.
            // 웹뷰를 뗐다 다시 붙이면 지금 디스플레이를 다시 읽는다. 페이지는 그대로 유지된다.
            bridge.getWebView().post(this::reattachWebView);
        }
    }

    private void reattachWebView() {
        WebView wv = bridge.getWebView();
        if (!(wv.getParent() instanceof ViewGroup)) {
            return;
        }
        ViewGroup parent = (ViewGroup) wv.getParent();
        int index = parent.indexOfChild(wv);
        ViewGroup.LayoutParams lp = wv.getLayoutParams();
        boolean focused = wv.hasFocus();
        parent.removeView(wv);
        parent.addView(wv, index, lp);
        if (focused) {
            wv.requestFocus();
        }
    }

    private int currentDisplayId() {
        if (Build.VERSION.SDK_INT < 30) {
            return -1;
        }
        Display d = getDisplay();
        return d != null ? d.getDisplayId() : -1;
    }
}
