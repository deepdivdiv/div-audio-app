package com.snet.musicapk;

import android.content.Context;
import android.content.Intent;
import androidx.annotation.NonNull;
import androidx.media3.session.MediaButtonReceiver;

/**
 * 앱이 꺼져 있을 때 차·블루투스 이어폰이 보낸 '재생'을 받아 재생 서비스를 켠다.
 * 이어 들을 목록이 없으면 켜지 않는다. 켜 놓고 재생하지 않으면 안드로이드가 앱을 오류로 끝낸다.
 */
public class ResumeReceiver extends MediaButtonReceiver {
    @Override
    protected boolean shouldStartForegroundService(@NonNull Context context, @NonNull Intent intent) {
        PlaybackService service = PlaybackService.instance;
        boolean loaded = service != null && service.player() != null && service.player().getMediaItemCount() > 0;
        return loaded || QueueStore.exists(context);
    }
}
