package com.example.shop.data

data class Product(val id: String, val name: String, val cents: Int)
data class HomeUiState(val products: List<Product>)

interface ProductRepository {
    suspend fun products(): List<Product>
    suspend fun sync()
}

class DefaultProductRepository(private val api: ShopApi) : ProductRepository {
    override suspend fun products(): List<Product> {
        return api.get("products")
    }
    override suspend fun sync() {
        api.post("sync")
    }
}

class HomeViewModel(private val repository: ProductRepository) : ViewModel() {
    private val _uiState = MutableStateFlow(HomeUiState(emptyList()))
    val uiState = _uiState.asStateFlow()

    init { load() }

    private fun load() {
        viewModelScope.launch { _uiState.value = HomeUiState(repository.products()) }
    }
}

class SyncWorker(private val repository: ProductRepository) : CoroutineWorker() {
    override suspend fun doWork(): Result { repository.sync(); return Result.success() }
}

fun formatPrice(cents: Int): String = "$" + cents / 100
