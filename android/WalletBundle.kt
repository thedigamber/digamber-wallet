package `in`.digamber.vault

import android.content.res.AssetManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * Digamber Wallet is built into the app (assets/wallet). Its pages are served from there at
 * https://wallet.digamber.in, so the wallet opens and works without the website. Only /api/ and
 * the /media/ files that are not in the app go to the network.
 */
class WalletBundle(private val assets: AssetManager) {

    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        if (!UrlRules.isWalletOrigin(url)) return null
        val method = request.method?.uppercase() ?: "GET"
        val path = url.encodedPath?.let(::decode) ?: return notFound()
        if (path.contains("..") || path.contains('\\') || path.contains('\u0000')) return notFound()
        val name = if (path == "/" || path.isEmpty()) INDEX else path.removePrefix("/")
        val known = has(name)
        if (!known && (path.startsWith("/api/") || path.startsWith("/media/"))) return null
        if (method != "GET" && method != "HEAD") return if (known) notFound() else null
        val file = when {
            known -> name
            !name.substringAfterLast('/').contains('.') -> INDEX
            else -> return notFound()
        }
        return serve(file, method == "HEAD")
    }

    private fun serve(file: String, head: Boolean): WebResourceResponse {
        val bytes = try {
            assets.open("$ROOT/$file").use { it.readBytes() }
        } catch (e: IOException) {
            return notFound()
        }
        val type = mimeOf(file)
        val headers = mutableMapOf(
            "Cache-Control" to if (file == INDEX) "no-store" else "no-cache",
            "X-Content-Type-Options" to "nosniff",
            "Referrer-Policy" to "no-referrer",
            "Content-Length" to bytes.size.toString(),
        )
        if (file.endsWith(".html")) {
            headers["Content-Security-Policy"] = CSP
            headers["Permissions-Policy"] = PERMISSIONS
            headers["X-Frame-Options"] = "DENY"
            headers["Cross-Origin-Opener-Policy"] = "same-origin"
        }
        val body = if (head) ByteArray(0) else bytes
        return WebResourceResponse(type.first, type.second, 200, "OK", headers, ByteArrayInputStream(body))
    }

    private fun notFound(): WebResourceResponse =
        WebResourceResponse(
            "text/plain",
            "utf-8",
            404,
            "Not Found",
            mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff"),
            ByteArrayInputStream("Not found".toByteArray()),
        )

    private fun has(name: String): Boolean =
        try {
            assets.open("$ROOT/$name").use { true }
        } catch (e: IOException) {
            false
        }

    private fun decode(path: String): String? =
        try {
            java.net.URLDecoder.decode(path.replace("+", "%2B"), "UTF-8")
        } catch (e: IllegalArgumentException) {
            null
        }

    private fun mimeOf(file: String): Pair<String, String?> =
        when (file.substringAfterLast('.', "").lowercase()) {
            "html" -> "text/html" to "utf-8"
            "js", "mjs" -> "text/javascript" to "utf-8"
            "css" -> "text/css" to "utf-8"
            "json" -> "application/json" to "utf-8"
            "webmanifest" -> "application/manifest+json" to "utf-8"
            "txt" -> "text/plain" to "utf-8"
            "svg" -> "image/svg+xml" to "utf-8"
            "png" -> "image/png" to null
            "jpg", "jpeg" -> "image/jpeg" to null
            "webp" -> "image/webp" to null
            "ico" -> "image/x-icon" to null
            "woff2" -> "font/woff2" to null
            "woff" -> "font/woff" to null
            "ttf" -> "font/ttf" to null
            "wasm" -> "application/wasm" to null
            else -> "application/octet-stream" to null
        }

    private companion object {
        const val ROOT = "wallet"
        const val INDEX = "index.html"
        const val CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; " +
            "connect-src 'self' https://rpc.walletconnect.org https://verify.walletconnect.org wss://relay.walletconnect.org " +
            "wss://electrum1.cipig.net:30060 wss://electrum2.cipig.net:30060 wss://electrum.imaginary.cash:50004 wss://bch.imaginary.cash:50004 " +
            "wss://blackie.c3-soft.com:50004 wss://cashnode.bch.ninja:50004 wss://bch.soul-dev.com:50004 wss://bch.loping.net:50004 " +
            "wss://electrum1.cipig.net:30061 wss://electrum2.cipig.net:30061 wss://electrum1.cipig.net:30058 wss://electrum2.cipig.net:30058; " +
            "manifest-src 'self'; media-src 'self' blob:; base-uri 'none'; form-action 'none'; " +
            "frame-ancestors 'none'; object-src 'none'; upgrade-insecure-requests"
        const val PERMISSIONS = "camera=(self), microphone=(), geolocation=(), payment=(), usb=()"
    }
}
