package com.example.shop.theme

val Blue40 = Color(0xFF1144CC)
private val LightColors = lightColorScheme(primary = Blue40)

object Spacing {
    val small = 4.dp
    val large = 16.dp
}

@Composable
fun ShopTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = LightColors, content = content)
}
