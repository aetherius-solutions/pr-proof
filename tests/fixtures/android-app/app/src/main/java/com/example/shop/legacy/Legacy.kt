package com.example.shop.legacy

import com.example.shop.R
import com.example.shop.databinding.FragmentListBinding

class AboutActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_about)
    }
}

class LegacyActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_legacy)
    }
}

class ListFragment : Fragment() {
    private lateinit var binding: FragmentListBinding
    fun openAbout() { startActivity(Intent(requireContext(), AboutActivity::class.java)) }
    fun openItem() { findNavController().navigate(R.id.itemFragment) }
}

class ItemFragment : Fragment(R.layout.fragment_item)

class RatingView(context: Context) : View(context) {
    override fun onDraw(canvas: Canvas) { canvas.drawColor(1) }
}
