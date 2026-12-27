import { test, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { repo, edit, find, names, screen, run, cleanup } from './helpers.mjs'
after(cleanup)

// Each case: edit the sample app, expect exactly these screens.
const scenario = (title, app, change, check) => test(title, async () => {
  const dir = repo(app)
  await change(dir)
  const r = await find(dir)
  try { await check(r, dir) } catch (e) { e.message += `\nscreens: ${JSON.stringify(r.screens.map((s) => [s.name, s.confidence, s.status, s.reasons[0].chain.map((c) => c.label)]))}\nunsure: ${JSON.stringify(r.unsure)}\nquiet: ${JSON.stringify(r.noEffect)}`; throw e }
})
const is = (...n) => (r) => assert.deepEqual(names(r), n.sort())
const none = (r) => { assert.deepEqual(names(r), []); assert.equal(r.verdict, 'no-visual-effect') }

describe('iOS', () => {
  const T = (t, c, k) => scenario(t, 'ios-app', c, k)
  T('single screen body', (d) => edit(d, 'App/Features/Home.swift', 'Text("Help")', 'Text("Help!")'), (r) => { is('HelpView')(r); assert.equal(screen(r, 'HelpView').confidence, 'high') })
  T('shared component reaches every user, through nested components', (d) => edit(d, 'App/Components/Components.swift', '.foregroundStyle(Color.brandBlue)', '.bold()'), is('CartView', 'HomeView', 'ProductView'))
  T('formatter logic reaches screens with medium confidence', (d) => edit(d, 'App/Components/Components.swift', 'cents / 100', 'cents / 10'), (r) => { is('CartView', 'HomeView', 'ProductView')(r); assert.equal(screen(r, 'CartView').confidence, 'medium') })
  T('theme token reaches users and the tab bar it tints', (d) => edit(d, 'App/Theme/Theme.swift', 'Color("BrandBlue")', 'Color.green'), (r) => { for (const n of ['CartView', 'LoginView', 'HomeView', 'ProfileView']) assert.ok(names(r).includes(n), n) })
  T('unused theme token is reported as unsure', (d) => edit(d, 'App/Theme/Theme.swift', 'Color.red', 'Color.orange'), (r) => { is()(r); assert.equal(r.verdict, 'unsure') })
  T('string key, one locale', (d) => edit(d, 'App/Resources/de.lproj/Localizable.strings', 'Hallo', 'Servus'), (r) => { is('ProfileView')(r); assert.deepEqual(screen(r, 'ProfileView').onlyIn, ['de']) })
  T('string used through NSLocalizedString', (d) => edit(d, 'App/Resources/en.lproj/Localizable.strings', '"Order"', '"Your order"'), is('OrderDetailViewController'))
  T('image bytes', (d) => fs.writeFileSync(path.join(d, 'App/Resources/Assets.xcassets/hero.imageset/hero.png'), 'png-two'), is('ProductView'))
  T('view model method', (d) => edit(d, 'App/Features/Home.swift', 'await api.fetchProducts()', 'await api.fetchProducts().reversed()'), is('HomeView'))
  T('API method reaches only its callers', (d) => edit(d, 'App/Features/Data.swift', 'request("products")', 'request("items")'), is('HomeView'))
  T('API method nobody displays', (d) => edit(d, 'App/Features/Data.swift', 'request("delete")', 'request("remove")'), (r) => is()(r))
  T('view extension', (d) => edit(d, 'App/Components/Components.swift', 'padding(12)', 'padding(16)'), is('EditProfileView'))
  T('UIKit subview', (d) => edit(d, 'App/Legacy/Orders.swift', 'let label = UILabel()', 'let label = UILabel(frame: .zero)'), is('OrdersViewController'))
  T('UIKit base class reaches subclasses', (d) => edit(d, 'App/Legacy/Orders.swift', '= .white', '= .black'), is('OrdersViewController', 'OrderDetailViewController'))
  T('SwiftUI hosted by a coordinator', (d) => edit(d, 'App/Legacy/Orders.swift', 'Text("Invoice")', 'Text("Bill")'), is('InvoiceView'))
  T('storyboard scene with a class', (d) => edit(d, 'App/Legacy/Legal.storyboard', 'text="Terms"', 'text="Terms of use"'), is('TermsViewController'))
  T('storyboard scene without a class', (d) => edit(d, 'App/Legacy/Legal.storyboard', '<view key="view" id="v2"/>', '<view key="view" id="v2" alpha="0.5"/>'), is('Licenses'))
  T('changing one case leaves its siblings alone', (d) => edit(d, 'App/Features/Home.swift', 'ReviewsView(id: id)', 'ReviewsView(id: id + "x")'), is('ReviewsView'))
  T('new screen', (d) => { edit(d, 'App/Features/Home.swift', 'case help\n', 'case help\n    case about\n'); edit(d, 'App/Features/Home.swift', 'case .help:', 'case .about: AboutView()\n                case .help:'); fs.writeFileSync(path.join(d, 'App/Features/About.swift'), 'import SwiftUI\nstruct AboutView: View { var body: some View { Text("About") } }\n') }, (r) => { is('AboutView')(r); assert.equal(screen(r, 'AboutView').status, 'added') })
  T('removed screen', (d) => { edit(d, 'App/Features/Home.swift', 'case help\n', ''); edit(d, 'App/Features/Home.swift', 'case .help:\n                    HelpView()\n', ''); edit(d, 'App/Features/Home.swift', 'struct HelpView: View {\n    var body: some View { Text("Help") }\n}\n', '') }, (r) => { is('HelpView')(r); assert.equal(screen(r, 'HelpView').status, 'removed') })
  T('comments, formatting and previews', (d) => { edit(d, 'App/Features/Home.swift', 'struct HelpView', '// a comment\nstruct   HelpView'); edit(d, 'App/Components/Components.swift', 'title: "Preview"', 'title: "Other"') }, none)
  T('tests and docs only', (d) => { fs.appendFileSync(path.join(d, 'README.md'), 'x'); edit(d, 'AppUITests/ShopUITests.swift', 'testCart', 'testCart2') }, none)
  T('moved file', (d) => { fs.renameSync(path.join(d, 'App/Features/Account.swift'), path.join(d, 'App/Account.swift')); run(d, 'add', '-A') }, none)
  T('project file is unsure, not silent', (d) => fs.writeFileSync(path.join(d, 'App.xcconfig'), 'A=1'), (r) => assert.equal(r.verdict, 'unsure'))
  T('routes', (d) => { edit(d, 'App/Features/Product.swift', 'count: 3', 'count: 4'); edit(d, 'App/Features/Account.swift', 'cents: 300', 'cents: 301'); edit(d, 'App/Features/Account.swift', 'Text("Edit").cardStyle()', 'Text("Edit")') }, (r) => {
    assert.equal(screen(r, 'CartView').reach.method, 'existing flow')
    assert.match(screen(r, 'EditProfileView').reach.value.join(), /"Profile" tab.*full-screen cover/)
    assert.match(screen(r, 'ReviewsView').reach.value.join(), /"Home" tab.*ProductView.*ReviewsView/)
  })
})

describe('Android', () => {
  const T = (t, c, k) => scenario(t, 'android-app', c, k)
  const J = 'app/src/main/java/com/example/shop/', X = 'app/src/main/res/'
  T('single screen, reported as the navigation destination', (d) => edit(d, J + 'ui/Screens.kt', 'LazyColumn {', 'LazyColumn(Modifier) {'), (r) => { is('HomeRoute')(r); assert.equal(screen(r, 'HomeRoute').confidence, 'high') })
  T('shared component', (d) => edit(d, J + 'ui/Components.kt', 'Text(formatPrice(cents))', 'Text(formatPrice(cents), maxLines = 1)'), is('CartScreen', 'HomeRoute', 'ProductScreen'))
  T('component on more than 8 screens gives a sample and the full count', (d) => edit(d, J + 'ui/Components.kt', 'Button(onClick)', 'OutlinedButton(onClick)'), (r) => {
    assert.equal(r.shared[0].total, 9); assert.equal(r.shared[0].shown.length, 6); assert.equal(r.screens.length, 9); assert.equal(r.screens.filter((s) => s.shown).length, 6)
  })
  T('Compose theme reaches every hosted screen, not the legacy ones', (d) => edit(d, J + 'theme/Theme.kt', '0xFF1144CC', '0xFF00AA00'), (r) => { assert.equal(r.screens.length, 10); assert.ok(!names(r).includes('AboutActivity')) })
  T('design token reaches only its users', (d) => edit(d, J + 'theme/Theme.kt', '16.dp', '20.dp'), is('ProductScreen'))
  T('XML theme reaches all screens', (d) => edit(d, X + 'values/theme.xml', '#1144CC', '#00AA00'), (r) => { assert.ok(r.screens.length >= 13); assert.ok(names(r).includes('AboutActivity')) })
  T('string', (d) => edit(d, X + 'values/strings.xml', 'Hello', 'Hi'), is('ProfileScreen'))
  T('string comment', (d) => edit(d, X + 'values/strings.xml', '<!-- greeting -->', '<!-- hi -->'), none)
  T('translated string', (d) => edit(d, X + 'values-de/strings.xml', 'Hallo', 'Servus'), (r) => { is('ProfileScreen')(r); assert.deepEqual(screen(r, 'ProfileScreen').onlyIn, ['-de']) })
  T('image', (d) => fs.writeFileSync(path.join(d, X, 'drawable/hero.webp'), 'webp-two'), is('ProductScreen'))
  T('repository behind an interface', (d) => edit(d, J + 'data/Data.kt', 'api.get("products")', 'api.get("products").sorted()'), (r) => { is('HomeRoute')(r); assert.equal(screen(r, 'HomeRoute').confidence, 'medium') })
  T('background work only', (d) => edit(d, J + 'data/Data.kt', 'api.post("sync")', 'api.post("sync2")'), none)
  T('included layout', (d) => edit(d, X + 'values/strings.xml', '>Footer<', '>Foot<'), is('AboutActivity', 'ListFragment'))
  T('custom view and layout', (d) => edit(d, J + 'legacy/Legacy.kt', 'drawColor(1)', 'drawColor(2)'), is('ItemFragment'))
  T('color in a layout', (d) => edit(d, X + 'values/theme.xml', '#FFFFFF', '#EEEEEE'), is('ItemFragment'))
  T('one composable() call changes only its screen', (d) => edit(d, J + 'nav/ShopNavHost.kt', 'CartScreen(onCheckout = { nav.navigate("checkout") })', 'CartScreen(onCheckout = { nav.navigate("login") })'), is('CartScreen'))
  T('new destination', (d) => { edit(d, J + 'nav/ShopNavHost.kt', 'composable("help")', 'composable("faq") { FaqScreen() }\n        composable("help")'); edit(d, J + 'nav/ShopNavHost.kt', 'import com.example.shop.ui.HelpScreen', 'import com.example.shop.ui.HelpScreen\nimport com.example.shop.ui.FaqScreen'); fs.appendFileSync(path.join(d, J, 'ui/Screens.kt'), '\n@Composable fun FaqScreen() { Text("FAQ") }\n') }, (r) => { is('FaqScreen')(r); assert.equal(screen(r, 'FaqScreen').status, 'added') })
  T('bottom bar reaches the screens it surrounds', (d) => edit(d, J + 'MainActivity.kt', 'Text("bar")', 'Text("Bar")'), (r) => assert.equal(r.screens.length, 10))
  T('preview only', (d) => edit(d, J + 'ui/Screens.kt', 'CartScreen {} }', 'CartScreen { } ; Text("x") }'), none)
  T('Compose Multiplatform resources', (d) => { const p = path.join(d, 'shared/src/commonMain/composeResources/values'); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'strings.xml'), '<resources><string name="help_title">Help</string></resources>'); edit(d, J + 'ui/Screens.kt', 'ShopButton("Contact")', 'ShopButton(stringResource(Res.string.help_title))'); run(d, 'add', '-A'); run(d, 'commit', '-qm', 'kmp'); edit(d, 'shared/src/commonMain/composeResources/values/strings.xml', '>Help<', '>Support<') }, is('HelpScreen'))
  T('a loader beside the real content is not a screen', (d) => { edit(d, J + 'ui/Components.kt', '@Composable\nfun ShopButton', '@Composable\nfun FullScreenLoader() { Text("...") }\n\n@Composable\nfun ShopButton'); edit(d, J + 'nav/ShopNavHost.kt', '{ HelpScreen() }', '{ when (state) { Loading -> FullScreenLoader(); else -> HelpScreen() } }'); edit(d, J + 'nav/ShopNavHost.kt', 'import com.example.shop.ui.HelpScreen', 'import com.example.shop.ui.FullScreenLoader\nimport com.example.shop.ui.HelpScreen'); run(d, 'commit', '-qam', 'l'); edit(d, J + 'ui/Components.kt', 'Text("...")', 'Text("wait")') }, is('HelpScreen'))
  T('nested graphs give the first screen, and startup code is not a route', (d) => {
    const N = J + 'nav/ShopNavHost.kt'
    edit(d, N, 'startDestination = Screen.Home.route) {', 'startDestination = "main") {\n        navigation(startDestination = Screen.Home.route, route = "main") {')
    edit(d, N, 'dialog("filter") { FilterSheet() }\n', 'dialog("filter") { FilterSheet() }\n        }\n')
    edit(d, J + 'MainActivity.kt', 'val nav = rememberNavController()', 'val nav = rememberNavController()\n    LaunchedEffect(Unit) { nav.navigate(Screen.Cart.route) }')
    run(d, 'commit', '-qam', 'n'); edit(d, J + 'ui/Screens.kt', 'PriceTag(300)', 'PriceTag(301)'); edit(d, J + 'ui/Screens.kt', 'LazyColumn {', 'LazyColumn(Modifier) {')
  }, (r) => { is('CartScreen', 'HomeRoute')(r); assert.deepEqual(screen(r, 'HomeRoute').reach.value, ['open the app (HomeRoute)']); assert.match(screen(r, 'CartScreen').reach.value.join(), /HomeRoute.*go to CartScreen/) })
  T('argument names in a destination are not routes', (d) => {
    edit(d, J + 'nav/ShopNavHost.kt', 'import com.example.shop.ui.HelpScreen', 'import com.example.shop.ui.HelpScreen\nsealed class Dest(val route: String, vararg params: String) { data object Help : Dest("help_page", "itemID") }')
    edit(d, J + 'nav/ShopNavHost.kt', '{ HelpScreen() }', '{ HelpScreen() }\n        composable(Dest.Help.route) { HelpScreen() }')
    edit(d, J + 'ui/Screens.kt', 'PriceTag(300)', 'PriceTag(300.also { seen.add("itemID") })')
    run(d, 'commit', '-qam', 'a'); edit(d, J + 'ui/Screens.kt', 'ShopButton("Contact")', 'ShopButton("Contact us")')
  }, (r) => { is('HelpScreen')(r); assert.doesNotMatch(JSON.stringify(screen(r, 'HelpScreen').reach), /Screens\.kt/) })
  T('dependency change is unsure', (d) => edit(d, 'app/build.gradle.kts', '{ }', '{ implementation("x:y:1") }'), (r) => { assert.equal(r.verdict, 'unsure'); assert.equal(r.screens.length, 0) })
  T('Java is unsure', (d) => fs.writeFileSync(path.join(d, J, 'Old.java'), 'class Old {}'), (r) => assert.equal(r.verdict, 'unsure'))
  T('routes', (d) => { edit(d, J + 'ui/Screens.kt', 'Spacing.large', 'Spacing.small'); edit(d, X + 'values/strings.xml', 'About us', 'About'); edit(d, X + 'layout/fragment_item.xml', '@color/panel', '@color/brand'); edit(d, J + 'ui/Screens.kt', 'PriceTag(300)', 'PriceTag(301)'); edit(d, J + 'ui/Screens.kt', '"Reorder"', '"Again"') }, (r) => {
    assert.equal(screen(r, 'ProductScreen').reach.value, 'shop://product/{id}'); assert.ok(screen(r, 'ProductScreen').reach.needsValues)
    assert.equal(screen(r, 'AboutActivity').reach.value, 'shop://about')
    assert.equal(screen(r, 'ItemFragment').reach.value, 'shop://item/{id}')
    assert.match(screen(r, 'CartScreen').reach.value.join(), /HomeRoute.*CartScreen/)
    assert.equal(screen(r, 'OrdersScreen').reach.method, 'existing test')
  })
})
