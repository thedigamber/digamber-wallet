package `in`.digamber.vault

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.animation.PathInterpolator
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.HttpAuthHandler
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.core.view.isVisible
import androidx.webkit.ProfileStore
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.button.MaterialButton
import com.google.android.material.progressindicator.LinearProgressIndicator
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URISyntaxException

/**
 * The page of a payment company, over the wallet, while the user buys or sells. It has its own WebView with its own
 * cookies and none of the app's bridges. Digamber Wallet opens it with {"op":"pay"} on the dvKeys bridge and gets the
 * answer when it closes: {"back":"https://wallet.digamber.in/bought?..."} after an order, {} when the user closed it.
 * A closed page stays ready for a while, so "Open again" shows it exactly as it was left.
 */
class PayPage(private val activity: SecureActivity, private val root: View, private val host: Host) {

    /** The parts that need the activity's result launchers. */
    interface Host {
        fun chooseFile(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams)
        fun askForDevice(request: PermissionRequest)
        fun cancelDevice(request: PermissionRequest)
        fun onPayChanged(open: Boolean)
        fun onPayForgotten()
    }

    /** Where the wallet's own address goes on the company's page, so nobody has to type or paste it. */
    class Fill(val hosts: List<String>, val at: String, val css: String)

    class Order(val url: String, val name: String, val address: String, val done: Uri, val fill: Fill?)

    private val toolbar: MaterialToolbar = root.findViewById(R.id.pay_toolbar)
    private val progress: LinearProgressIndicator = root.findViewById(R.id.pay_progress)
    private val container: FrameLayout = root.findViewById(R.id.pay_pages)
    private val errorView: View = root.findViewById(R.id.pay_error)
    private val handler = Handler(Looper.getMainLooper())
    private val pages = ArrayDeque<WebView>()
    private val fillScript: String? by lazy(::readFillScript)

    private var order: Order? = null
    private var answer: ((Uri?) -> Unit)? = null
    private var lastAppAt = 0L

    var isOpen = false
        private set

    private val forget = Runnable { discard() }

    private val back = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            val page = pages.lastOrNull()
            when {
                page == null || errorView.isVisible -> close(null)
                page.canGoBack() -> page.goBack()
                pages.size > 1 -> remove(page)
                else -> close(null)
            }
        }
    }

    init {
        activity.onBackPressedDispatcher.addCallback(activity, back)
        toolbar.setNavigationOnClickListener { close(null) }
        toolbar.setOnMenuItemClickListener { item ->
            when (item.itemId) {
                R.id.pay_reload -> reload()
                R.id.pay_copy_address -> copyAddress()
                R.id.pay_open_browser -> openInBrowser()
            }
            true
        }
        root.findViewById<MaterialButton>(R.id.pay_retry).setOnClickListener { reload() }
        root.findViewById<MaterialButton>(R.id.pay_browser).setOnClickListener { openInBrowser() }
    }

    /** Shows the order's page. False when this phone cannot show it, so the wallet opens it in the browser instead. */
    fun open(next: Order, onEnd: (Uri?) -> Unit): Boolean {
        handler.removeCallbacks(forget)
        if (order?.url != next.url || pages.isEmpty()) {
            discard()
            order = next
            val page = createPage()
            if (page == null) {
                order = null
                return false
            }
            showHost(Uri.parse(next.url))
            page.loadUrl(next.url)
        }
        answer?.invoke(null)
        answer = onEnd
        toolbar.title = next.name
        toolbar.menu.findItem(R.id.pay_copy_address).isVisible = next.address.isNotEmpty()
        isOpen = true
        back.isEnabled = true
        pages.forEach { it.onResume() }
        root.animate().cancel()
        if (!root.isVisible) {
            root.translationY = activity.resources.displayMetrics.heightPixels.toFloat()
            root.isVisible = true
        }
        root.animate().translationY(0f).setDuration(320).setInterpolator(EASE).withEndAction(null).start()
        host.onPayChanged(true)
        return true
    }

    fun close(end: Uri?) {
        if (!isOpen) return
        isOpen = false
        back.isEnabled = false
        activity.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(root.windowToken, 0)
        root.animate().cancel()
        root.animate().translationY(root.height.toFloat()).setDuration(240).setInterpolator(EASE).withEndAction {
            root.isVisible = false
            if (end != null) discard() else pages.forEach { it.onPause() }
        }.start()
        if (end == null) handler.postDelayed(forget, KEEP_MS)
        host.onPayChanged(false)
        val reply = answer
        answer = null
        reply?.invoke(end)
    }

    fun onResume() {
        if (isOpen) pages.forEach { it.onResume() }
    }

    fun onPause() {
        pages.forEach { it.onPause() }
    }

    fun destroy() {
        handler.removeCallbacksAndMessages(null)
        answer = null
        isOpen = false
        discard()
    }

    private fun discard() {
        handler.removeCallbacks(forget)
        while (pages.isNotEmpty()) destroyPage(pages.removeLast())
        errorView.isVisible = false
        progress.hide()
        if (order != null) host.onPayForgotten()
        order = null
    }

    private fun destroyPage(page: WebView) {
        container.removeView(page)
        page.stopLoading()
        page.destroy()
    }

    private fun remove(page: WebView) {
        if (!pages.remove(page)) return
        destroyPage(page)
        val top = pages.lastOrNull()
        if (top == null) close(null) else showHost(top.url?.let(Uri::parse))
    }

    private fun reload() {
        val page = pages.lastOrNull() ?: return
        errorView.isVisible = false
        val current = page.url
        if (current.isNullOrEmpty() || current == BLANK) page.loadUrl(order?.url ?: return) else page.reload()
    }

    private fun copyAddress() {
        val address = order?.address?.takeIf { it.isNotEmpty() } ?: return
        activity.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(address, address))
        // Android 13 and newer show their own note.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) ExternalLinks.toast(activity, R.string.pay_address_copied)
    }

    private fun openInBrowser() {
        val current = pages.lastOrNull()?.url?.let(Uri::parse)?.takeIf(::isWebPage) ?: order?.url?.let(Uri::parse) ?: return
        if (ExternalLinks.openInBrowser(activity, current)) close(null) else ExternalLinks.toast(activity, R.string.no_browser)
    }

    private fun showHost(uri: Uri?) {
        val name = uri?.host?.lowercase()?.removePrefix("www.") ?: return
        toolbar.subtitle = name
    }

    // ---------------------------------------------------------------- pages

    @SuppressLint("SetJavaScriptEnabled")
    private fun createPage(): WebView? {
        if (pages.size >= MAX_PAGES) return null
        val page = try {
            WebView(activity)
        } catch (e: RuntimeException) {
            return null // WebView is missing or turned off on this phone.
        }
        val cookies = ownCookies(page)
        val settings = page.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.setSupportMultipleWindows(true)
        settings.javaScriptCanOpenWindowsAutomatically = true
        settings.setGeolocationEnabled(false)
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.builtInZoomControls = true
        settings.displayZoomControls = false
        settings.mediaPlaybackRequiresUserGesture = false // The camera preview of an ID check plays by itself.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.safeBrowsingEnabled = true
        } else if (WebViewFeature.isFeatureSupported(WebViewFeature.SAFE_BROWSING_ENABLE)) {
            @Suppress("DEPRECATION")
            WebSettingsCompat.setSafeBrowsingEnabled(settings, true)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(settings, false)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.PAYMENT_REQUEST)) {
            WebSettingsCompat.setPaymentRequestEnabled(settings, true) // Google Pay
        }
        cookies.setAcceptCookie(true)
        cookies.setAcceptThirdPartyCookies(page, true) // Card checks and ID checks run in frames of other sites.
        page.webViewClient = Client()
        page.webChromeClient = Chrome()
        page.setDownloadListener { url, _, _, _, _ ->
            val uri = Uri.parse(url)
            if (!isWebPage(uri) || !ExternalLinks.openInBrowser(activity, uri)) ExternalLinks.toast(activity, R.string.download_unsupported)
        }
        pages.addLast(page)
        val size = ViewGroup.LayoutParams.MATCH_PARENT
        container.addView(page, container.indexOfChild(errorView), FrameLayout.LayoutParams(size, size))
        return page
    }

    /** Payment companies never share cookies or storage with the user's Digamber account. */
    private fun ownCookies(page: WebView): CookieManager {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
            try {
                val profile = ProfileStore.getInstance().getOrCreateProfile(PROFILE)
                WebViewCompat.setProfile(page, PROFILE)
                return profile.cookieManager
            } catch (e: RuntimeException) {
                // Older WebView: the shared cookie store, where every site still only sees its own cookies.
            }
        }
        return CookieManager.getInstance()
    }

    private fun readFillScript(): String? = try {
        activity.resources.openRawResource(R.raw.fill_address).bufferedReader().use { it.readText() }.trim()
    } catch (e: IOException) {
        null
    }

    private fun fill(page: WebView) {
        val current = order ?: return
        val fill = current.fill ?: return
        if (current.address.isEmpty()) return
        val uri = page.url?.let(Uri::parse) ?: return
        if (!isWebPage(uri) || uri.host?.lowercase() !in fill.hosts) return
        val script = fillScript ?: return
        val values = listOf(JSONArray(fill.hosts).toString(), JSONObject.quote(fill.at), JSONObject.quote(fill.css), JSONObject.quote(current.address))
        page.evaluateJavascript("$script(${values.joinToString(", ")});", null)
    }

    /** True when the link was handled here instead of loading in the page. */
    private fun route(page: WebView, uri: Uri, isMainFrame: Boolean, hasGesture: Boolean): Boolean {
        when (uri.scheme?.lowercase()) {
            "https" -> {
                if (!isMainFrame || !UrlRules.isAllowedHost(uri.host)) return false
                leave(uri)
                return true
            }
            "http" -> {
                if (isMainFrame) page.loadUrl(uri.buildUpon().scheme("https").build().toString())
                return true
            }
            "about", "data", "blob" -> return false
            else -> {
                if (isMainFrame || hasGesture) openApp(page, uri)
                return true
            }
        }
    }

    /** The company sends the user back to us: the order is placed, or the user followed a link to our site. */
    private fun leave(uri: Uri) {
        val done = order?.done
        close(uri.takeIf { done != null && UrlRules.isWalletOrigin(it) && it.path?.trimEnd('/') == done.path?.trimEnd('/') })
    }

    /** Banking and UPI apps, mail, phone: always outside this page. */
    private fun openApp(page: WebView, uri: Uri) {
        val now = SystemClock.elapsedRealtime()
        if (now - lastAppAt < 1_000) return
        lastAppAt = now
        if (uri.scheme.equals("intent", ignoreCase = true)) openIntentLink(page, uri) else ExternalLinks.open(activity, uri)
        // A window that was opened only for the app link has nothing to show.
        if (pages.size > 1 && page === pages.last() && (page.url.isNullOrEmpty() || page.url == BLANK)) handler.post { remove(page) }
    }

    private fun openIntentLink(page: WebView, uri: Uri) {
        val parsed = try {
            Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
        } catch (e: URISyntaxException) {
            return
        }
        val fallback = parsed.getStringExtra("browser_fallback_url")?.let(Uri::parse)
        val intent = ExternalLinks.sanitize(parsed)
        if (intent.`package` != activity.packageName && intent.data?.scheme?.lowercase() != AppConfig.AUTH_SCHEME &&
            ExternalLinks.start(activity, intent, showError = false)
        ) {
            return
        }
        if (fallback != null && isWebPage(fallback) && !UrlRules.isAllowedHost(fallback.host)) {
            page.loadUrl(fallback.toString())
        } else {
            ExternalLinks.toast(activity, R.string.no_app_for_link)
        }
    }

    private fun showError(page: WebView) {
        if (page !== pages.lastOrNull()) return
        progress.hide()
        errorView.isVisible = true
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            route(view, request.url, request.isForMainFrame, request.hasGesture())

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            val uri = Uri.parse(url)
            if (UrlRules.isAllowedHost(uri.host)) {
                // Safety net for form posts: our own site never opens in this WebView.
                view.stopLoading()
                leave(uri)
                return
            }
            if (view !== pages.lastOrNull()) return
            errorView.isVisible = false
            if (isWebPage(uri)) showHost(uri)
            progress.show()
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (view === pages.lastOrNull()) progress.hide()
            fill(view)
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
            if (view === pages.lastOrNull()) showHost(Uri.parse(url))
            fill(view)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame && !UrlRules.isAllowedHost(request.url.host)) showError(view)
        }

        @SuppressLint("WebViewClientOnReceivedSslError")
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel() // Never continue past a certificate problem.
            if (error.url == view.url || view.url.isNullOrEmpty()) showError(view)
        }

        override fun onReceivedHttpAuthRequest(view: WebView, handler: HttpAuthHandler, host: String, realm: String) {
            handler.cancel()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (pages.remove(view)) {
                container.removeView(view)
                view.destroy()
            }
            if (pages.isEmpty()) {
                close(null)
                discard()
            }
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onProgressChanged(view: WebView, newProgress: Int) {
            if (view !== pages.lastOrNull()) return
            progress.setProgressCompat(newProgress, true)
            if (newProgress >= 100) progress.hide()
        }

        /** Bank checks open their own window: it is shown over the page and closes by itself or with Back. */
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
            val page = createPage() ?: return false
            transport.webView = page
            resultMsg.sendToTarget()
            return true
        }

        override fun onCloseWindow(window: WebView) {
            if (pages.size > 1) handler.post { remove(window) }
        }

        override fun onShowFileChooser(webView: WebView, filePathCallback: ValueCallback<Array<Uri>>, fileChooserParams: FileChooserParams): Boolean {
            host.chooseFile(filePathCallback, fileChooserParams)
            return true
        }

        override fun onPermissionRequest(request: PermissionRequest) {
            val known = request.resources.isNotEmpty() &&
                request.resources.all { it == PermissionRequest.RESOURCE_VIDEO_CAPTURE || it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }
            if (known && isOpen && request.origin.scheme.equals("https", ignoreCase = true)) host.askForDevice(request) else request.deny()
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) = host.cancelDevice(request)

        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
            callback.invoke(origin, false, false)
        }
    }

    companion object {
        private const val PROFILE = "pay"
        private const val BLANK = "about:blank"
        private const val KEEP_MS = 30L * 60 * 1000
        private const val MAX_PAGES = 5
        private const val MAX_URL = 6_000
        private const val MAX_NAME = 40
        private val ADDRESS = Regex("^[A-Za-z0-9:_-]{0,128}$")
        private val HOST = Regex("^[a-z0-9-]+(\\.[a-z0-9-]+)+$")
        private val EASE = PathInterpolator(0.22f, 1f, 0.36f, 1f)

        fun isWebPage(uri: Uri): Boolean =
            uri.scheme.equals("https", ignoreCase = true) && !uri.host.isNullOrEmpty() && uri.userInfo == null &&
                (uri.port == -1 || uri.port == 443)

        fun canUseGooglePay(): Boolean = WebViewFeature.isFeatureSupported(WebViewFeature.PAYMENT_REQUEST)

        /** Reads {"op":"pay"}; null when anything in it is not what the wallet sends. */
        fun parse(json: JSONObject): Order? {
            val url = json.optString("url")
            if (url.length > MAX_URL) return null
            val uri = Uri.parse(url)
            if (!isWebPage(uri) || UrlRules.isAllowedHost(uri.host)) return null
            val done = Uri.parse(json.optString("done"))
            if (!UrlRules.isWalletOrigin(done) || done.path?.trimEnd('/').isNullOrEmpty()) return null
            val address = json.optString("address")
            if (!ADDRESS.matches(address)) return null
            val name = json.optString("name").trim().take(MAX_NAME).ifEmpty { uri.host.orEmpty() }
            return Order(url, name, address, done, json.optJSONObject("fill")?.let(::parseFill))
        }

        private fun parseFill(json: JSONObject): Fill? {
            val list = json.optJSONArray("hosts") ?: return null
            val hosts = (0 until list.length()).map { list.optString(it).lowercase() }
            val at = json.optString("at")
            val css = json.optString("css")
            if (hosts.isEmpty() || hosts.size > 6 || !hosts.all(HOST::matches)) return null
            if (at.isEmpty() || at.length > 80 || css.isEmpty() || css.length > 160) return null
            return Fill(hosts, at, css)
        }
    }
}
