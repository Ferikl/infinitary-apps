package com.getinfinitary.app

import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.PlatformTextInputInterceptor
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.platform.PlatformTextInputSession
import androidx.core.view.SoftwareKeyboardControllerCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * How long after a field asked for the keyboard the app looks whether it is up. A keyboard that comes shows within about
 * 0.2 s on the small phone's emulator and 0.6 s on the tablet's; asking again while a slower one is still on its way only
 * brings it up.
 */
private const val ASKED_AGAIN_MS = 700L

/** The software keyboard as a window's view reaches it. */
internal interface SoftKeyboard {
    fun up(view: View): Boolean
    fun hide(view: View)
    fun show(view: View)
}

private object SystemSoftKeyboard : SoftKeyboard {
    override fun up(view: View) = ViewCompat.getRootWindowInsets(view)?.isVisible(WindowInsetsCompat.Type.ime()) == true
    override fun hide(view: View) = SoftwareKeyboardControllerCompat(view).hide()
    override fun show(view: View) = SoftwareKeyboardControllerCompat(view).show()
}

/**
 * Brings up the keyboard a text field under `content`, in this window or one it opens, asked for and Android lost
 * (INF-14080). Android 16 removes a closed keyboard's surface half a second after it closed, and a field that takes the
 * focus about a quarter of a second after that can start the keyboard's input with the keyboard never drawn. Android then
 * holds the ask as granted, so another tap or another show changes nothing; only a hide lets the next show through.
 *
 * Moving the focus off the closing field later or sooner does not prevent it, and a field that kept the focus gets its
 * keyboard every time, so each field's input is watched from its start and no later tap on it is.
 *
 * A field that asks sooner after the removal can have its window's insets report the keyboard up for a moment, from the
 * control of the removed surface the window still holds, and down again with no keyboard drawn (INF-14149). So only the
 * keyboard as it stands when the wait is over counts, never one seen up before that.
 */
@Composable
internal fun KeyboardComesUp(keyboard: SoftKeyboard = SystemSoftKeyboard, content: @Composable () -> Unit) =
    InterceptPlatformTextInput(remember(keyboard) { AsksAgain(keyboard) }, content)

/** Looks at each field's keyboard once, `ASKED_AGAIN_MS` after it asked, unless the field let go of its input before. */
private class AsksAgain(private val keyboard: SoftKeyboard) : PlatformTextInputInterceptor {
    override suspend fun interceptStartInputMethod(request: PlatformTextInputMethodRequest, nextHandler: PlatformTextInputSession): Nothing = coroutineScope {
        if (ProbeSwitch.closesAfter >= 0) launch {
            while (!keyboard.up(nextHandler.view)) delay(16)
            delay(ProbeSwitch.closesAfter)
            android.util.Log.i("KBPROBE", "the break closes the keyboard")
            keyboard.hide(nextHandler.view)
            if (ProbeSwitch.returnsAfter >= 0) {
                delay(ProbeSwitch.returnsAfter)
                android.util.Log.i("KBPROBE", "the keyboard comes back")
                keyboard.hide(nextHandler.view)
                keyboard.show(nextHandler.view)
            }
        }
        launch {
            val seen = nextHandler.view
            val from = android.os.SystemClock.uptimeMillis()
            var last = ""
            while (android.os.SystemClock.uptimeMillis() - from < 2_500) {
                val insets = ViewCompat.getRootWindowInsets(seen)
                val now = "${insets?.isVisible(WindowInsetsCompat.Type.ime())} ${insets?.getInsets(WindowInsetsCompat.Type.ime())?.bottom}"
                if (now != last) { android.util.Log.i("KBPROBE", "SEE ${android.os.SystemClock.uptimeMillis() - from} $now"); last = now }
                delay(16)
            }
        }
        launch {
            delay(ASKED_AGAIN_MS)
            val view = nextHandler.view
            if (!keyboard.up(view) && view.hasWindowFocus()) android.util.Log.i("KBPROBE", "down when the wait was over; asks again ${ProbeSwitch.fixed}")
            if (ProbeSwitch.forced) android.util.Log.i("KBPROBE", "forced: hides and shows with the keyboard up ${keyboard.up(view)}")
            if ((!keyboard.up(view) || ProbeSwitch.forced) && view.hasWindowFocus() && ProbeSwitch.fixed) {
                ProbeSwitch.asked += 1
                keyboard.hide(view)
                if (ProbeSwitch.forced) kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { Thread.sleep(60) }
                keyboard.show(view)
            }
            ProbeSwitch.looks += 1
        }
        nextHandler.startInputMethod(request)
    }
}

object ProbeSwitch { @Volatile var forced = false; @Volatile var looks = 0; @Volatile var fixed = true; @Volatile var asked = 0; @Volatile var closesAfter = -1L; @Volatile var oldCue = false; @Volatile var returnsAfter = -1L }
