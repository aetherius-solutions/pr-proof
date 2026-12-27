package com.example.shop.ui

import com.example.shop.data.Product
import com.example.shop.data.formatPrice

@Composable
fun ProductRow(product: Product) {
    Row { Text(product.name); PriceTag(product.cents) }
}

@Composable
fun PriceTag(cents: Int) {
    Text(formatPrice(cents))
}

@Composable
fun ShopButton(text: String, onClick: () -> Unit) {
    Button(onClick) { Text(text) }
}
