package `in`.digamber.vault

import android.net.Uri

/**
 * Links that connect Digamber Wallet to other apps (WalletConnect): wc:..., digamberwallet://wc?uri=... and
 * https://wallet.digamber.in/wc?uri=... All of them open the wallet's own page at https://wallet.digamber.in/wc.
 */
object WalletLinks {
    private const val MAX_LINK = 4_096

    fun toPage(uri: Uri): String? {
        val text = uri.toString()
        if (text.length > MAX_LINK) return null
        return when (uri.scheme?.lowercase()) {
            "wc" -> "$PAGE?uri=${Uri.encode(text)}"
            AppConfig.WALLET_SCHEME -> {
                val rest = text.substringAfter(':').trimStart('/')
                if (rest.substringBefore('?').trimEnd('/').equals("wc", ignoreCase = true)) withQuery(rest) else AppConfig.WALLET_HOME_URL
            }
            "https" -> if (isPage(uri)) withQuery(text) else null
            else -> null
        }
    }

    fun isPage(uri: Uri): Boolean = UrlRules.isWalletOrigin(uri) && uri.path?.trimEnd('/') == "/wc"

    private fun withQuery(text: String): String {
        val query = text.substringAfter('?', "").substringBefore('#')
        return if (query.isEmpty()) PAGE else "$PAGE?$query"
    }

    private const val PAGE = "${AppConfig.WALLET_ORIGIN}/wc"
}
