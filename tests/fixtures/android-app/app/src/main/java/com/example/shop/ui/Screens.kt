package com.example.shop.ui

import com.example.shop.R
import com.example.shop.data.HomeViewModel
import com.example.shop.data.formatPrice
import com.example.shop.theme.Spacing

@Composable
fun HomeRoute(onProduct: (String) -> Unit, onCart: () -> Unit, viewModel: HomeViewModel = hiltViewModel()) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    HomeScreen(state, onProduct)
}

@Composable
fun HomeScreen(state: HomeUiState, onProduct: (String) -> Unit) {
    LazyColumn { items(state.products) { ProductRow(it) } }
}

@Composable
fun CartScreen(onCheckout: () -> Unit) {
    Column {
        PriceTag(300)
        ShopButton("Check out", onCheckout)
    }
}

@Composable
fun ProductScreen(id: String?) {
    Column(Modifier.padding(Spacing.large)) {
        Image(painterResource(R.drawable.hero), null)
        PriceTag(100)
        ShopButton("Buy") {}
    }
}

@Composable fun CheckoutScreen() { ShopButton("Pay") {} }
@Composable fun LoginScreen() { ShopButton("Log in") {} }
@Composable fun SearchScreen() { ShopButton("Search") {} }
@Composable fun HelpScreen() { ShopButton("Contact") {} }
@Composable fun ProfileScreen() { Column { Text(stringResource(R.string.profile_greeting)); ShopButton("Edit") {} } }
@Composable fun OrdersScreen() { ShopButton("Reorder") {} }
@Composable fun FilterSheet() { ShopButton("Apply") {} }

@Preview
@Composable
fun CartPreview() { CartScreen {} }
