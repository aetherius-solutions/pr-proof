package com.example.proof

import android.app.Activity
import android.os.Bundle
import android.widget.TextView

class PriceActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(R.layout.activity_price)
        findViewById<TextView>(R.id.body).text = "Total: " + 300
    }
}
