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
     * Queues 24 kHz mono PCM16 for gapless playback. Main thread only. [onStarted] runs once on
     * the main thread, possibly before this returns, with the silent lead-in (ms) placed before
     * the audio, or 0 when the audio was dropped or could not play. It does not run after [release].
     */
    fun play(pcm24k: ByteArray, onStarted: (leadInMs: Long) -> Unit = {})
    /** Barge-in: drops queued and buffered audio at once. Main thread only. */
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
    private var released = false
    private val main = Handler(Looper.getMainLooper())
    private val playback = RoutedPlayback(
        begin = { session.begin() },
        awaitRoute = { onReady -> session.awaitRoute(main, onReady)::cancel },
        open = {
            val engine = PlaybackEngine(AudioTrackSink(), outputMeter).also { it.start() }
            object : PcmPlayer {
                override fun enqueue(pcm: ByteArray) = engine.enqueue(pcm)
                override fun flush() = engine.flush()
                override fun stop() = engine.stop()
            }
        },
    )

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

    override fun play(pcm24k: ByteArray, onStarted: (Long) -> Unit) = playback.play(pcm24k, onStarted)

    override fun flush() = playback.flush()

    override fun inputLevel(): Float = inputMeter.level()
    override fun outputLevel(): Float = outputMeter.level()

    @Synchronized
    override fun release() {
        if (released) return
        released = true
        playback.release()
        capture?.stop()
        capture = null
        runCatching { session.end() }
    }
}

internal interface PcmPlayer {
    fun enqueue(pcm: ByteArray)
    fun flush()
    fun stop()
}

/**
 * Holds audio until the output route is live after [begin], then plays it behind a silent
 * lead-in so the first words are not clipped. Main thread only; callbacks run outside any lock.
 */
internal class RoutedPlayback(
    private val begin: () -> Unit,
    /** Starts a route wait that calls back later; returns its cancel. */
    private val awaitRoute: (onReady: () -> Unit) -> () -> Unit,
    private val open: () -> PcmPlayer,
    private val leadInMs: Long = LEAD_IN_MS,
) {
    private var player: PcmPlayer? = null
    private var wait: Any? = null
    private var cancelWait: (() -> Unit)? = null
    private var released = false
    private val queued = ArrayList<Pair<ByteArray, (Long) -> Unit>>()

    fun play(pcm: ByteArray, onStarted: (Long) -> Unit) {
        if (released) return
        player?.let {
            it.enqueue(pcm)
            onStarted(0)
            return
        }
        queued += pcm to onStarted
        if (wait != null) return
        try {
            begin()
        } catch (e: Exception) {
            drain(null)
            return
        }
        val token = Any()
        wait = token
        val cancel = try {
            awaitRoute { if (wait === token) start() }
        } catch (e: Exception) {
            null
        }
        when {
            wait !== token -> Unit
            cancel == null -> start()
            else -> cancelWait = cancel
        }
    }

    /** Drops what is queued or playing. Dropped entries still get their callback, with 0. */
    fun flush() {
        player?.flush()
        drain(null)
    }

    fun release() {
        released = true
        cancelWait?.invoke()
        cancelWait = null
        wait = null
        queued.clear()
        player?.stop()
        player = null
    }

    private fun start() {
        wait = null
        cancelWait = null
        // A barge-in emptied the queue: the next play waits again and gets the lead-in.
        if (released || queued.isEmpty()) return
        val p = try {
            open()
        } catch (e: Exception) {
            null
        }
        player = p
        drain(p)
    }

    private fun drain(p: PcmPlayer?) {
        if (queued.isEmpty()) return
        val entries = queued.toList()
        queued.clear()
        if (p != null) {
            p.enqueue(Pcm.silence24k(leadInMs))
            entries.forEach { (pcm, _) -> p.enqueue(pcm) }
        }
        entries.forEachIndexed { i, (_, cb) ->
            if (released) return
            cb(if (i == 0 && p != null) leadInMs else 0)
        }
    }

    companion object {
        const val LEAD_IN_MS = 300L
    }
}
