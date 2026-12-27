// 全 App 唯一的播放器，安卓版（docs/DECISIONS.md「原生音频模块方案」）。和 iOS 的 DurianPlayer.swift 一一对应。
//
// - ExoPlayer 整张播放列表，一项接一项在原生里走；通知栏 / 锁屏由 DurianPlaybackService 的 MediaSession 挂出来。
// - 每一项打开数据源时才决定放本地还是远程（ResolvingDataSource）：中途预下载好的文件也能直接用上。
// - 音频焦点、拔耳机暂停交给 ExoPlayer 自己（handleAudioFocus / handleAudioBecomingNoisy）。
// - 所有方法都在主线程调（模块里 runOnQueue(MAIN)）。
package com.durianenglish.app

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.PlayerMessage
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import java.io.File

data class QItem(val id: String, val uri: String, val localPath: String?, val title: String?, val artist: String?)
data class NowMeta(val title: String?, val artist: String?, val album: String?, val artwork: String?, val skip: Boolean, val seek: Boolean)

class DurianPlayer private constructor(private val ctx: Context) {
  companion object {
    @Volatile private var inst: DurianPlayer? = null
    fun get(ctx: Context): DurianPlayer = inst ?: synchronized(this) {
      inst ?: DurianPlayer(ctx.applicationContext).also { inst = it }
    }
  }

  var emit: (String, Bundle) -> Unit = { _, _ -> }
  var owner: String? = null
    private set
  private var items: List<QItem> = emptyList()
  private val localOf = java.util.concurrent.ConcurrentHashMap<String, String>()
  private var stopAfter: Int? = null
  private var group = 1
  private var rate = 1f
  private var meta: NowMeta? = null
  private var stopAtMsg: PlayerMessage? = null
  private val main = Handler(Looper.getMainLooper())
  private var sleepTask: Runnable? = null
  private var controller: MediaController? = null

  val exo: ExoPlayer

  init {
    // 打开数据源时才看本地有没有：localPath 有文件（大小 > 0）就换成本地
    val upstream = DefaultDataSource.Factory(ctx, DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true))
    val resolving = ResolvingDataSource.Factory(upstream) { spec ->
      val lp = localOf[spec.uri.toString()]
      val f = lp?.let { File(filePath(it)) }
      if (f != null && f.length() > 0) spec.withUri(Uri.fromFile(f)) else spec
    }
    exo = ExoPlayer.Builder(ctx)
      .setMediaSourceFactory(DefaultMediaSourceFactory(resolving))
      .setAudioAttributes(
        AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(),
        true,
      )
      .setHandleAudioBecomingNoisy(true)
      .setWakeMode(C.WAKE_MODE_NETWORK)
      .setMaxSeekToPreviousPositionMs(5000)
      .build()
    exo.addListener(object : Player.Listener {
      override fun onIsPlayingChanged(isPlaying: Boolean) {
        sendStatus()
        if (isPlaying) scheduleTick()
      }

      override fun onPlaybackStateChanged(state: Int) {
        if (state == Player.STATE_ENDED && owner != null) {
          val i = exo.currentMediaItemIndex
          emit("itemEnd", bundle("index" to i))
          exo.playWhenReady = false
          exo.seekTo(i, 0)
          emit("queueEnd", bundle("index" to i, "reason" to "end"))
        }
        sendStatus()
      }

      override fun onMediaItemTransition(item: MediaItem?, reason: Int) {
        if (owner == null) return
        val i = exo.currentMediaItemIndex
        when (reason) {
          Player.MEDIA_ITEM_TRANSITION_REASON_AUTO -> emit("itemEnd", bundle("index" to i - 1))
          Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT -> emit("itemEnd", bundle("index" to i))
        }
        syncPauseAtEnd()
        sendStatus()
      }

      override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
        if (owner == null) return
        when (reason) {
          // 「本课播完就停」：pauseAtEndOfMediaItems 让它停在这一项末尾，这里把位置挪到下一项开头
          Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM -> {
            val i = exo.currentMediaItemIndex
            if (stopAfter == i) {
              stopAfter = null
              syncPauseAtEnd()
              emit("itemEnd", bundle("index" to i))
              if (i + 1 < exo.mediaItemCount) exo.seekTo(i + 1, 0)
              emit("queueEnd", bundle("index" to i, "reason" to "stopAfter"))
            }
          }
          Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY ->
            emit("interrupted", bundle("kind" to "route"))
          Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS ->
            emit("interrupted", bundle("kind" to "began"))
          Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE ->
            emit("remote", bundle("command" to if (playWhenReady) "play" else "pause"))
        }
        sendStatus()
      }

      override fun onPlayerError(error: PlaybackException) {
        if (owner == null) return
        val i = exo.currentMediaItemIndex
        val q = items.getOrNull(i)
        val lp = q?.localPath?.let { File(filePath(it)) }
        val local = lp != null && lp.length() > 0
        // 本地文件坏了：删掉，下次走远程
        if (local && error.errorCode in listOf(
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED,
            PlaybackException.ERROR_CODE_DECODING_FAILED,
          )) lp?.delete()
        emit("error", bundle("index" to i, "remote" to !local, "message" to (error.message ?: error.errorCodeName), "code" to error.errorCode))
        exo.playWhenReady = false
        exo.prepare()
        sendStatus()
      }
    })
  }

  /** 连上自己的 MediaSessionService：连着的时候服务在，播放时自动转前台、挂通知栏控件 */
  private fun ensureService() {
    if (controller != null) return
    val token = SessionToken(ctx, ComponentName(ctx, DurianPlaybackService::class.java))
    val f = MediaController.Builder(ctx, token).buildAsync()
    f.addListener({ controller = runCatching { f.get() }.getOrNull() }, { main.post(it) })
  }

  // ───────────── 指令 ─────────────

  fun load(owner: String, items: List<QItem>, index: Int, position: Double, rate: Double,
           repeatOne: Boolean, stopAfter: Int?, autoplay: Boolean, group: Int = 1) {
    val prev = this.owner
    if (prev != null && prev != owner) emit("ownerChanged", Bundle().apply { putString("previous", prev); putString("owner", owner) })
    this.owner = owner
    this.items = items
    this.stopAfter = stopAfter
    this.group = maxOf(1, group)
    this.rate = rate.toFloat()
    clearStopAt()
    localOf.clear()
    items.forEach { q -> q.localPath?.let { localOf[q.uri] = it } }
    ensureService()
    exo.setMediaItems(items.map { toMediaItem(it) }, index.coerceIn(0, maxOf(0, items.size - 1)), (position * 1000).toLong())
    exo.repeatMode = if (repeatOne) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
    exo.playbackParameters = PlaybackParameters(this.rate)
    syncPauseAtEnd()
    exo.prepare()
    exo.playWhenReady = autoplay
    sendStatus()
  }

  private fun toMediaItem(q: QItem): MediaItem {
    val m = meta
    val md = MediaMetadata.Builder()
      .setTitle(q.title ?: m?.title)
      .setArtist(q.artist ?: m?.artist)
      .setAlbumTitle(m?.album)
    m?.artwork?.let { md.setArtworkUri(Uri.parse(it)) }
    val uri = if (q.uri.startsWith("/")) Uri.fromFile(File(q.uri)) else Uri.parse(q.uri)
    return MediaItem.Builder().setMediaId(q.id).setUri(uri).setMediaMetadata(md.build()).build()
  }

  fun play() {
    if (owner == null || exo.mediaItemCount == 0) return
    ensureService()
    if (exo.playbackState == Player.STATE_IDLE) exo.prepare()
    exo.playWhenReady = true
  }

  fun pause() {
    exo.playWhenReady = false
    sendStatus()
  }

  fun stop() {
    exo.playWhenReady = false
    clearStopAt()
    sendStatus()
    exo.stop()
    exo.clearMediaItems()
    owner = null
    items = emptyList()
    meta = null
  }

  fun seek(sec: Double) {
    exo.seekTo((sec.coerceAtLeast(0.0) * 1000).toLong())
    sendStatus()
  }

  fun skipTo(i: Int) {
    if (i < 0 || i >= exo.mediaItemCount) return
    exo.seekTo(i, 0)
  }

  /** 下一首：跳到下一组的第一项（group = 1 时就是下一项） */
  fun next() {
    val i = exo.currentMediaItemIndex
    skipTo(i - i % group + group)
  }

  /** 上一首：组里不在第一项 → 回本组第一项；已在第一项且放了 5 秒以上 → 回开头；否则 → 上一组第一项 */
  fun prev() {
    val i = exo.currentMediaItemIndex
    val start = i - i % group
    when {
      i > start -> skipTo(start)
      exo.currentPosition > 5000 || start == 0 -> exo.seekTo(0)
      else -> skipTo(start - group)
    }
  }

  fun setRate(r: Double) {
    rate = r.toFloat()
    exo.playbackParameters = PlaybackParameters(rate)
  }

  fun setRepeat(one: Boolean) {
    exo.repeatMode = if (one) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
  }

  fun setStopAfter(i: Int?) {
    stopAfter = i
    syncPauseAtEnd()
  }

  private fun syncPauseAtEnd() {
    exo.pauseAtEndOfMediaItems = stopAfter != null && stopAfter == exo.currentMediaItemIndex
  }

  fun setStopAt(sec: Double?) {
    clearStopAt()
    if (sec == null) return
    stopAtMsg = exo.createMessage { _, _ ->
      stopAtMsg = null
      exo.playWhenReady = false
      emit("stopAt", bundle("index" to exo.currentMediaItemIndex, "position" to exo.currentPosition / 1000.0))
      sendStatus()
    }
      .setLooper(Looper.getMainLooper())
      .setPosition(exo.currentMediaItemIndex, (sec * 1000).toLong())
      .setDeleteAfterDelivery(true)
      .send()
  }

  private fun clearStopAt() {
    stopAtMsg?.cancel()
    stopAtMsg = null
  }

  fun setSleepTimer(sec: Double?) {
    sleepTask?.let { main.removeCallbacks(it) }
    sleepTask = null
    if (sec == null || sec <= 0) return
    val r = Runnable {
      sleepTask = null
      pause()
      emit("sleep", bundle())
    }
    sleepTask = r
    main.postDelayed(r, (sec * 1000).toLong())
  }

  fun setNowPlaying(m: NowMeta?) {
    meta = m
    if (m == null || exo.mediaItemCount == 0) return
    // 通知栏读的是每一项的 MediaMetadata：把专辑名、封面补到队列里每一项上（不打断播放）
    for (i in 0 until exo.mediaItemCount) {
      val q = items.getOrNull(i) ?: continue
      exo.replaceMediaItem(i, toMediaItem(q))
    }
  }

  fun status(): Bundle {
    val i = exo.currentMediaItemIndex
    val dur = exo.duration
    return Bundle().apply {
      putString("owner", owner ?: "")
      putInt("index", i)
      putString("id", items.getOrNull(i)?.id ?: "")
      putDouble("position", exo.currentPosition / 1000.0)
      putDouble("duration", if (dur == C.TIME_UNSET) 0.0 else dur / 1000.0)
      putBoolean("playing", exo.isPlaying)
      putBoolean("buffering", exo.playWhenReady && exo.playbackState == Player.STATE_BUFFERING)
      putBoolean("wantPlaying", exo.playWhenReady)
    }
  }

  // ───────────── 杂项 ─────────────

  private fun sendStatus() {
    if (owner != null) emit("status", status())
  }

  private val tick = object : Runnable {
    override fun run() {
      if (!exo.isPlaying) return
      sendStatus()
      main.postDelayed(this, 500)
    }
  }

  private fun scheduleTick() {
    main.removeCallbacks(tick)
    main.postDelayed(tick, 500)
  }

  private fun bundle(vararg kv: Pair<String, Any>): Bundle = Bundle().apply {
    putString("owner", owner ?: "")
    for ((k, v) in kv) when (v) {
      is Int -> putInt(k, v)
      is Double -> putDouble(k, v)
      is Boolean -> putBoolean(k, v)
      else -> putString(k, v.toString())
    }
  }

  private fun filePath(s: String): String = if (s.startsWith("file://")) Uri.parse(s).path ?: s else s
}
