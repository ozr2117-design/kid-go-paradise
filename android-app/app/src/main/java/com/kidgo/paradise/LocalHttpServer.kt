package com.kidgo.paradise

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

class LocalHttpServer(
    private val context: Context,
    private val engine: KataGoEngine,
    private val port: Int = 8765
) {
    companion object {
        private const val TAG = "LocalHttpServer"
    }

    @Volatile
    private var running = false
    private var serverSocket: ServerSocket? = null
    private val pool: ExecutorService = Executors.newCachedThreadPool()

    fun start() {
        if (running) return
        running = true
        Thread {
            try {
                val ss = ServerSocket(port, 50, InetAddress.getByName("127.0.0.1"))
                serverSocket = ss
                Log.i(TAG, "Local HTTP server listening on 127.0.0.1:$port")
                while (running) {
                    val client = ss.accept()
                    pool.execute { handleClient(client) }
                }
            } catch (e: Exception) {
                if (running) {
                    Log.e(TAG, "ServerSocket error", e)
                }
            }
        }.apply {
            name = "LocalHttpServer-Accept"
            isDaemon = true
            start()
        }
    }

    fun stop() {
        running = false
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        pool.shutdownNow()
    }

    private fun handleClient(socket: Socket) {
        socket.use { s ->
            try {
                s.soTimeout = 30_000
                val input = s.getInputStream()
                val output = s.getOutputStream()

                val headerBytes = readUntilHeaderEnd(input) ?: return
                val headerText = String(headerBytes, Charsets.ISO_8859_1)
                val lines = headerText.split("\r\n")
                if (lines.isEmpty()) return

                val reqLineParts = lines[0].split(" ")
                if (reqLineParts.size < 2) return
                val method = reqLineParts[0].uppercase()
                val rawPath = reqLineParts[1].substringBefore("?")

                var contentLength = 0
                for (i in 1 until lines.size) {
                    val line = lines[i]
                    val colonIdx = line.indexOf(':')
                    if (colonIdx > 0) {
                        val name = line.substring(0, colonIdx).trim().lowercase()
                        if (name == "content-length") {
                            contentLength = line.substring(colonIdx + 1).trim().toIntOrNull() ?: 0
                        }
                    }
                }

                if (method == "OPTIONS") {
                    writeResponse(output, 204, "No Content", "text/plain", ByteArray(0))
                    return
                }

                when {
                    method == "GET" && rawPath == "/api/status" -> handleStatus(output)
                    method == "GET" && rawPath == "/api/health" -> handleHealth(output)
                    method == "POST" && rawPath == "/api/move" -> {
                        val bodyBytes = readExactBytes(input, contentLength)
                        handleMove(output, String(bodyBytes, Charsets.UTF_8))
                    }
                    method == "POST" && rawPath == "/api/score" -> {
                        val bodyBytes = readExactBytes(input, contentLength)
                        handleScore(output, String(bodyBytes, Charsets.UTF_8))
                    }
                    method == "GET" -> serveStaticAsset(output, rawPath)
                    else -> writeJson(output, 404, JSONObject().put("ok", false).put("error", "Not found"))
                }
            } catch (e: Exception) {
                Log.w(TAG, "Client request error: ${e.message}")
            }
        }
    }

    private fun handleStatus(output: OutputStream) {
        val ready = engine.isReady
        val modelReady = engine.isModelReady()
        val json = JSONObject().apply {
            put("ok", ready)
            put("engine", "KataGo Human-SL (Android ARM64)")
            put("model", KataGoEngine.MODEL_FILENAME)
            put("lanIp", "127.0.0.1")
            put("port", port)
            put("currentProfile", engine.currentProfile.ifEmpty { "rank_18k" })
            put("modelReady", modelReady)
            put("status", when {
                ready -> "ready"
                engine.isStarting -> "loading"
                !modelReady -> "model_missing"
                else -> "idle"
            })
            if (engine.lastError != null) {
                put("error", engine.lastError)
            }
        }
        writeJson(output, 200, json)
    }

    private fun handleHealth(output: OutputStream) {
        val modelFile = engine.resolveModelFile()
        val otaIndex = File(context.filesDir, "web/index.html")
        val prefs = context.getSharedPreferences("kidgo_ota_prefs", Context.MODE_PRIVATE)
        val json = JSONObject().apply {
            put("ok", true)
            put("engineReady", engine.isReady)
            put("engineStarting", engine.isStarting)
            put("modelReady", modelFile != null)
            put("modelPath", modelFile?.absolutePath ?: "")
            put("modelSizeBytes", modelFile?.length() ?: 0L)
            put("hasOtaWeb", otaIndex.exists() && otaIndex.length() > 100_000L)
            put("otaWebVersion", prefs.getString("applied_web_version", "") ?: "")
            put("lastError", engine.lastError ?: "")
        }
        writeJson(output, 200, json)
    }

    private fun handleMove(output: OutputStream, body: String) {
        try {
            val payload = JSONObject(body)
            val boardSize = payload.optInt("boardSize", 13)
            val turn = payload.optString("turn", "white")
            val level = payload.optString("sparringLevel", "18k")
            val komi = payload.optDouble("komi", if (boardSize == 19) 7.5 else if (boardSize == 13) 5.5 else 3.5)
            val includeCandidates = payload.optBoolean("includeCandidates", false)
            val moves = engine.parseMovesJson(payload.optJSONArray("moveHistory"))

            val result = engine.generateMove(boardSize, moves, turn, level, komi, includeCandidates)
            writeJson(output, 200, result)
        } catch (e: Exception) {
            Log.e(TAG, "Move generation failed", e)
            writeJson(
                output,
                500,
                JSONObject().apply {
                    put("ok", false)
                    put("error", e.message ?: "Engine error")
                }
            )
        }
    }

    private fun handleScore(output: OutputStream, body: String) {
        try {
            val payload = JSONObject(body)
            val boardSize = payload.optInt("boardSize", 13)
            val komi = payload.optDouble("komi", if (boardSize == 19) 7.5 else if (boardSize == 13) 5.5 else 3.5)
            val moves = engine.parseMovesJson(payload.optJSONArray("moveHistory"))

            val result = engine.evaluateScore(boardSize, moves, komi)
            writeJson(output, 200, result)
        } catch (e: Exception) {
            Log.e(TAG, "Score evaluation failed", e)
            writeJson(
                output,
                500,
                JSONObject().apply {
                    put("ok", false)
                    put("error", e.message ?: "Score engine error")
                }
            )
        }
    }

    private fun serveStaticAsset(output: OutputStream, rawPath: String) {
        val cleanPath = rawPath.trimStart('/').ifEmpty { "index.html" }

        // 1. Prefer OTA hot-updated file in filesDir/web/
        val otaFile = File(context.filesDir, "web/$cleanPath")
        if (otaFile.exists() && otaFile.isFile && otaFile.length() > 0L) {
            try {
                writeResponse(output, 200, "OK", guessMimeType(cleanPath), otaFile.readBytes())
                return
            } catch (_: Exception) {
            }
        }

        // 2. Fallback to built-in APK assets/web/
        val assetPath = "web/$cleanPath"
        try {
            val bytes = context.assets.open(assetPath).use { it.readBytes() }
            writeResponse(output, 200, "OK", guessMimeType(cleanPath), bytes)
        } catch (_: Exception) {
            // SPA fallback to index.html for unknown routes (skip missing binary assets)
            if (!cleanPath.contains('.')) {
                val otaIndex = File(context.filesDir, "web/index.html")
                if (otaIndex.exists() && otaIndex.length() > 0L) {
                    writeResponse(output, 200, "OK", "text/html; charset=utf-8", otaIndex.readBytes())
                    return
                }
                try {
                    val indexBytes = context.assets.open("web/index.html").use { it.readBytes() }
                    writeResponse(output, 200, "OK", "text/html; charset=utf-8", indexBytes)
                    return
                } catch (_: Exception) {
                }
            }
            writeResponse(output, 404, "Not Found", "text/plain; charset=utf-8", "Not Found".toByteArray())
        }
    }

    private fun guessMimeType(path: String): String = when {
        path.endsWith(".html") -> "text/html; charset=utf-8"
        path.endsWith(".js") -> "application/javascript; charset=utf-8"
        path.endsWith(".css") -> "text/css; charset=utf-8"
        path.endsWith(".json") -> "application/json; charset=utf-8"
        path.endsWith(".svg") -> "image/svg+xml"
        path.endsWith(".png") -> "image/png"
        path.endsWith(".wasm") -> "application/wasm"
        path.endsWith(".onnx") -> "application/octet-stream"
        else -> "application/octet-stream"
    }

    private fun writeJson(output: OutputStream, status: Int, json: JSONObject) {
        val bytes = json.toString().toByteArray(Charsets.UTF_8)
        val reason = if (status == 200) "OK" else if (status == 404) "Not Found" else "Error"
        writeResponse(output, status, reason, "application/json; charset=utf-8", bytes)
    }

    private fun writeResponse(
        output: OutputStream,
        status: Int,
        reason: String,
        contentType: String,
        body: ByteArray
    ) {
        val headers = buildString {
            append("HTTP/1.1 $status $reason\r\n")
            append("Content-Type: $contentType\r\n")
            append("Content-Length: ${body.size}\r\n")
            append("Access-Control-Allow-Origin: *\r\n")
            append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n")
            append("Access-Control-Allow-Headers: Content-Type\r\n")
            append("Cache-Control: no-store\r\n")
            append("Connection: close\r\n\r\n")
        }
        output.write(headers.toByteArray(Charsets.ISO_8859_1))
        if (body.isNotEmpty()) {
            output.write(body)
        }
        output.flush()
    }

    private fun readUntilHeaderEnd(input: InputStream): ByteArray? {
        val baos = ByteArrayOutputStream()
        var state = 0
        while (true) {
            val b = input.read()
            if (b == -1) return null
            baos.write(b)
            state = when {
                state == 0 && b == '\r'.code -> 1
                state == 1 && b == '\n'.code -> 2
                state == 2 && b == '\r'.code -> 3
                state == 3 && b == '\n'.code -> 4
                b == '\r'.code -> 1
                else -> 0
            }
            if (state == 4) return baos.toByteArray()
            if (baos.size() > 65536) return null
        }
    }

    private fun readExactBytes(input: InputStream, length: Int): ByteArray {
        if (length <= 0) return ByteArray(0)
        val buffer = ByteArray(length)
        var offset = 0
        while (offset < length) {
            val read = input.read(buffer, offset, length - offset)
            if (read == -1) break
            offset += read
        }
        return if (offset == length) buffer else buffer.copyOf(offset)
    }
}
