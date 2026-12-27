package com.example.shop.nav

import com.example.shop.ui.CartScreen
import com.example.shop.ui.CheckoutScreen
import com.example.shop.ui.FilterSheet
import com.example.shop.ui.HelpScreen
import com.example.shop.ui.HomeRoute
import com.example.shop.ui.LoginScreen
import com.example.shop.ui.OrdersScreen
import com.example.shop.ui.ProductScreen
import com.example.shop.ui.ProfileScreen
import com.example.shop.ui.SearchScreen

sealed class Screen(val route: String) {
    data object Home : Screen("home")
    data object Cart : Screen("cart")
    data object Product : Screen("product/{id}")
}

@Serializable data object Profile
@Serializable data class Orders(val filter: String)

@Composable
fun ShopNavHost(nav: NavHostController) {
    NavHost(navController = nav, startDestination = Screen.Home.route) {
        composable(Screen.Home.route) {
            HomeRoute(onProduct = { id -> nav.navigate("product/$id") }, onCart = { nav.navigate(Screen.Cart.route) })
        }
        composable(Screen.Cart.route) {
            CartScreen(onCheckout = { nav.navigate("checkout") })
        }
        composable(
            route = Screen.Product.route,
            deepLinks = listOf(navDeepLink { uriPattern = "shop://product/{id}" }),
        ) { entry ->
            ProductScreen(id = entry.arguments?.getString("id"))
        }
        composable("checkout") { CheckoutScreen() }
        composable("login") { LoginScreen() }
        composable("search") { SearchScreen() }
        composable("help") { HelpScreen() }
        composable<Profile> { ProfileScreen() }
        composable<Orders> { OrdersScreen() }
        dialog("filter") { FilterSheet() }
    }
}
