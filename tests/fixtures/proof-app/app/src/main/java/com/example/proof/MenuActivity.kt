package com.example.proof

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.view.View

class MenuActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(R.layout.activity_menu)
        findViewById<View>(R.id.open_price).setOnClickListener { startActivity(Intent(this, PriceActivity::class.java)) }
        findViewById<View>(R.id.open_help).setOnClickListener { startActivity(Intent(this, HelpActivity::class.java)) }
        findViewById<View>(R.id.open_order).setOnClickListener { startActivity(Intent(this, OrderActivity::class.java)) }
        findViewById<View>(R.id.open_secret).setOnClickListener { startActivity(Intent(this, SecretActivity::class.java)) }
    }
}
