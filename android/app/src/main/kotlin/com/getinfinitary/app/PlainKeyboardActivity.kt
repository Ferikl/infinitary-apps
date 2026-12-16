package com.getinfinitary.app

import android.app.Activity
import android.os.Bundle
import android.text.InputType
import android.view.WindowInsets
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout

/** Throwaway, for the keyboard probe only. */
class PlainKeyboardActivity : Activity() {
    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val rest = LinearLayout(this).apply { isFocusable = true; isFocusableInTouchMode = true; minimumHeight = 80 }
        val field = EditText(this).apply { id = FIELD; inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT }
        val hide = Button(this).apply {
            id = HIDE; text = "Hide"; isAllCaps = false
            setOnClickListener {
                val down = { window.insetsController!!.hide(WindowInsets.Type.ime()) }
                when (way) {
                    "hide then focus" -> { down(); rest.requestFocus() }
                    "hide, focus 400 ms later" -> { down(); postDelayed({ rest.requestFocus() }, 400) }
                    "hide only" -> down()
                    "focus then hide" -> { rest.requestFocus(); down() }
                }
            }
        }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(40, 200, 40, 40)
            addView(rest); addView(field); addView(hide)
        })
        rest.requestFocus()
    }
    companion object { var way = "hide then focus"; const val FIELD = 0x7101; const val HIDE = 0x7102 }
}
