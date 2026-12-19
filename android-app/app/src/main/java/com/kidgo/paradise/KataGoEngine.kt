package com.kidgo.paradise

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.File
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

data class MoveRecord(
    val x: Int,
    val y: Int,
    val color: String
)

class KataGoEngine(private val context: Context) {

    companion object {
        private const val TAG = "KataGoEngine"
        const val MODEL_FILENAME = "b18c384nbt-humanv0.bin.gz"
        const val MIN_MODEL_BYTES = 80_000_000L
        private const val GTP_COLS = "ABCDEFGHJKLMNOPQRST"
    }

    private val lock = ReentrantLock()
    private var process: Process? = null
    private var stdinWriter: BufferedWriter? = null
    private var stdoutReader: BufferedReader? = null

    @Volatile
    var isReady: Boolean = false
        private set

    @Volatile
    var isStarting: Boolean = false
        private set

    @Volatile
    var lastError: String? = null
        private set

    @Volatile
    var currentProfile: String = "rank_18k"
        private set

    private var currentVisits: Int = -1
    private var currentTemp: Double = -1.0
    private var currentBoardSize: Int = -1
    private val currentMoves = mutableListOf<MoveRecord>()

    fun getPrimaryModelFile(): File = File(context.filesDir, MODEL_FILENAME)

    fun resolveModelFile(): File? {
        val internal = getPrimaryModelFile()
        if (internal.exists() && internal.length() >= MIN_MODEL_BYTES) {
            return internal
        }
        val external = context.getExternalFilesDir(null)?.let { File(it, MODEL_FILENAME) }
        if (external != null && external.exists() && external.length() >= MIN_MODEL_BYTES) {
            return external
        }
        return null
    }

    fun isModelReady(): Boolean = resolveModelFile() != null

    fun startAsync(onComplete: ((Boolean, String?) -> Unit)? = null) {
        if (isReady) {
            onComplete?.invoke(true, null)
            return
        }
        if (isStarting) return
        isStarting = true
        lastError = null

        Thread {
            val ok = try {
                startProcessLocked()
            } catch (e: Exception) {
                Log.e(TAG, "Failed to start KataGo", e)
                lastError = e.message ?: "Unknown startup error"
                false
            } finally {
                isStarting = false
            }
            onComplete?.invoke(ok, lastError)
        }.apply {
            name = "KataGo-Starter"
            isDaemon = true
            start()
        }
    }

    private fun extractConfigFile(): File {
        val cfgFile = File(context.filesDir, "gtp_android.cfg")
        context.assets.open("gtp_android.cfg").use { input ->
            cfgFile.outputStream().use { output ->
                input.copyTo(output)
            }
        }
        return cfgFile
    }

    private fun startProcessLocked(): Boolean = lock.withLock {
        if (isReady && isProcessAlive()) return true

        val modelFile = resolveModelFile()
        if (modelFile == null) {
            lastError = "Model file not found"
            isReady = false
            return false
        }

        val nativeBin = File(context.applicationInfo.nativeLibraryDir, "libkatago.so")
        if (!nativeBin.exists()) {
            lastError = "Native binary missing: ${nativeBin.absolutePath}"
            isReady = false
            return false
        }

        stopProcessLocked()

        val cfgFile = extractConfigFile()
        val cmd = listOf(
            nativeBin.absolutePath,
            "gtp",
            "-config", cfgFile.absolutePath,
            "-model", modelFile.absolutePath,
            "-human-model", modelFile.absolutePath
        )

        Log.i(TAG, "Starting KataGo: ${cmd.joinToString(" ")}")
        val pb = ProcessBuilder(cmd)
        pb.directory(context.filesDir)
        pb.redirectErrorStream(false)

        val proc = pb.start()
        process = proc
        stdinWriter = BufferedWriter(OutputStreamWriter(proc.outputStream, Charsets.UTF_8))
        stdoutReader = BufferedReader(InputStreamReader(proc.inputStream, Charsets.UTF_8))

        // Drain stderr on a daemon thread so the native process never blocks on pipe buffer
        Thread {
            try {
                BufferedReader(InputStreamReader(proc.errorStream, Charsets.UTF_8)).use { errReader ->
                    var line = errReader.readLine()
                    while (line != null) {
                        Log.d(TAG, "[stderr] $line")
                        line = errReader.readLine()
                    }
                }
            } catch (_: Exception) {
            }
        }.apply {
            name = "KataGo-Stderr"
            isDaemon = true
            start()
        }

        val resp = sendCommandLocked("name")
        Log.i(TAG, "KataGo handshake OK: $resp")
        currentProfile = ""
        currentVisits = -1
        currentTemp = -1.0
        currentBoardSize = -1
        currentMoves.clear()
        isReady = true
        lastError = null
        return true
    }

    private fun isProcessAlive(): Boolean {
        val proc = process ?: return false
        return try {
            proc.exitValue()
            false
        } catch (_: IllegalThreadStateException) {
            true
        }
    }

    private fun sendCommandLocked(cmd: String): String {
        val writer = stdinWriter ?: throw IllegalStateException("KataGo stdin not ready")
        val reader = stdoutReader ?: throw IllegalStateException("KataGo stdout not ready")

        writer.write(cmd)
        writer.write("\n")
        writer.flush()

        val lines = mutableListOf<String>()
        while (true) {
            val line = reader.readLine() ?: break
            val trimmed = line.trim()
            if (trimmed.isEmpty() && lines.isNotEmpty()) {
                break
            }
            if (trimmed.isNotEmpty()) {
                lines.add(trimmed)
            }
        }

        val raw = lines.joinToString("\n")
        if (raw.startsWith("=")) {
            return raw.substring(1).trim()
        } else if (raw.startsWith("?")) {
            throw RuntimeException("GTP Error for '$cmd': $raw")
        }
        return raw.trim()
    }

    fun generateMove(
        boardSize: Int,
        moveHistory: List<MoveRecord>,
        turn: String,
        level: String,
        komi: Double
    ): JSONObject = lock.withLock {
        val t0 = System.currentTimeMillis()
        if (!isReady || !isProcessAlive()) {
            val restarted = startProcessLocked()
            if (!restarted) {
                throw IllegalStateException(lastError ?: "KataGo engine not ready")
            }
        }

        val lvl = level.lowercase()
        val (profile, visits, temp) = when (lvl) {
            "23k", "20k", "starter", "rookie" -> Triple("rank_20k", 1, 1.35)
            "18k", "novice", "beginner" -> Triple("rank_18k", 2, 0.90)
            "17k", "intermediate", "club" -> Triple("rank_17k", 3, 0.80)
            "16k", "master", "advanced" -> Triple("rank_16k", 4, 0.70)
            else -> Triple("rank_15k", 6, 0.60)
        }

        if (currentProfile != profile) {
            sendCommandLocked("kata-set-param humanSLProfile $profile")
            currentProfile = profile
        }
        if (currentVisits != visits) {
            sendCommandLocked("kata-set-param maxVisits $visits")
            currentVisits = visits
        }
        if (currentTemp != temp) {
            sendCommandLocked("kata-set-param chosenMoveTemperature $temp")
            sendCommandLocked("kata-set-param chosenMoveTemperatureEarly $temp")
            sendCommandLocked("kata-set-param chosenMoveTemperatureOnlyBelowProb 1.0")
            sendCommandLocked("kata-set-param chosenMoveTemperatureHalflife 9999")
            currentTemp = temp
        }

        val isIncremental = currentBoardSize == boardSize &&
            moveHistory.size >= currentMoves.size &&
            currentMoves.indices.all { i ->
                val a = currentMoves[i]
                val b = moveHistory[i]
                a.x == b.x && a.y == b.y && a.color == b.color
            }

        val newMoves = if (!isIncremental) {
            sendCommandLocked("boardsize $boardSize")
            sendCommandLocked("clear_board")
            sendCommandLocked("komi $komi")
            currentBoardSize = boardSize
            currentMoves.clear()
            moveHistory
        } else {
            moveHistory.subList(currentMoves.size, moveHistory.size)
        }

        for (m in newMoves) {
            val mColor = if (m.color == "black") "B" else "W"
            val gtpPos = pointToGtp(m.x, m.y, boardSize)
            sendCommandLocked("play $mColor $gtpPos")
            currentMoves.add(m)
        }

        val aiColor = if (turn == "black") "B" else "W"
        val res = sendCommandLocked("genmove $aiColor")
        val durationMs = System.currentTimeMillis() - t0

        val pt = gtpToPoint(res, boardSize)
        if (pt != null) {
            currentMoves.add(MoveRecord(pt.first, pt.second, turn))
        }

        Log.i(TAG, "[$profile|t=$temp|${visits}v|${currentMoves.size}m] $res -> $pt in ${durationMs}ms (inc=$isIncremental)")

        JSONObject().apply {
            put("ok", true)
            if (pt != null) {
                put("move", JSONObject().apply {
                    put("x", pt.first)
                    put("y", pt.second)
                })
            } else {
                put("move", JSONObject.NULL)
            }
            put("gtpMove", res)
            put("profile", profile)
            put("visits", visits)
            put("temperature", temp)
            put("durationMs", durationMs)
        }
    }

    private fun pointToGtp(x: Int, y: Int, size: Int): String {
        if (x in 0 until GTP_COLS.length && y in 0 until size) {
            val col = GTP_COLS[x]
            val row = size - y
            return "$col$row"
        }
        return "pass"
    }

    private fun gtpToPoint(gtpStr: String, size: Int): Pair<Int, Int>? {
        val cleaned = gtpStr.trim().uppercase()
        if (cleaned.isEmpty() || cleaned == "PASS" || cleaned == "RESIGN") {
            return null
        }
        return try {
            val colIdx = GTP_COLS.indexOf(cleaned[0])
            val rowNum = cleaned.substring(1).toInt()
            val y = size - rowNum
            if (colIdx in 0 until size && y in 0 until size) {
                Pair(colIdx, y)
            } else {
                null
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to parse GTP coordinate '$gtpStr'", e)
            null
        }
    }

    private fun stopProcessLocked() {
        try {
            stdinWriter?.write("quit\n")
            stdinWriter?.flush()
        } catch (_: Exception) {
        }
        try {
            process?.destroy()
        } catch (_: Exception) {
        }
        process = null
        stdinWriter = null
        stdoutReader = null
        isReady = false
    }

    fun shutdown() {
        lock.withLock {
            stopProcessLocked()
        }
    }

    fun parseMovesJson(arr: JSONArray?): List<MoveRecord> {
        if (arr == null) return emptyList()
        val list = ArrayList<MoveRecord>(arr.length())
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            list.add(
                MoveRecord(
                    x = obj.optInt("x", -1),
                    y = obj.optInt("y", -1),
                    color = obj.optString("color", "black")
                )
            )
        }
        return list
    }
}
