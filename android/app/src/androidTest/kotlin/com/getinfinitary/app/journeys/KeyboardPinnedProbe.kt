package com.getinfinitary.app.journeys

import android.os.SystemClock
import android.util.Log
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.WindowInsets
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import com.getinfinitary.app.ProbeSwitch
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Throwaway: `KeyboardPinnedJourney`'s two steps that lost their keyboard, at stepped moments after Back, each once with
 * the app's second ask off and once with it on.
 */
abstract class KeyboardPinnedSweep : KeyboardJourney() {
    private fun say(line: String) { Log.i("KBPROBE", line) }

    private fun waitUp(want: Boolean, millis: Long): Long? {
        val from = SystemClock.uptimeMillis()
        while (SystemClock.uptimeMillis() - from < millis) {
            if (keyboardUp() == want) return SystemClock.uptimeMillis() - from
            SystemClock.sleep(25)
        }
        return null
    }

    private fun tapAt(x: Int, y: Int): Long {
        val down = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x.toFloat(), y.toFloat(), 0).apply { source = InputDevice.SOURCE_TOUCHSCREEN }
            instrumentation.uiAutomation.injectInputEvent(event, true)
            event.recycle()
        }
        return down
    }

    private fun backKey(): Long {
        val down = SystemClock.uptimeMillis()
        for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP))
            instrumentation.uiAutomation.injectInputEvent(KeyEvent(down, SystemClock.uptimeMillis(), action, KeyEvent.KEYCODE_BACK, 0), true)
        return down
    }

    protected fun sweep(side: Boolean, from: String, to: String, delays: LongProgression, rounds: Int) {
        launchFresh()
        join()
        home("empty-cards")
        val hero = home("hero-card").getString("title")
        cardTitle(hero)
        withANeighbour(hero)
        waitForShownBodyRevealed()
        val lost = mutableMapOf(false to 0, true to 0)
        val tries = mutableMapOf(false to 0, true to 0)
        var again = 0
        var uncovered = 0
        try {
            if (side) { turn(onItsSide = true); keepsCard(hero) }
            for (round in 1..rounds) for (delay in delays) for (fixed in listOf(false, true)) {
                ProbeSwitch.fixed = true
                SystemClock.sleep(1_500)
                revealForProbe("card-reply")
                press(from)
                checkNotNull(waitUp(true, 10_000)) { "the first keyboard never came up at round $round, $delay ms" }
                SystemClock.sleep(1_000)
                ProbeSwitch.fixed = fixed
                val asked = ProbeSwitch.asked
                val hid = backKey()
                SystemClock.sleep(maxOf(0, hid + delay - 60 - SystemClock.uptimeMillis()))
                val at = look()?.part(to)?.shown?.takeIf { !it.isEmpty }
                if (at == null) { say("$to out of sight at $delay"); SystemClock.sleep(2_000); continue }
                SystemClock.sleep(maxOf(0, hid + delay - SystemClock.uptimeMillis()))
                val tapped = tapAt(at.centerX(), at.centerY())
                SystemClock.sleep(3_000)
                val reads = (1..3).map { SystemClock.sleep(100); keyboardUp() }
                val up = reads.all { it }
                val second = ProbeSwitch.asked - asked
                val focused = look()?.part(to)?.focused
                tries[fixed] = tries[fixed]!! + 1
                if (!up) lost[fixed] = lost[fixed]!! + 1
                if (fixed && second > 0) again += 1
                if (fixed && !up) uncovered += 1
                say("TRY $to round $round delay $delay real ${tapped - hid} fix $fixed focused $focused asked again $second " + (if (up) "UP" else "LOST $reads"))
                if (!up) {
                    instrumentation.runOnMainSync {
                        val insets = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).first().window.insetsController!!
                        insets.hide(WindowInsets.Type.ime()); insets.show(WindowInsets.Type.ime())
                    }
                    say("   hide then show: " + (waitUp(true, 4_000)?.let { "up in $it" } ?: "still down"))
                    SystemClock.sleep(700)
                }
                if (keyboardUp()) { backKey(); waitUp(false, 5_000) }
            }
        } finally {
            ProbeSwitch.fixed = true
            upright()
            say("TOTAL $to: without the second ask ${lost[false]} lost of ${tries[false]}; with it ${lost[true]} lost of ${tries[true]}, asked again in $again")
        }
        assertEquals("tries that stayed without a keyboard with the second ask on", 0, uncovered)
    }
}

@RunWith(AndroidJUnit4::class)
class KeyboardReplySideA : KeyboardPinnedSweep() { @Test fun reply() = sweep(true, "message-input", "card-reply", 520L..920L step 20L, 3) }

@RunWith(AndroidJUnit4::class)
class KeyboardReplySideB : KeyboardPinnedSweep() { @Test fun reply() = sweep(true, "message-input", "card-reply", 530L..930L step 20L, 3) }

@RunWith(AndroidJUnit4::class)
class KeyboardBoxA : KeyboardPinnedSweep() { @Test fun box() = sweep(false, "card-reply", "message-input", 520L..920L step 20L, 3) }

@RunWith(AndroidJUnit4::class)
class KeyboardBoxB : KeyboardPinnedSweep() { @Test fun box() = sweep(false, "card-reply", "message-input", 530L..930L step 20L, 3) }

@RunWith(AndroidJUnit4::class)
class KeyboardReplyPhone : KeyboardPinnedSweep() { @Test fun reply() = sweep(false, "message-input", "card-reply", 560L..960L step 20L, 3) }

@RunWith(AndroidJUnit4::class)
class KeyboardBoxPhone : KeyboardPinnedSweep() { @Test fun box() = sweep(false, "card-reply", "message-input", 560L..960L step 20L, 3) }

@RunWith(AndroidJUnit4::class) class KeyboardPinnedAgain01 : KeyboardPinnedJourney()
@RunWith(AndroidJUnit4::class) class KeyboardPinnedAgain02 : KeyboardPinnedJourney()
@RunWith(AndroidJUnit4::class) class KeyboardPinnedAgain03 : KeyboardPinnedJourney()
@RunWith(AndroidJUnit4::class) class KeyboardPinnedAgain04 : KeyboardPinnedJourney()
@RunWith(AndroidJUnit4::class) class KeyboardPinnedAgain05 : KeyboardPinnedJourney()
@RunWith(AndroidJUnit4::class) class KeyboardPinnedAgain06 : KeyboardPinnedJourney()
@RunWith(AndroidJUnit4::class) class KeyboardPinnedAgain07 : KeyboardPinnedJourney()
@RunWith(AndroidJUnit4::class) class KeyboardPinnedAgain08 : KeyboardPinnedJourney()
@RunWith(AndroidJUnit4::class) class KeyboardPinnedAgain09 : KeyboardPinnedJourney()
@RunWith(AndroidJUnit4::class) class KeyboardPinnedAgain10 : KeyboardPinnedJourney()
@RunWith(AndroidJUnit4::class) class KeyboardPinnedAgain11 : KeyboardPinnedJourney()
@RunWith(AndroidJUnit4::class) class KeyboardPinnedAgain12 : KeyboardPinnedJourney()
@RunWith(AndroidJUnit4::class) class StylusAgain01 : StylusJourney()
@RunWith(AndroidJUnit4::class) class StylusAgain02 : StylusJourney()
@RunWith(AndroidJUnit4::class) class StylusAgain03 : StylusJourney()
@RunWith(AndroidJUnit4::class) class StylusAgain04 : StylusJourney()
@RunWith(AndroidJUnit4::class) class StylusAgain05 : StylusJourney()
@RunWith(AndroidJUnit4::class) class StylusAgain06 : StylusJourney()

/** The app closing each keyboard it raised for good, half a second after it came: the journey must say the keyboard is down. */
@RunWith(AndroidJUnit4::class) class KeyboardPinnedBroken : KeyboardPinnedJourney() {
    init { ProbeSwitch.closesAfter = 500; ProbeSwitch.fixed = false }
}
/** Each keyboard going down 0.1 s after it came, and the app's second ask bringing it back: read with the journey's old cue and its new one. */
@RunWith(AndroidJUnit4::class) class KeyboardPinnedGapOld : KeyboardPinnedJourney() { init { ProbeSwitch.fixed = false; ProbeSwitch.closesAfter = 100; ProbeSwitch.returnsAfter = 700; ProbeSwitch.oldCue = true } }
@RunWith(AndroidJUnit4::class) class KeyboardPinnedGap01 : KeyboardPinnedJourney() { init { ProbeSwitch.fixed = false; ProbeSwitch.closesAfter = 100; ProbeSwitch.returnsAfter = 700 } }
@RunWith(AndroidJUnit4::class) class KeyboardPinnedGap02 : KeyboardPinnedJourney() { init { ProbeSwitch.closesAfter = 100 } }
@RunWith(AndroidJUnit4::class) class KeyboardScrollingAgain01 : KeyboardScrollingJourney()
@RunWith(AndroidJUnit4::class) class KeyboardScrollingAgain02 : KeyboardScrollingJourney()
@RunWith(AndroidJUnit4::class) class KeyboardScrollingAgain03 : KeyboardScrollingJourney()
@RunWith(AndroidJUnit4::class) class KeyboardWaysOutAgain01 : KeyboardWaysOutJourney()
@RunWith(AndroidJUnit4::class) class KeyboardWaysOutAgain02 : KeyboardWaysOutJourney()
@RunWith(AndroidJUnit4::class) class KeyboardWaysOutAgain03 : KeyboardWaysOutJourney()
