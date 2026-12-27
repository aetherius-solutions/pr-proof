package com.example.shop
class OrdersTest { @get:Rule val rule = createComposeRule()
  @Test fun shows() { rule.setContent { OrdersScreen() } } }
