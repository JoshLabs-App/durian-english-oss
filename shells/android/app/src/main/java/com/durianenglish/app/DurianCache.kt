package com.durianenglish.app

import android.content.Context
import android.net.Uri
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * 离线音频缓存：存放在 cacheDir/audio-cache/<lessonId>/<file>
 */
class DurianCache(context: Context) {
    private val rootDir = File(context.cacheDir, "audio-cache").apply { mkdirs() }
    private val pool = Executors.newSingleThreadExecutor()

    private fun fileFor(key: String): File = File(rootDir, key.replace("..", "_"))

    fun hasKeys(keys: List<String>): JSONObject {
        val cached = JSONObject()
        for (k in keys) {
            val f = fileFor(k)
            if (f.isFile && f.length() > 0) cached.put(k, Uri.fromFile(f).toString())
        }
        return JSONObject().put("cached", cached)
    }

    fun downloadLesson(
        lessonId: String,
        items: List<Pair<String, String>>,
        onProgress: (Int, Int) -> Unit,
        onDone: (Int) -> Unit,
    ) {
        pool.execute {
            var done = 0
            val total = items.size
            for ((key, urlStr) in items) {
                val dst = fileFor(key)
                if (dst.isFile && dst.length() > 0) {
                    done++
                    onProgress(done, total)
                    continue
                }
                runCatching {
                    val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 15_000
                        readTimeout = 25_000
                    }
                    try {
                        if (conn.responseCode == 200) {
                            dst.parentFile?.mkdirs()
                            val tmp = File(dst.parentFile, "${dst.name}.part")
                            conn.inputStream.use { inp -> tmp.outputStream().use { out -> inp.copyTo(out) } }
                            tmp.renameTo(dst)
                        }
                    } finally {
                        conn.disconnect()
                    }
                }
                done++
                onProgress(done, total)
            }
            onDone(done)
        }
    }

    fun stats(): JSONObject {
        var bytes = 0L
        var files = 0
        rootDir.walkTopDown().filter { it.isFile }.forEach {
            bytes += it.length()
            files++
        }
        return JSONObject().put("bytes", bytes).put("files", files)
    }

    fun clear() {
        rootDir.deleteRecursively()
        rootDir.mkdirs()
    }
}
