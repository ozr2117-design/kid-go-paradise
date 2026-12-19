package com.kidgo.paradise

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.util.Log
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

class UpdateManager(
    private val activity: Activity,
    private val onWebUpdated: (newVersion: String) -> Unit
) {
    companion object {
        private const val TAG = "UpdateManager"
        const val UPDATE_MANIFEST_URL =
            "https://gitee.com/ozr2117/kid-go-updates/raw/master/update.json"
        private const val PREFS_NAME = "kidgo_ota_prefs"
        private const val KEY_WEB_VERSION = "applied_web_version"
        private const val KEY_LAST_APK_CODE = "last_apk_version_code"
        private const val MIN_WEB_BYTES = 100_000L
        private const val MIN_APK_BYTES = 3_000_000L
    }

    private val prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    @Volatile
    private var isChecking = false

    fun getCurrentApkVersionCode(): Long {
        val info = activity.packageManager.getPackageInfo(activity.packageName, 0)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            info.versionCode.toLong()
        }
    }

    fun getCurrentWebVersion(): String {
        return prefs.getString(KEY_WEB_VERSION, "") ?: ""
    }

    /**
     * If user just installed a newer APK, clear stale OTA web bundle so the newer built-in web takes effect.
     */
    fun syncBuiltInVersionOnStartup() {
        val currentCode = getCurrentApkVersionCode()
        val lastCode = prefs.getLong(KEY_LAST_APK_CODE, 0L)
        if (currentCode > lastCode) {
            val otaFile = File(activity.filesDir, "web/index.html")
            if (otaFile.exists()) {
                otaFile.delete()
                Log.i(TAG, "Cleared previous OTA web bundle after APK upgrade ($lastCode -> $currentCode)")
            }
            prefs.edit()
                .putLong(KEY_LAST_APK_CODE, currentCode)
                .remove(KEY_WEB_VERSION)
                .apply()
        }
    }

    fun checkForUpdates(silent: Boolean = true) {
        if (isChecking) return
        isChecking = true

        Thread {
            try {
                val manifestStr = fetchText("${UPDATE_MANIFEST_URL}?t=${System.currentTimeMillis()}")
                val json = JSONObject(manifestStr)

                val remoteApkCode = json.optLong("apkVersionCode", 0L)
                val remoteApkName = json.optString("apkVersionName", "")
                val remoteApkUrl = json.optString("apkUrl", "")
                val releaseNotes = json.optString("releaseNotes", "优化体验与最新题库")

                val remoteWebVer = json.optString("webVersion", "")
                val remoteWebUrl = json.optString("webUrl", "")

                val localApkCode = getCurrentApkVersionCode()
                Log.i(TAG, "Update check: localApk=$localApkCode remoteApk=$remoteApkCode remoteWeb=$remoteWebVer")

                // Priority 1: Native APK upgrade if versionCode increased
                if (remoteApkCode > localApkCode && remoteApkUrl.isNotBlank()) {
                    activity.runOnUiThread {
                        showApkUpdateDialog(remoteApkName, releaseNotes, remoteApkUrl)
                    }
                    return@Thread
                }

                // Priority 2: Silent frontend SPA hot-update (~600 KB)
                val localWebVer = getCurrentWebVersion()
                val otaWebFile = File(activity.filesDir, "web/index.html")
                val needWebUpdate = remoteWebVer.isNotBlank() &&
                    remoteWebUrl.isNotBlank() &&
                    (remoteWebVer != localWebVer || !otaWebFile.exists())

                if (needWebUpdate) {
                    val ok = downloadFrontendHotUpdate(remoteWebUrl, remoteWebVer)
                    if (ok) {
                        activity.runOnUiThread {
                            onWebUpdated(remoteWebVer)
                        }
                        return@Thread
                    }
                }

                if (!silent) {
                    activity.runOnUiThread {
                        AlertDialog.Builder(activity)
                            .setTitle("已是最新版本")
                            .setMessage("当前已是最新版本（APK v$localApkCode${if (localWebVer.isNotBlank()) " / 前端 $localWebVer" else ""}）。")
                            .setPositiveButton("好的", null)
                            .show()
                    }
                }
            } catch (e: Exception) {
                Log.d(TAG, "Update check skipped/failed (offline or unreachable): ${e.message}")
                if (!silent) {
                    activity.runOnUiThread {
                        AlertDialog.Builder(activity)
                            .setTitle("暂无法连接更新服务器")
                            .setMessage("请检查 Wi-Fi 连接后再试（离线不影响正常做题和全盘对弈）。")
                            .setPositiveButton("好的", null)
                            .show()
                    }
                }
            } finally {
                isChecking = false
            }
        }.apply {
            name = "KidGo-UpdateCheck"
            isDaemon = true
            start()
        }
    }

    private fun downloadFrontendHotUpdate(urlStr: String, version: String): Boolean {
        val webDir = File(activity.filesDir, "web")
        if (!webDir.exists()) webDir.mkdirs()
        val tmpFile = File(webDir, "index.html.tmp")
        val targetFile = File(webDir, "index.html")

        return try {
            downloadFile(urlStr, tmpFile, null)
            if (tmpFile.length() < MIN_WEB_BYTES) {
                Log.w(TAG, "Hot update file too small: ${tmpFile.length()}")
                tmpFile.delete()
                return false
            }
            val head = tmpFile.inputStream().use {
                val buf = ByteArray(256)
                val n = it.read(buf)
                if (n > 0) String(buf, 0, n, Charsets.UTF_8).lowercase() else ""
            }
            if (!head.contains("<html") && !head.contains("<!doctype html")) {
                Log.w(TAG, "Hot update file invalid HTML header")
                tmpFile.delete()
                return false
            }
            if (targetFile.exists()) targetFile.delete()
            if (tmpFile.renameTo(targetFile)) {
                prefs.edit().putString(KEY_WEB_VERSION, version).apply()
                Log.i(TAG, "Frontend hot-update applied: $version (${targetFile.length()} bytes)")
                true
            } else {
                tmpFile.delete()
                false
            }
        } catch (e: Exception) {
            Log.w(TAG, "Frontend hot-update failed: ${e.message}")
            tmpFile.delete()
            false
        }
    }

    private fun showApkUpdateDialog(versionName: String, notes: String, apkUrl: String) {
        AlertDialog.Builder(activity)
            .setTitle("发现新版本 v$versionName")
            .setMessage("更新内容：$notes\n\n点击更新将通过码云高速下载并覆盖安装（保留所有打卡进度和 95 MB 棋力模型）。")
            .setPositiveButton("立即更新") { _, _ ->
                startApkDownloadAndInstall(versionName, apkUrl)
            }
            .setNegativeButton("稍后再说", null)
            .show()
    }

    private fun startApkDownloadAndInstall(versionName: String, apkUrl: String) {
        val container = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 32, 48, 24)
        }
        val statusTv = TextView(activity).apply {
            text = "正在从码云高速下载安装包..."
            setTextColor(Color.parseColor("#2C2C2A"))
            textSize = 14f
        }
        val bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
        }
        container.addView(statusTv)
        container.addView(bar)

        val dialog = AlertDialog.Builder(activity)
            .setTitle("下载更新 v$versionName")
            .setView(container)
            .setCancelable(false)
            .create()
        dialog.show()

        Thread {
            val outFile = File(activity.cacheDir, "kidgo_update.apk")
            val tmpFile = File(activity.cacheDir, "kidgo_update.apk.tmp")
            try {
                downloadFile(apkUrl, tmpFile) { downloaded, total ->
                    val pct = if (total > 0) ((downloaded * 100) / total).toInt().coerceIn(0, 100) else 0
                    val mb = downloaded / (1024.0 * 1024.0)
                    activity.runOnUiThread {
                        bar.progress = pct
                        statusTv.text = if (total > 0) {
                            String.format("正在下载：%.1f MB / %.1f MB (%d%%)", mb, total / (1024.0 * 1024.0), pct)
                        } else {
                            String.format("正在下载：%.1f MB", mb)
                        }
                    }
                }
                if (tmpFile.length() < MIN_APK_BYTES) {
                    throw RuntimeException("安装包体积异常（${tmpFile.length()} 字节）")
                }
                if (outFile.exists()) outFile.delete()
                tmpFile.renameTo(outFile)

                activity.runOnUiThread {
                    dialog.dismiss()
                    installApk(outFile)
                }
            } catch (e: Exception) {
                tmpFile.delete()
                activity.runOnUiThread {
                    dialog.dismiss()
                    AlertDialog.Builder(activity)
                        .setTitle("下载失败")
                        .setMessage("原因：${e.message ?: "网络异常"}，请稍后重试。")
                        .setPositiveButton("好的", null)
                        .show()
                }
            }
        }.apply {
            name = "KidGo-ApkDownloader"
            isDaemon = true
            start()
        }
    }

    private fun installApk(apkFile: File) {
        val uri = FileProvider.getUriForFile(
            activity,
            "${activity.packageName}.fileprovider",
            apkFile
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.startActivity(intent)
    }

    private fun fetchText(urlStr: String): String {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            connectTimeout = 8_000
            readTimeout = 8_000
            instanceFollowRedirects = true
            requestMethod = "GET"
            setRequestProperty("User-Agent", "KidGoOfflineAndroid/1.0")
        }
        return try {
            val code = conn.responseCode
            if (code !in 200..299) throw RuntimeException("HTTP $code")
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun downloadFile(
        urlStr: String,
        outFile: File,
        onProgress: ((downloaded: Long, total: Long) -> Unit)?
    ) {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            connectTimeout = 12_000
            readTimeout = 30_000
            instanceFollowRedirects = true
            requestMethod = "GET"
            setRequestProperty("User-Agent", "KidGoOfflineAndroid/1.0")
        }
        try {
            val code = conn.responseCode
            if (code !in 200..299) throw RuntimeException("HTTP $code")
            val total = conn.contentLengthLong
            var downloaded = 0L
            var lastNotify = 0L

            conn.inputStream.use { input ->
                FileOutputStream(outFile).use { output ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n == -1) break
                        output.write(buf, 0, n)
                        downloaded += n
                        if (onProgress != null) {
                            val now = System.currentTimeMillis()
                            if (now - lastNotify > 150) {
                                lastNotify = now
                                onProgress(downloaded, total)
                            }
                        }
                    }
                }
            }
            onProgress?.invoke(downloaded, total)
        } finally {
            conn.disconnect()
        }
    }
}
