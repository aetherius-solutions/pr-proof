package com.example.shop

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.example.shop.nav.ShopNavHost
import com.example.shop.theme.ShopTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { ShopTheme { ShopApp() } }
    }
}

@Composable
fun ShopApp() {
    val nav = rememberNavController()
    Scaffold(bottomBar = { ShopBottomBar() }) { ShopNavHost(nav) }
}

@Composable
fun ShopBottomBar() {
    NavigationBar { Text("bar") }
}
