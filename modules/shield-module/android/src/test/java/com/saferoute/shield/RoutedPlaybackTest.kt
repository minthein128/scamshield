package com.saferoute.shield

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RoutedPlaybackTest {

    private class FakePlayer : PcmPlayer {
        val chunks = ArrayList<ByteArray>()
        var flushes = 0
        var stopped = false
        override fun enqueue(pcm: ByteArray) { chunks += pcm }
        override fun flush() {
            flushes++
            chunks.clear()
        }
        override fun stop() { stopped = true }
    }

    private var beginFails = false
    private var awaitFails = false
    private var readySync = false
    private var openFails = false
    private var begins = 0
    private var waits = 0
    private var cancels = 0
    private var opens = 0
    private var ready: (() -> Unit)? = null
    private val player = FakePlayer()
    private val started = ArrayList<Pair<String, Long>>()

    private val routed = RoutedPlayback(
        begin = {
            begins++
            if (beginFails) throw IllegalStateException("no focus")
        },
        awaitRoute = { onReady ->
            waits++
            if (awaitFails) throw SecurityException("receiver")
            if (readySync) onReady() else ready = onReady
            val cancel: () -> Unit = { cancels++ }
            cancel
        },
        open = {
            opens++
            if (openFails) throw IllegalStateException("no track")
            player
        },
        leadInMs = 300,
    )

    private fun play(name: String, bytes: Int = 4) =
        routed.play(ByteArray(bytes) { 1 }) { lead -> started += name to lead }

    private fun routeReady() {
        val r = ready!!
        ready = null
        r()
    }

    private fun leadIn() = 24_000 * 300 / 1000 * 2

    @Test
    fun holdsAudioUntilTheRouteIsLiveThenPlaysItBehindTheLeadIn() {
        play("warning")
        assertTrue(started.isEmpty())
        assertEquals(0, opens)
        routeReady()
        assertEquals(listOf("warning" to 300L), started)
        assertEquals(listOf(leadIn(), 4), player.chunks.map { it.size })
    }

    @Test
    fun liveChunksDuringTheWaitQueueInOrderAndOnlyTheFirstGetsTheLeadIn() {
        play("a", 2)
        play("b", 4)
        play("c", 6)
        assertEquals(1, waits)
        routeReady()
        assertEquals(listOf(leadIn(), 2, 4, 6), player.chunks.map { it.size })
        assertEquals(listOf("a" to 300L, "b" to 0L, "c" to 0L), started)
        play("d", 8)
        assertEquals(8, player.chunks.last().size)
        assertEquals("d" to 0L, started.last())
        assertEquals(1, opens)
    }

    @Test
    fun aFailedBeginStillCallsBackSoTheCompanionMovesOn() {
        beginFails = true
        play("warning")
        assertEquals(listOf("warning" to 0L), started)
        assertEquals(0, waits)
        beginFails = false
        play("next")
        assertEquals(1, waits)
    }

    @Test
    fun aFailedRouteWaitStartsPlaybackAtOnce() {
        awaitFails = true
        play("warning")
        assertEquals(listOf("warning" to 300L), started)
        assertEquals(1, opens)
    }

    @Test
    fun aRouteThatIsReadyAtOnceStartsOnceWithoutReentrancyTrouble() {
        readySync = true
        play("warning")
        assertEquals(listOf("warning" to 300L), started)
        play("next")
        assertEquals(1, opens)
        assertEquals(2, started.size)
    }

    @Test
    fun aSyncReadyRouteWithAFailedOpenLeavesNoStrandedWait() {
        readySync = true
        openFails = true
        play("warning")
        assertEquals(listOf("warning" to 0L), started)
        openFails = false
        play("next")
        assertEquals(2, waits)
        assertEquals("next" to 300L, started.last())
        assertEquals(2, opens)
    }

    @Test
    fun aFailedOpenStillCallsBackAndTheNextPlayTriesAgain() {
        openFails = true
        play("warning")
        routeReady()
        assertEquals(listOf("warning" to 0L), started)
        openFails = false
        play("next")
        routeReady()
        assertEquals("next" to 300L, started.last())
        assertEquals(2, opens)
    }

    @Test
    fun bargeInDuringTheWaitDropsQueuedAudioButStillCallsBack() {
        play("warning")
        play("live")
        routed.flush()
        assertEquals(listOf("warning" to 0L, "live" to 0L), started)
        routeReady()
        assertEquals(0, opens)
        play("after")
        routeReady()
        assertEquals(listOf(leadIn(), 4), player.chunks.map { it.size })
        assertEquals("after" to 300L, started.last())
    }

    @Test
    fun releaseDuringTheWaitCancelsItAndNeverPlays() {
        play("warning")
        val late = ready!!
        routed.release()
        assertEquals(1, cancels)
        late()
        play("after")
        assertEquals(0, opens)
        assertTrue(started.isEmpty())
    }

    @Test
    fun releaseStopsThePlayer() {
        play("warning")
        routeReady()
        routed.release()
        assertTrue(player.stopped)
    }
}
