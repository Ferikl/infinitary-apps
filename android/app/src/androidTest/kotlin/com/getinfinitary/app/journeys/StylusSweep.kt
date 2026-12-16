package com.getinfinitary.app.journeys

import android.app.Instrumentation
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.ComposeTimeoutException
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import java.io.File
import com.getinfinitary.app.MainActivity
import com.getinfinitary.app.ProbeSwitch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `stylus` part (scripts/android-test-plan.ts), what the iPad's Apple Pencil checks do for the goal that gives Android
 * a stylus's message box (docs/android.md, "The message box and the Conversation"): a stylus held over the window moves
 * Home's message box to the top of its column, Move the message box for a stylus shows in Appearance once a stylus was
 * seen and starts on, a stylus stroke on the message box, a card's reply and a task's steer box takes the field for
 * handwriting, a finger on the message box puts it back at the foot, and the switch turned off keeps it there.
 *
 * Fixture: the sample's photo card and its started newsletter task, with no computer joined, on the tablet shape's
 * emulator in its wide pose. The stylus is injected through the system's input path as a stylus sends it. Completion: the
 * message box's and the card's frames and each field's focus, read from the app's semantics.
 */
abstract class StylusSweep {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private val instrumentation: Instrumentation = InstrumentationRegistry.getInstrumentation()
    private val photo = hasTestTag("card-sample-photo")

    private fun say(line: String) { android.util.Log.i("KBPROBE", line) }

    /** Lets the app run for `millis` of real time, its compose clock advancing with it. */
    private fun watch(millis: Long) { runCatching { compose.waitUntil(millis) { false } } }

    private fun text(matcher: SemanticsMatcher): String? =
        compose.onNode(matcher, useUnmergedTree = true).fetchSemanticsNode().config.getOrElseNullable(SemanticsProperties.EditableText) { null }?.text

    /** Throwaway: the reply stroked for handwriting at stepped moments after Ctrl+Shift+K, the second ask off and on. */
    protected fun strokes(delays: LongProgression, rounds: Int) {
        compose.onNodeWithTag("open-sample").performClick()
        waitFor("the sample's photo card") { exists(photo) }
        hover(window().center.x, window().center.y)
        waitFor("a stylus moves the message box above the card") { boxTop() < cardTop() }
        val reply = hasTestTag("card-reply") and hasAnyAncestor(photo)
        val lost = mutableMapOf(false to 0, true to 0)
        val tries = mutableMapOf(false to 0, true to 0)
        var again = 0
        var skipped = 0
        try {
            for (round in 1..rounds) for (delay in delays) for (fixed in listOf(false, true)) {
                ProbeSwitch.fixed = true
                watch(500)
                putDown("before the try")
                stroke(bounds(hasTestTag("message-input")))
                waitFor("the keyboard for the message box, round $round, $delay ms") { keyboardShown() }
                watch(1_000)
                if (!compose.activity.hasWindowFocus()) { say("the keyboard's own window has the keys; skipped"); skipped += 1; continue }
                compose.onNode(reply).performScrollTo()
                ProbeSwitch.fixed = fixed
                val asked = ProbeSwitch.asked
                val before = text(reply)
                val down = SystemClock.uptimeMillis()
                compose.runOnUiThread { compose.activity.window.insetsController!!.hide(android.view.WindowInsets.Type.ime()) }
                watch(250)
                val at = bounds(reply)
                SystemClock.sleep(maxOf(0, down + delay - SystemClock.uptimeMillis()))
                val stroked = SystemClock.uptimeMillis()
                stroke(at)
                watch(3_000)
                val up = (1..3).map { watch(100); keyboardShown() }.all { it }
                val second = ProbeSwitch.asked - asked
                tries[fixed] = tries[fixed]!! + 1
                if (!up) lost[fixed] = lost[fixed]!! + 1
                if (fixed && second > 0) again += 1
                say("TRY stylus round $round delay $delay real ${stroked - down} fix $fixed focused ${focused(reply)} asked again $second " + (if (up) "UP" else "LOST") + " wrote ${(text(reply)?.length ?: 0) - (before?.length ?: 0)}")
                if (!up) {
                    compose.runOnUiThread { val insets = compose.activity.window.insetsController!!; insets.hide(android.view.WindowInsets.Type.ime()); insets.show(android.view.WindowInsets.Type.ime()) }
                    watch(2_000)
                    say("   hide then show: up ${keyboardShown()}")
                }
                putDown("after the try")
            }
        } finally {
            ProbeSwitch.fixed = true
            say("TOTAL stylus: without the second ask ${lost[false]} lost of ${tries[false]}; with it ${lost[true]} lost of ${tries[true]}, asked again in $again; skipped $skipped")
        }
        assertEquals("strokes that stayed without a keyboard with the second ask on", 0, lost[true])
    }

    /** Closes the keyboard, and any window of the keyboard app's own that holds the keys, so the next try starts as the last did. */
    private fun putDown(why: String) {
        compose.runOnUiThread { compose.activity.window.insetsController!!.hide(android.view.WindowInsets.Type.ime()) }
        watch(800)
        var tries = 0
        while (!compose.activity.hasWindowFocus() && tries < 5) { UiDevice.getInstance(instrumentation).pressBack(); watch(1_000); tries += 1 }
        if (tries > 0) say("closed the keyboard's own window in $tries, $why")
        waitFor("the keyboard down $why") { !keyboardShown() && compose.activity.hasWindowFocus() }
    }

    private fun openAppearance() {
        key(KeyEvent.KEYCODE_COMMA, KeyEvent.META_CTRL_ON)
        waitFor("Settings' Appearance row") { exists(hasTestTag("settings-appearance")) }
        compose.onNodeWithTag("settings-appearance").performClick()
    }

    /** Whether Appearance shows the stylus switch, read by opening it and closing Settings again. */
    private fun switchShown(): Boolean {
        openAppearance()
        waitFor("Appearance") { exists(hasTestTag("phone-theme")) }
        val shown = exists(hasTestTag("phone-stylus-top"))
        closeSettings()
        return shown
    }

    private fun closeSettings() {
        key(KeyEvent.KEYCODE_ESCAPE)
        key(KeyEvent.KEYCODE_ESCAPE)
        waitFor("Settings to close") { !exists(hasTestTag("settings-sheet")) }
        // The sheet's window leaves a moment after its content does; a key sent before the workspace's window takes focus
        // back goes to the leaving sheet and is lost.
        waitFor("the workspace's window to hold focus again") { compose.runOnUiThread { compose.activity.hasWindowFocus() } }
    }

    private fun toggled(): Boolean? = runCatching<Boolean?> {
        val key: SemanticsPropertyKey<ToggleableState> = SemanticsProperties.ToggleableState
        val state: ToggleableState? = compose.onNodeWithTag("phone-stylus-top").fetchSemanticsNode().config.getOrElseNullable(key) { null }
        state?.let { it == ToggleableState.On }
    }.getOrNull()

    /**
     * While the keyboard's handwriting session lasts, its ink window over the screen takes every stylus stroke, so a stroke
     * on another field reaches the app only once the session ends. Ctrl+Shift+K puts the keyboard down and ends it, as a
     * pause in writing does.
     */
    private fun endWriting() {
        waitFor("the keyboard comes up for the handwriting") { keyboardShown() }
        key(KeyEvent.KEYCODE_K, KeyEvent.META_CTRL_ON or KeyEvent.META_SHIFT_ON)
        waitFor("Ctrl+Shift+K puts the keyboard and its handwriting down") { !keyboardShown() }
    }

    private fun keyboardShown(): Boolean = compose.runOnUiThread {
        compose.activity.window.decorView.rootWindowInsets?.let {
            WindowInsetsCompat.toWindowInsetsCompat(it).isVisible(WindowInsetsCompat.Type.ime())
        } == true
    }

    private fun boxTop(): Float = bounds(hasTestTag("message-input")).top

    private fun cardTop(): Float = bounds(photo).top

    private fun window(): Rect = compose.onAllNodes(SemanticsMatcher("the root") { it.parent == null }).fetchSemanticsNodes().first().boundsInWindow

    private fun bounds(matcher: SemanticsMatcher): Rect = compose.onNode(matcher, useUnmergedTree = true).fetchSemanticsNode().boundsInWindow

    private fun focused(matcher: SemanticsMatcher): Boolean = runCatching {
        compose.onAllNodes(matcher and SemanticsMatcher.expectValue(SemanticsProperties.Focused, true), useUnmergedTree = true)
            .fetchSemanticsNodes().isNotEmpty()
    }.getOrDefault(false)

    private fun exists(matcher: SemanticsMatcher): Boolean =
        compose.onAllNodes(matcher, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /** Where the window's top left corner sits on the screen, which injected events are placed against. */
    private fun origin(): Pair<Float, Float> {
        val at = IntArray(2)
        instrumentation.runOnMainSync { compose.activity.window.decorView.getLocationOnScreen(at) }
        return at[0].toFloat() to at[1].toFloat()
    }

    /** A stylus held just above the screen at a point of the window, entering and moving as a pen does. */
    private fun hover(x: Float, y: Float) {
        val (left, top) = origin()
        val start = SystemClock.uptimeMillis()
        for ((index, action) in listOf(MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE, MotionEvent.ACTION_HOVER_EXIT).withIndex()) {
            inject(stylusEvent(start, start + index * 16L, action, left + x + index * 4, top + y))
        }
        compose.waitForIdle()
    }

    /** A stylus stroke across the left half of a field, past the slop that starts handwriting. */
    private fun stroke(field: Rect) {
        val (left, top) = origin()
        val y = top + field.center.y
        val from = left + field.left + field.width * 0.2f
        val start = SystemClock.uptimeMillis()
        inject(stylusEvent(start, start, MotionEvent.ACTION_DOWN, from, y))
        for (step in 1..STROKE_STEPS) {
            inject(stylusEvent(start, start + step * 16L, MotionEvent.ACTION_MOVE, from + step * field.width * 0.3f / STROKE_STEPS, y))
        }
        inject(stylusEvent(start, start + (STROKE_STEPS + 1) * 16L, MotionEvent.ACTION_UP, from + field.width * 0.3f, y))
        compose.waitForIdle()
    }

    private fun stylusEvent(down: Long, at: Long, action: Int, x: Float, y: Float): MotionEvent {
        val properties = arrayOf(MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_STYLUS })
        val coords = arrayOf(MotionEvent.PointerCoords().apply { this.x = x; this.y = y; pressure = if (action == MotionEvent.ACTION_UP) 0f else 1f; size = 1f })
        return MotionEvent.obtain(down, at, action, 1, properties, coords, 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_STYLUS, 0)
    }

    private fun inject(event: MotionEvent) {
        try {
            assertTrue("The system took the stylus event $event", instrumentation.uiAutomation.injectInputEvent(event, true))
        } finally {
            event.recycle()
        }
    }

    /** One key pressed on a hardware keyboard, through the system's input path to the focused window. */
    private fun key(code: Int, meta: Int = 0) {
        val now = SystemClock.uptimeMillis()
        instrumentation.sendKeySync(KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0, meta))
        instrumentation.sendKeySync(KeyEvent(now, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0, meta))
        compose.waitForIdle()
    }

    private fun picture(name: String) {
        val directory = File(instrumentation.targetContext.getExternalFilesDir(null), "journey-pictures").apply { mkdirs() }
        UiDevice.getInstance(instrumentation).takeScreenshot(File(directory, "$name.png"))
    }

    private fun waitFor(why: String, timeout: Long = WAIT_MS, fact: () -> Boolean) {
        try {
            compose.waitUntil(timeout) { runCatching(fact).getOrDefault(false) }
        } catch (_: ComposeTimeoutException) {
            throw AssertionError("Timed out waiting for $why")
        }
    }

    private companion object {
        const val WAIT_MS = 15_000L
        /** Longer than the box's move takes to show, so a box that would move has moved. */
        const val STILL_MS = 2_000L
        const val STROKE_STEPS = 8
    }
}

@RunWith(AndroidJUnit4::class) class StylusSweepA : StylusSweep() { @Test fun strokes() = strokes(640L..960L step 20L, 4) }
@RunWith(AndroidJUnit4::class) class StylusSweepB : StylusSweep() { @Test fun strokes() = strokes(650L..970L step 20L, 4) }
