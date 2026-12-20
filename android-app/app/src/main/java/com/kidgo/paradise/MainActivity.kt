package com.kidgo.paradise

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : AppCompatActivity() {

    companion object {
        private const val LOCAL_PORT = 8765
        private const val LOCAL_URL = "http://127.0.0.1:$LOCAL_PORT/"
        private const val DEFAULT_LAN_MODEL_URL = "http://192.168.10.135:8765/api/model/human-sl"
        private val PUBLIC_MODEL_URLS = listOf(
            "https://gh-proxy.com/https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz",
            "https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz"
        )
    }

    private lateinit var engine: KataGoEngine
    private lateinit var server: LocalHttpServer
    private lateinit var updateManager: UpdateManager
    private lateinit var rootLayout: FrameLayout
    private lateinit var webView: WebView

    private var setupOverlay: View? = null
    private var statusText: TextView? = null
    private var progressBar: ProgressBar? = null
    private var lanInput: EditText? = null
    private var btnPublic: Button? = null
    private var btnLan: Button? = null
    private var btnFile: Button? = null
    private var btnSkip: Button? = null

    @Volatile
    private var isDownloading = false

    private val openModelFileLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            importModelFromUri(uri)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        enableImmersiveFullscreen()

        engine = KataGoEngine(applicationContext)
        updateManager = UpdateManager(this) { newVer ->
            if (!isFinishing && !isDestroyed) {
                AlertDialog.Builder(this)
                    .setTitle("已自动更新至最新版")
                    .setMessage("最新题库与界面（$newVer）已在后台下载完成，是否立即刷新生效？")
                    .setPositiveButton("立即刷新") { _, _ -> webView.reload() }
                    .setNegativeButton("稍后自动生效", null)
                    .show()
            }
        }
        updateManager.syncBuiltInVersionOnStartup()
        server = LocalHttpServer(applicationContext, engine, LOCAL_PORT)
        server.start()

        rootLayout = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#F4EEE1"))
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#F4EEE1"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = true
                mediaPlaybackRequiresUserGesture = false
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                cacheMode = WebSettings.LOAD_NO_CACHE
                useWideViewPort = true
                loadWithOverviewMode = true
            }
            webViewClient = WebViewClient()
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                    return super.onConsoleMessage(consoleMessage)
                }
            }
            addJavascriptInterface(AndroidBridge(), "AndroidKataGo")
        }

        rootLayout.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(rootLayout)

        // Small delay to ensure ServerSocket bind completes
        rootLayout.postDelayed({
            webView.loadUrl(LOCAL_URL)
        }, 120)

        if (engine.isModelReady()) {
            engine.startAsync()
        } else {
            showModelSetupOverlay()
        }

        // Silent background update check via Gitee (never interrupts offline play)
        rootLayout.postDelayed({
            updateManager.checkForUpdates(silent = true)
        }, 2000)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            enableImmersiveFullscreen()
        }
    }

    override fun onDestroy() {
        server.stop()
        engine.shutdown()
        webView.destroy()
        super.onDestroy()
    }

    private fun enableImmersiveFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.hide(WindowInsetsCompat.Type.systemBars())
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun isAndroidOfflineApp(): Boolean = true

        @JavascriptInterface
        fun isModelReady(): Boolean = engine.isModelReady()

        @JavascriptInterface
        fun openModelSetup() {
            runOnUiThread { showModelSetupOverlay() }
        }

        @JavascriptInterface
        fun checkUpdate() {
            runOnUiThread { updateManager.checkForUpdates(silent = false) }
        }

        @JavascriptInterface
        fun exitApp() {
            runOnUiThread {
                try {
                    server.stop()
                    engine.shutdown()
                } catch (_: Exception) {
                }
                finishAndRemoveTask()
                rootLayout.postDelayed({
                    kotlin.system.exitProcess(0)
                }, 150)
            }
        }
    }

    private fun dp(value: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        value.toFloat(),
        resources.displayMetrics
    ).toInt()

    private fun roundedBg(fillHex: String, strokeHex: String? = null, radiusDp: Int = 12): GradientDrawable {
        return GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = dp(radiusDp).toFloat()
            if (strokeHex != null) {
                setStroke(dp(1), Color.parseColor(strokeHex))
            }
        }
    }

    private fun showModelSetupOverlay() {
        if (setupOverlay != null) {
            setupOverlay?.visibility = View.VISIBLE
            return
        }

        val backdrop = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#E6F4EEE1"))
            isClickable = true
            isFocusable = true
        }

        val scroll = ScrollView(this).apply {
            isFillViewport = true
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg("#FAF6EC", "#DFD7C7", 16)
            setPadding(dp(28), dp(22), dp(28), dp(22))
        }

        val title = TextView(this).apply {
            text = "首次离线棋力配置 · KataGo 18K 至 15K"
            setTextColor(Color.parseColor("#2C2C2A"))
            textSize = 20f
            setTypeface(typeface, Typeface.BOLD)
        }
        card.addView(title)

        val desc = TextView(this).apply {
            text = "只需导入一次 95 MB 人类棋风神经网络模型（b18c384nbt-humanv0.bin.gz），落盘平板后即可永久纯离线运行，彻底告别电脑。"
            setTextColor(Color.parseColor("#706D66"))
            textSize = 14f
            setPadding(0, dp(8), 0, dp(14))
        }
        card.addView(desc)

        val status = TextView(this).apply {
            text = "请选择一种方式导入模型："
            setTextColor(Color.parseColor("#9E5B32"))
            textSize = 14f
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, 0, 0, dp(8))
        }
        statusText = status
        card.addView(status)

        val bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            visibility = View.GONE
        }
        progressBar = bar
        card.addView(bar, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(16)
        ).apply { bottomMargin = dp(12) })

        val publicBtn = Button(this).apply {
            text = "方式一：公网直链一键下载（约 95 MB）"
            setTextColor(Color.WHITE)
            background = roundedBg("#9E5B32", null, 10)
            isAllCaps = false
            setOnClickListener { startDownload(PUBLIC_MODEL_URLS) }
        }
        btnPublic = publicBtn
        card.addView(publicBtn, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(46)
        ).apply { bottomMargin = dp(10) })

        val lanRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val edit = EditText(this).apply {
            setText(DEFAULT_LAN_MODEL_URL)
            setTextColor(Color.parseColor("#2C2C2A"))
            textSize = 13f
            background = roundedBg("#FFFFFF", "#DFD7C7", 8)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            isSingleLine = true
        }
        lanInput = edit
        val lanBtn = Button(this).apply {
            text = "局域网秒传"
            setTextColor(Color.parseColor("#2C2C2A"))
            background = roundedBg("#EDE5D5", "#C9BFA9", 8)
            isAllCaps = false
            setOnClickListener {
                val url = edit.text.toString().trim()
                if (url.isNotEmpty()) {
                    startDownload(listOf(url))
                }
            }
        }
        btnLan = lanBtn
        lanRow.addView(edit, LinearLayout.LayoutParams(0, dp(44), 1f).apply { rightMargin = dp(8) })
        lanRow.addView(lanBtn, LinearLayout.LayoutParams(dp(120), dp(44)))
        card.addView(lanRow, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(10) })

        val bottomRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        val fileBtn = Button(this).apply {
            text = "方式三：选平板本地文件"
            setTextColor(Color.parseColor("#2C2C2A"))
            background = roundedBg("#EDE5D5", "#C9BFA9", 8)
            isAllCaps = false
            setOnClickListener { openModelFileLauncher.launch(arrayOf("*/*")) }
        }
        btnFile = fileBtn
        val skipBtn = Button(this).apply {
            text = "先跳过，去做每日打卡"
            setTextColor(Color.parseColor("#706D66"))
            background = roundedBg("#F4EEE1", "#DFD7C7", 8)
            isAllCaps = false
            setOnClickListener {
                setupOverlay?.visibility = View.GONE
            }
        }
        btnSkip = skipBtn
        bottomRow.addView(fileBtn, LinearLayout.LayoutParams(0, dp(44), 1f).apply { rightMargin = dp(8) })
        bottomRow.addView(skipBtn, LinearLayout.LayoutParams(0, dp(44), 1f))
        card.addView(bottomRow)

        val wrapper = FrameLayout(this)
        val cardParams = FrameLayout.LayoutParams(dp(560), FrameLayout.LayoutParams.WRAP_CONTENT).apply {
            gravity = Gravity.CENTER
            setMargins(dp(20), dp(16), dp(20), dp(16))
        }
        wrapper.addView(card, cardParams)
        scroll.addView(wrapper)
        backdrop.addView(
            scroll,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        setupOverlay = backdrop
        rootLayout.addView(
            backdrop,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
    }

    private fun setButtonsEnabled(enabled: Boolean) {
        btnPublic?.isEnabled = enabled
        btnLan?.isEnabled = enabled
        btnFile?.isEnabled = enabled
        btnSkip?.isEnabled = enabled
    }

    private fun startDownload(urls: List<String>) {
        if (isDownloading) return
        isDownloading = true
        setButtonsEnabled(false)
        progressBar?.visibility = View.VISIBLE
        progressBar?.progress = 0

        Thread {
            val targetFile = engine.getPrimaryModelFile()
            val tempFile = File(filesDir, "${KataGoEngine.MODEL_FILENAME}.tmp")
            var success = false
            var lastErr = "下载失败"

            for ((idx, urlStr) in urls.withIndex()) {
                runOnUiThread {
                    statusText?.text = "正在连接通道 ${idx + 1}/${urls.size}..."
                }
                try {
                    downloadUrlToFile(urlStr, tempFile)
                    if (tempFile.exists() && tempFile.length() >= KataGoEngine.MIN_MODEL_BYTES) {
                        if (targetFile.exists()) targetFile.delete()
                        tempFile.renameTo(targetFile)
                        success = true
                        break
                    } else {
                        lastErr = "文件体积异常（${tempFile.length() / (1024 * 1024)} MB），请重试"
                        tempFile.delete()
                    }
                } catch (e: Exception) {
                    lastErr = e.message ?: "网络异常"
                    tempFile.delete()
                }
            }

            isDownloading = false
            if (success) {
                runOnUiThread {
                    statusText?.text = "模型落盘完成！正在启动离线 KataGo 引擎..."
                    progressBar?.progress = 100
                }
                engine.startAsync { ok, err ->
                    runOnUiThread {
                        setButtonsEnabled(true)
                        if (ok) {
                            setupOverlay?.visibility = View.GONE
                            webView.reload()
                        } else {
                            statusText?.text = "引擎启动失败：${err ?: "未知错误"}"
                        }
                    }
                }
            } else {
                runOnUiThread {
                    setButtonsEnabled(true)
                    statusText?.text = "导入失败：$lastErr（可切换局域网秒传或手动导入）"
                }
            }
        }.apply {
            name = "Model-Downloader"
            isDaemon = true
            start()
        }
    }

    private fun downloadUrlToFile(urlStr: String, outFile: File) {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            connectTimeout = 12_000
            readTimeout = 30_000
            instanceFollowRedirects = true
            requestMethod = "GET"
        }
        try {
            val code = conn.responseCode
            if (code !in 200..299) {
                throw RuntimeException("HTTP $code")
            }
            val total = conn.contentLengthLong
            var downloaded = 0L
            var lastUiUpdate = 0L

            conn.inputStream.use { input ->
                FileOutputStream(outFile).use { output ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n == -1) break
                        output.write(buf, 0, n)
                        downloaded += n
                        val now = System.currentTimeMillis()
                        if (now - lastUiUpdate > 200) {
                            lastUiUpdate = now
                            val mb = downloaded / (1024.0 * 1024.0)
                            val pct = if (total > 0) ((downloaded * 100) / total).toInt().coerceIn(0, 100) else 0
                            runOnUiThread {
                                progressBar?.progress = pct
                                statusText?.text = if (total > 0) {
                                    String.format("正在下载模型：%.1f MB / %.1f MB (%d%%)", mb, total / (1024.0 * 1024.0), pct)
                                } else {
                                    String.format("正在下载模型：%.1f MB", mb)
                                }
                            }
                        }
                    }
                }
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun importModelFromUri(uri: Uri) {
        if (isDownloading) return
        isDownloading = true
        setButtonsEnabled(false)
        progressBar?.visibility = View.VISIBLE
        statusText?.text = "正在复制本地模型文件..."

        Thread {
            val targetFile = engine.getPrimaryModelFile()
            val tempFile = File(filesDir, "${KataGoEngine.MODEL_FILENAME}.tmp")
            var ok = false
            var errMsg = ""
            try {
                contentResolver.openInputStream(uri)?.use { input ->
                    FileOutputStream(tempFile).use { output ->
                        val buf = ByteArray(64 * 1024)
                        var copied = 0L
                        var lastUi = 0L
                        while (true) {
                            val n = input.read(buf)
                            if (n == -1) break
                            output.write(buf, 0, n)
                            copied += n
                            val now = System.currentTimeMillis()
                            if (now - lastUi > 200) {
                                lastUi = now
                                val mb = copied / (1024.0 * 1024.0)
                                runOnUiThread {
                                    statusText?.text = String.format("正在导入本地模型：%.1f MB", mb)
                                }
                            }
                        }
                    }
                } ?: throw RuntimeException("无法读取所选文件")

                if (tempFile.length() >= KataGoEngine.MIN_MODEL_BYTES) {
                    if (targetFile.exists()) targetFile.delete()
                    tempFile.renameTo(targetFile)
                    ok = true
                } else {
                    errMsg = "所选文件过小（${tempFile.length() / (1024 * 1024)} MB），请确认选择 b18c384nbt-humanv0.bin.gz"
                    tempFile.delete()
                }
            } catch (e: Exception) {
                errMsg = e.message ?: "导入失败"
                tempFile.delete()
            }

            isDownloading = false
            if (ok) {
                runOnUiThread {
                    statusText?.text = "本地模型导入成功！正在启动离线引擎..."
                    progressBar?.progress = 100
                }
                engine.startAsync { started, err ->
                    runOnUiThread {
                        setButtonsEnabled(true)
                        if (started) {
                            setupOverlay?.visibility = View.GONE
                            webView.reload()
                        } else {
                            statusText?.text = "引擎启动失败：${err ?: "未知错误"}"
                        }
                    }
                }
            } else {
                runOnUiThread {
                    setButtonsEnabled(true)
                    statusText?.text = "导入失败：$errMsg"
                }
            }
        }.apply {
            name = "Model-Importer"
            isDaemon = true
            start()
        }
    }
}
