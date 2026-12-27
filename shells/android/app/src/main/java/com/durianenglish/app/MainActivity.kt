package com.durianenglish.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.HapticFeedbackConstants
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private lateinit var packStore: PackStore
    private lateinit var assetLoader: WebViewAssetLoader
    private lateinit var player: DurianPlayer
    private lateinit var recorder: DurianRecorder
    private lateinit var cache: DurianCache

    private val mainHandler = Handler(Looper.getMainLooper())
    private val localHost = "appassets.androidplatform.net"
    private val startUrl = "https://$localHost/"
    @Volatile private var pendingReload = false
    @Volatile private var safeTopCssPx = 0
    @Volatile private var safeBottomCssPx = 0

    private var pendingMicCallbackId: String? = null

    private val micPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        pendingMicCallbackId?.let { id ->
            pendingMicCallbackId = null
            sendCallback(id, true, JSONObject().put("granted", granted))
        }
    }

    private val periodicCheck = object : Runnable {
        override fun run() {
            packStore.checkInBackground(manual = false) { pendingReload = true }
            mainHandler.postDelayed(this, 30 * 60 * 1000L)
        }
    }

    private fun pushSafeInsets() {
        if (!::webView.isInitialized) return
        val js = "document.documentElement.style.setProperty('--durian-safe-top','${safeTopCssPx}px');document.documentElement.style.setProperty('--durian-safe-bottom','${safeBottomCssPx}px');"
        runOnUiThread { webView.evaluateJavascript(js, null) }
    }

    private fun sendCallback(id: String, ok: Boolean, payload: Any) {
        val wrapper = JSONObject().put("p", payload).toString()
        val js = "window.__durianNativeCallback && window.__durianNativeCallback(${JSONObject.quote(id)}, $ok, ($wrapper).p);"
        runOnUiThread { if (::webView.isInitialized) webView.evaluateJavascript(js, null) }
    }

    private fun pushEvent(name: String, payload: JSONObject) {
        val js = "window.__durianNativeEvent && window.__durianNativeEvent(${JSONObject.quote(name)}, $payload);"
        runOnUiThread { if (::webView.isInitialized) webView.evaluateJavascript(js, null) }
    }

    private fun bundleToJson(b: Bundle): JSONObject {
        val obj = JSONObject()
        for (k in b.keySet()) {
            @Suppress("DEPRECATION")
            val v = b.get(k)
            obj.put(k, v)
        }
        return obj
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun invoke(id: String, method: String, paramsJson: String) {
            val params = runCatching { JSONObject(paramsJson) }.getOrElse { JSONObject() }
            runOnUiThread { handleMethod(id, method, params) }
        }
    }

    private fun handleMethod(id: String, method: String, params: JSONObject) {
        when (method) {
            "audio.load" -> {
                val owner = params.optString("owner", "lesson")
                val arr = params.optJSONArray("items") ?: JSONArray()
                val items = mutableListOf<QItem>()
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    items.add(
                        QItem(
                            id = o.optString("id"),
                            uri = o.optString("uri"),
                            localPath = if (o.isNull("localPath")) null else o.optString("localPath"),
                            title = if (o.isNull("title")) null else o.optString("title"),
                            artist = if (o.isNull("artist")) null else o.optString("artist"),
                        )
                    )
                }
                player.load(
                    owner = owner,
                    items = items,
                    index = params.optInt("index", 0),
                    position = params.optDouble("position", 0.0),
                    rate = params.optDouble("rate", 1.0),
                    repeatOne = params.optBoolean("repeatOne", false),
                    stopAfter = if (params.isNull("stopAfter")) null else params.optInt("stopAfter"),
                    autoplay = params.optBoolean("autoplay", true),
                    group = params.optInt("group", 1),
                )
                sendCallback(id, true, JSONObject().put("ok", true))
            }
            "audio.play" -> { player.play(); sendCallback(id, true, JSONObject().put("ok", true)) }
            "audio.pause" -> { player.pause(); sendCallback(id, true, JSONObject().put("ok", true)) }
            "audio.stop" -> { player.stop(); sendCallback(id, true, JSONObject().put("ok", true)) }
            "audio.seek" -> { player.seek(params.optDouble("position", 0.0)); sendCallback(id, true, JSONObject().put("ok", true)) }
            "audio.skipTo" -> { player.skipTo(params.optInt("index", 0)); sendCallback(id, true, JSONObject().put("ok", true)) }
            "audio.next" -> { player.next(); sendCallback(id, true, JSONObject().put("ok", true)) }
            "audio.prev" -> { player.prev(); sendCallback(id, true, JSONObject().put("ok", true)) }
            "audio.setRate" -> { player.setRate(params.optDouble("rate", 1.0)); sendCallback(id, true, JSONObject().put("ok", true)) }
            "audio.setRepeat" -> { player.setRepeat(params.optBoolean("repeatOne", false)); sendCallback(id, true, JSONObject().put("ok", true)) }
            "audio.setStopAfter" -> {
                val idx = if (params.isNull("index")) null else params.optInt("index")
                player.setStopAfter(idx)
                sendCallback(id, true, JSONObject().put("ok", true))
            }
            "audio.setStopAt" -> {
                val sec = if (params.isNull("position")) null else params.optDouble("position")
                player.setStopAt(sec)
                sendCallback(id, true, JSONObject().put("ok", true))
            }
            "audio.setSleepTimer" -> {
                val sec = if (params.isNull("seconds")) null else params.optDouble("seconds")
                player.setSleepTimer(sec)
                sendCallback(id, true, JSONObject().put("ok", true))
            }
            "audio.setNowPlaying" -> {
                val m = params.optJSONObject("meta")
                if (m != null) {
                    player.setNowPlaying(
                        NowMeta(
                            title = m.optString("title").ifEmpty { null },
                            artist = m.optString("artist").ifEmpty { null },
                            album = m.optString("album").ifEmpty { null },
                            artwork = m.optString("artwork").ifEmpty { null },
                            skip = m.optBoolean("skip", false),
                            seek = m.optBoolean("seek", true),
                        )
                    )
                } else {
                    player.setNowPlaying(null)
                }
                sendCallback(id, true, JSONObject().put("ok", true))
            }
            "audio.getStatus" -> sendCallback(id, true, bundleToJson(player.status()))
            "recorder.requestPermission" -> {
                val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
                if (granted) sendCallback(id, true, JSONObject().put("granted", true))
                else {
                    pendingMicCallbackId = id
                    micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                }
            }
            "recorder.start" -> {
                player.pause()
                runCatching { recorder.start(params.optString("lessonId"), params.optString("sentenceId")) }
                    .onSuccess { sendCallback(id, true, JSONObject().put("ok", true)) }
                    .onFailure { sendCallback(id, false, it.message ?: "record_failed") }
            }
            "recorder.stop" -> sendCallback(id, true, recorder.stop())
            "recorder.list" -> sendCallback(id, true, recorder.list())
            "recorder.delete" -> {
                recorder.delete(params.optString("lessonId"), if (params.isNull("sentenceId")) null else params.optString("sentenceId"))
                sendCallback(id, true, JSONObject().put("ok", true))
            }
            "recorder.getUri" -> {
                val uri = recorder.getUri(params.optString("lessonId"), params.optString("sentenceId"))
                sendCallback(id, true, JSONObject().put("uri", uri ?: JSONObject.NULL))
            }
            "cache.downloadLesson" -> {
                val lessonId = params.optString("lessonId")
                val arr = params.optJSONArray("urls") ?: JSONArray()
                val pairs = mutableListOf<Pair<String, String>>()
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    pairs.add(o.optString("key") to o.optString("url"))
                }
                cache.downloadLesson(
                    lessonId,
                    pairs,
                    onProgress = { done, total ->
                        pushEvent("cache.progress", JSONObject().put("lessonId", lessonId).put("done", done).put("total", total))
                    },
                    onDone = { count -> sendCallback(id, true, JSONObject().put("ok", true).put("downloaded", count)) },
                )
            }
            "cache.hasKeys" -> {
                val arr = params.optJSONArray("keys") ?: JSONArray()
                val keys = (0 until arr.length()).map { arr.getString(it) }
                sendCallback(id, true, cache.hasKeys(keys))
            }
            "cache.stats" -> sendCallback(id, true, cache.stats())
            "cache.clear" -> { cache.clear(); sendCallback(id, true, JSONObject().put("ok", true)) }
            "system.openExternal" -> {
                val uri = Uri.parse(params.optString("url"))
                if (uri.scheme == "https" || uri.scheme == "http" || uri.scheme == "mailto") {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                }
                sendCallback(id, true, JSONObject().put("ok", true))
            }
            "system.haptic" -> {
                webView.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
                sendCallback(id, true, JSONObject().put("ok", true))
            }
            "system.checkUpdate" -> {
                packStore.checkInBackground(manual = true) { pendingReload = true }
                val ver = runCatching { packageManager.getPackageInfo(packageName, 0).versionName ?: "2.0.0" }.getOrDefault("2.0.0")
                sendCallback(id, true, JSONObject().put("bundleId", packStore.currentBundleId).put("nativeVersion", ver))
            }
            else -> sendCallback(id, false, "unknown_method:$method")
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }

        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1001)
        }

        packStore = PackStore(applicationContext)
        recorder = DurianRecorder(applicationContext)
        cache = DurianCache(applicationContext)
        player = DurianPlayer.get(applicationContext)
        player.emit = { event, bundle -> pushEvent("audio.$event", bundleToJson(bundle)) }

        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(localHost)
            .addPathHandler("/", packStore)
            .build()

        val creamColor = Color.parseColor("#FFF9E6")
        val root = FrameLayout(this).apply { setBackgroundColor(creamColor) }
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val d = resources.displayMetrics.density.coerceAtLeast(1f)
            safeTopCssPx = (bars.top / d + 0.5f).toInt()
            safeBottomCssPx = (bars.bottom / d + 0.5f).toInt()
            pushSafeInsets()
            insets
        }

        val verName = runCatching { packageManager.getPackageInfo(packageName, 0).versionName ?: "2.0.0" }.getOrDefault("2.0.0")
        webView = WebView(this)
        webView.setBackgroundColor(creamColor)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            userAgentString = "$userAgentString DurianShell/android"
        }
        webView.addJavascriptInterface(AndroidBridge(), "__durianAndroid")
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                if (request.url.host.equals(localHost, ignoreCase = true)) {
                    return assetLoader.shouldInterceptRequest(request.url)
                }
                return super.shouldInterceptRequest(view, request)
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                val initJs = "window.__DURIAN_SHELL__='android';window.__DURIAN_NATIVE_VERSION__='$verName';document.documentElement.style.setProperty('--durian-safe-top','${safeTopCssPx}px');document.documentElement.style.setProperty('--durian-safe-bottom','${safeBottomCssPx}px');"
                view.evaluateJavascript(initJs, null)
                super.onPageStarted(view, url, favicon)
            }

            override fun onPageFinished(view: WebView, url: String?) {
                pushSafeInsets()
                super.onPageFinished(view, url)
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val u = request.url
                if (u.host?.equals(localHost, ignoreCase = true) == true) return false
                if (u.scheme == "https" || u.scheme == "http" || u.scheme == "mailto") {
                    startActivity(Intent(Intent.ACTION_VIEW, u))
                    return true
                }
                return false
            }
        }

        root.addView(webView, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        setContentView(root)
        webView.loadUrl(startUrl)
        mainHandler.postDelayed(periodicCheck, 1500L)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })
    }

    override fun onResume() {
        super.onResume()
        if (::webView.isInitialized) {
            pushEvent("app.lifecycle", JSONObject().put("state", "foreground"))
            packStore.checkInBackground(manual = false) { pendingReload = true }
        }
    }

    override fun onStop() {
        super.onStop()
        recorder.stopSilently()
        pushEvent("app.lifecycle", JSONObject().put("state", "background"))
        if (pendingReload && ::webView.isInitialized) {
            pendingReload = false
            webView.reload()
        }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(periodicCheck)
        super.onDestroy()
    }
}
