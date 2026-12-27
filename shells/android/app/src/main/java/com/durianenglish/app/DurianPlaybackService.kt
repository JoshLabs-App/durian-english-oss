// 通知栏 / 锁屏 / 蓝牙按键：Media3 MediaSessionService 挂着 DurianPlayer 的 ExoPlayer。
// 播放时 Media3 自动把服务转成前台（安卓后台长播必须），通知栏的上一首 / 下一首直接走 ExoPlayer 的播放列表。
package com.durianenglish.app

import android.app.PendingIntent
import android.content.Intent
import androidx.media3.common.ForwardingPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

class DurianPlaybackService : MediaSessionService() {
  private var session: MediaSession? = null

  override fun onCreate() {
    super.onCreate()
    val dp = DurianPlayer.get(this)
    // 锁屏 / 通知栏 / 蓝牙的上一首、下一首交给 DurianPlayer 按「组」跳（随身听「三遍」一组三项 = 一课），
    // 不让 ExoPlayer 按单项走
    val player = object : ForwardingPlayer(dp.exo) {
      override fun seekToNext() = dp.next()
      override fun seekToNextMediaItem() = dp.next()
      override fun seekToPrevious() = dp.prev()
      override fun seekToPreviousMediaItem() = dp.prev()
    }
    val b = MediaSession.Builder(this, player).setId("durian-audio")
    packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
      launch.flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
      b.setSessionActivity(PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
    }
    session = b.build()
  }

  override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

  /** 用户从最近任务里划掉 App：没在放就把服务也关了，在放就继续（和系统音乐一样） */
  override fun onTaskRemoved(rootIntent: Intent?) {
    val p = session?.player
    if (p == null || !p.playWhenReady || p.mediaItemCount == 0) stopSelf()
  }

  override fun onDestroy() {
    // 播放器是全 App 共用的单例，这里只放掉 session，不 release 播放器
    session?.release()
    session = null
    super.onDestroy()
  }
}
