package com.example.proof

import android.app.Activity
import android.os.Bundle
import android.widget.TextView

class HelpActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(R.layout.activity_help)
        findViewById<TextView>(R.id.body).text = "Call us"
    }
}
