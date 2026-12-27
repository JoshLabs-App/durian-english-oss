package com.durianenglish.app

import android.content.Context
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * 本机跟读录音器：64kbps 单声道 AAC，永久存放在 filesDir/my-recordings/<lessonId>/<sentenceId>.m4a（绝不上传）
 */
class DurianRecorder(private val context: Context) {
    private val rootDir = File(context.filesDir, "my-recordings").apply { mkdirs() }
    private var recorder: MediaRecorder? = null
    private var tmpFile: File? = null
    private var dstFile: File? = null
    private var startMs: Long = 0L

    fun start(lessonId: String, sentenceId: String) {
        stopSilently()
        val dir = File(rootDir, sanitize(lessonId)).apply { mkdirs() }
        val tmp = File(dir, ".${sanitize(sentenceId)}.tmp.m4a").apply { if (exists()) delete() }
        val dst = File(dir, "${sanitize(sentenceId)}.m4a")

        val mr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) MediaRecorder(context) else @Suppress("DEPRECATION") MediaRecorder()
        mr.setAudioSource(MediaRecorder.AudioSource.MIC)
        mr.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
        mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
        mr.setAudioSamplingRate(44100)
        mr.setAudioChannels(1)
        mr.setAudioEncodingBitRate(64000)
        mr.setOutputFile(tmp.absolutePath)
        mr.prepare()
        mr.start()

        recorder = mr
        tmpFile = tmp
        dstFile = dst
        startMs = System.currentTimeMillis()
    }

    fun stop(): JSONObject {
        val mr = recorder ?: return JSONObject().put("saved", false)
        val tmp = tmpFile
        val dst = dstFile
        val durationMs = (System.currentTimeMillis() - startMs).toInt()
        runCatching { mr.stop() }
        runCatching { mr.release() }
        recorder = null
        tmpFile = null
        dstFile = null

        if (tmp == null || dst == null || durationMs < 250 || !tmp.exists()) {
            tmp?.delete()
            return JSONObject().put("saved", false).put("durationMs", durationMs)
        }
        if (dst.exists()) dst.delete()
        val ok = tmp.renameTo(dst)
        return if (ok) {
            JSONObject()
                .put("saved", true)
                .put("path", dst.absolutePath)
                .put("uri", Uri.fromFile(dst).toString())
                .put("durationMs", durationMs)
                .put("sizeBytes", dst.length())
        } else {
            tmp.delete()
            JSONObject().put("saved", false)
        }
    }

    fun stopSilently() {
        recorder?.let {
            runCatching { it.stop() }
            runCatching { it.release() }
        }
        tmpFile?.delete()
        recorder = null
        tmpFile = null
        dstFile = null
    }

    fun list(): JSONObject {
        val items = mutableListOf<JSONObject>()
        var total = 0L
        rootDir.listFiles()?.filter { it.isDirectory }?.forEach { lDir ->
            lDir.listFiles()?.filter { it.isFile && it.extension == "m4a" && !it.name.startsWith(".") }?.forEach { f ->
                total += f.length()
                items.add(
                    JSONObject()
                        .put("lessonId", lDir.name)
                        .put("sentenceId", f.nameWithoutExtension)
                        .put("path", f.absolutePath)
                        .put("uri", Uri.fromFile(f).toString())
                        .put("sizeBytes", f.length())
                        .put("updatedAt", f.lastModified())
                )
            }
        }
        items.sortByDescending { it.optLong("updatedAt", 0L) }
        val arr = JSONArray()
        items.forEach { arr.put(it) }
        return JSONObject().put("items", arr).put("totalBytes", total)
    }

    fun delete(lessonId: String, sentenceId: String?) {
        val lDir = File(rootDir, sanitize(lessonId))
        if (!sentenceId.isNullOrEmpty()) {
            File(lDir, "${sanitize(sentenceId)}.m4a").delete()
        } else {
            lDir.deleteRecursively()
        }
    }

    fun getUri(lessonId: String, sentenceId: String): String? {
        val f = File(File(rootDir, sanitize(lessonId)), "${sanitize(sentenceId)}.m4a")
        return if (f.isFile) Uri.fromFile(f).toString() else null
    }

    private fun sanitize(s: String): String = s.replace("/", "_").replace("..", "_")
}
