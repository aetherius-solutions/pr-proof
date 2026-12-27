package com.example.proof

import android.app.Activity
import android.os.Bundle
import android.widget.TextView

class OrderActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(R.layout.activity_order)
        findViewById<TextView>(R.id.body).text = "Items: " + count("3")
    }

    private fun count(s: String) = s.toInt()
}
