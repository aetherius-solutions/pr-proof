package com.example.proof

import android.app.Activity
import android.os.Bundle
import android.widget.TextView

class SecretActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(R.layout.activity_secret)
        findViewById<TextView>(R.id.body).text = "Hidden"
    }
}
