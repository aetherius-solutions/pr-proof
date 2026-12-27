# Third-party notices

| Files | From | License |
|---|---|---|
| `vendor/tree-sitter.js`, `vendor/tree-sitter.wasm` | web-tree-sitter 0.25.10 | MIT, `vendor/LICENSE.web-tree-sitter` |
| `vendor/tree-sitter-swift.wasm`, `vendor/tree-sitter-kotlin.wasm` | tree-sitter-wasms 0.1.13 | Unlicense, `vendor/LICENSE.tree-sitter-wasms` |

`tree-sitter.js` is unmodified except that its source map comment was removed.
The two grammars are compiled from tree-sitter-swift (Copyright (c) 2021 alex-pinkus,
`vendor/LICENSE.tree-sitter-swift`) and tree-sitter-kotlin (Copyright (c) 2019 fwcd,
`vendor/LICENSE.tree-sitter-kotlin`), both MIT.

No Screenmap code is included so far. Two of its ideas are used: comparing the
base and head screen graphs, and keeping the reason when a screen is ruled out.
Screenmap: https://github.com/aleqsio/screenmap, MIT, Copyright (c) 2026 Aleksander Mikucki.
