package com.saferoute.shield

import android.content.Context
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import com.saferoute.liveaudio.AndroidAudioSession
import com.saferoute.liveaudio.AudioRecordSource
import com.saferoute.liveaudio.AudioTrackSink
import com.saferoute.liveaudio.CaptureEngine
import com.saferoute.liveaudio.LevelMeter
import com.saferoute.liveaudio.PlaybackEngine
import com.saferoute.liveaudio.Pcm

/** Mic and speaker for one companion session. Capture and playback run on their own threads. */
interface CompanionAudio {
    /** Starts 16 kHz capture; chunks are base64 PCM on the capture thread. False when the mic cannot open. */
    fun startCapture(onChunk: (String) -> Unit): Boolean
    fun stopCapture()
    /**
     * Queues 24 kHz mono PCM16 for gapless playback. [onStarted] gets the silent lead-in
     * (ms) placed before the audio, on the main thread, once playback is running.
     */
    fun play(pcm24k: ByteArray, onStarted: (leadInMs: Long) -> Unit = {})
    /** Barge-in: drops queued and buffered audio at once. */
    fun flush()
    fun inputLevel(): Float
    fun outputLevel(): Float
    fun release()
}

/** Audio focus as the session sees it. */
enum class FocusEvent { LOST, LOST_TRANSIENT, GAINED }

fun focusEventOf(change: Int): FocusEvent? = when (change) {
    AudioManager.AUDIOFOCUS_LOSS -> FocusEvent.LOST
    AudioManager.AUDIOFOCUS_LOSS_TRANSIENT, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> FocusEvent.LOST_TRANSIENT
    AudioManager.AUDIOFOCUS_GAIN, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT -> FocusEvent.GAINED
    else -> null
}

class CompanionAudioEngine(
    context: Context,
    onFocus: (FocusEvent) -> Unit,
) : CompanionAudio {
    private val inputMeter = LevelMeter()
    private val outputMeter = LevelMeter()
    private val session = AndroidAudioSession(context.applicationContext, true) { change -> focusEventOf(change)?.let(onFocus) }
    private var capture: CaptureEngine? = null
    private var playback: PlaybackEngine? = null
    private var released = false
    private val main = Handler(Looper.getMainLooper())
    private var waiting: AndroidAudioSession.RouteWait? = null
    private val queued = ArrayList<Pair<ByteArray, (Long) -> Unit>>()

    @Synchronized
    override fun startCapture(onChunk: (String) -> Unit): Boolean {
        if (released) return false
        if (capture?.isRunning == true) return true
        return try {
            session.begin()
            capture = CaptureEngine(AudioRecordSource(), inputMeter, onChunk).also { it.start() }
            true
        } catch (e: Exception) {
            capture = null
            false
        }
    }

    @Synchronized
    override fun stopCapture() {
        capture?.stop()
        capture = null
    }

    override fun play(pcm24k: ByteArray, onStarted: (Long) -> Unit) {
        val engine = synchronized(this) {
            if (released) return
            playback?.let { return@synchronized it }
            if (waiting != null) {
                queued += pcm24k to onStarted
                return
            }
            try {
                session.begin()
            } catch (e: Exception) {
                return
            }
            queued += pcm24k to onStarted
            val wait = session.awaitRoute(main) { startPlayback() }
            if (playback == null) waiting = wait
            return
        }
        engine.enqueue(pcm24k)
        onStarted(0)
    }

    private fun startPlayback() {
        val started = ArrayList<Pair<ByteArray, (Long) -> Unit>>()
        val engine = synchronized(this) {
            waiting = null
            if (released) return
            started += queued
            queued.clear()
            try {
                PlaybackEngine(AudioTrackSink(), outputMeter).also {
                    it.start()
                    playback = it
                }
            } catch (e: Exception) {
                null
            }
        }
        started.forEachIndexed { i, (pcm, cb) ->
            if (engine != null) {
                if (i == 0) engine.enqueue(Pcm.silence24k(LEAD_IN_MS))
                engine.enqueue(pcm)
            }
            cb(if (i == 0 && engine != null) LEAD_IN_MS else 0)
        }
    }

    override fun flush() {
        playback?.flush()
    }

    override fun inputLevel(): Float = inputMeter.level()
    override fun outputLevel(): Float = outputMeter.level()

    @Synchronized
    override fun release() {
        if (released) return
        released = true
        waiting?.cancel()
        waiting = null
        queued.clear()
        capture?.stop()
        capture = null
        playback?.stop()
        playback = null
        runCatching { session.end() }
    }

    private companion object {
        const val LEAD_IN_MS = 300L
    }
}
