package `in`.digamber.vault

import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.URI
import java.net.URISyntaxException
import java.net.URL
import java.net.UnknownHostException

/**
 * Digamber Wallet asks blockchain and swap services directly through the app ({"op":"http"} on the
 * dvKeys bridge): swap prices always, everything else when Digamber's server cannot be reached.
 * Only https addresses of the fixed list of public services in WalletHosts are allowed, without
 * cookies and without following redirects.
 *
 * A network that the user added has its own RPC address. For those the wallet sends "open":true, and
 * the app then allows any public https host, but only for JSON-RPC calls to a blockchain node.
 * "b64":true marks a body that is binary (some networks take signed transactions as bytes).
 */
object WalletNet {

    class Request(
        val url: URL,
        val method: String,
        val headers: Map<String, String>,
        val body: ByteArray?,
        val timeoutMs: Int,
        val binary: Boolean,
        val open: Boolean,
    )

    class Response(val status: Int, val body: String)

    private val gate = Semaphore(24)

    fun parse(json: JSONObject): Request? {
        val text = json.optString("url")
        if (text.length > MAX_URL) return null
        val uri = try {
            URI(text)
        } catch (e: URISyntaxException) {
            return null
        }
        val listed = allowed(uri)
        if (!listed && !(json.optBoolean("open", false) && openAllowed(uri))) return null
        val method = json.optString("method", "GET").uppercase()
        if (method != "GET" && method != "POST") return null
        val headers = mutableMapOf<String, String>()
        json.optJSONObject("headers")?.let { h ->
            for (key in h.keys()) {
                val name = HEADERS.firstOrNull { it.equals(key, ignoreCase = true) } ?: continue
                val value = h.optString(key)
                if (value.length <= 200 && value.none { it == '\r' || it == '\n' }) headers[name] = value
            }
        }
        val sent = if (json.has("body") && !json.isNull("body")) json.optString("body") else null
        if (sent != null && (method != "POST" || sent.length > MAX_BODY)) return null
        val bytes = json.optBoolean("b64", false)
        if (!listed && (bytes || sent == null || !isNodeCall(sent))) return null
        val body = when {
            sent == null -> null
            bytes -> try {
                Base64.decode(sent, Base64.NO_WRAP)
            } catch (e: IllegalArgumentException) {
                return null
            }
            else -> sent.toByteArray(Charsets.UTF_8)
        }
        val timeout = json.optInt("timeout", 12_000).coerceIn(1_000, 26_000)
        return try {
            Request(uri.toURL(), method, headers, body, timeout, json.optBoolean("binary", false), !listed)
        } catch (e: IllegalArgumentException) {
            null
        } catch (e: java.net.MalformedURLException) {
            null
        }
    }

    fun allowed(uri: URI): Boolean {
        if (!uri.scheme.equals("https", ignoreCase = true) || uri.rawUserInfo != null) return false
        val host = uri.host?.lowercase() ?: return false
        if (uri.port != -1 && uri.port != 443) return "$host:${uri.port}" in WalletHosts.ALL
        if (host == LOGO_HOST) return LOGO_PATH.matches(uri.rawPath ?: "")
        return host in WalletHosts.ALL || SUFFIXES.any { host.endsWith(it) && host.length > it.length }
    }

    /** The RPC address of a network that the user added: a public name, never this phone or its own network. */
    fun openAllowed(uri: URI): Boolean {
        if (!uri.scheme.equals("https", ignoreCase = true) || uri.rawUserInfo != null) return false
        if (uri.port != -1 && uri.port !in OPEN_PORTS) return false
        val host = uri.host?.lowercase() ?: return false
        if (!host.contains('.') || host.startsWith("[") || !OPEN_HOST.matches(host) || host.all { it.isDigit() || it == '.' }) return false
        if (host == "digamber.in" || host.endsWith(".digamber.in")) return false
        return host.substringAfterLast('.') !in LOCAL_NAMES
    }

    /** One JSON-RPC call or a list of them, each for an EVM node. */
    fun isNodeCall(text: String): Boolean =
        try {
            if (text.trimStart().startsWith("[")) {
                val list = JSONArray(text)
                list.length() in 1..100 && (0 until list.length()).all { NODE_METHOD.matches(list.optJSONObject(it)?.optString("method").orEmpty()) }
            } else {
                NODE_METHOD.matches(JSONObject(text).optString("method"))
            }
        } catch (e: JSONException) {
            false
        }

    fun isPublic(address: InetAddress): Boolean {
        if (address.isAnyLocalAddress || address.isLoopbackAddress || address.isLinkLocalAddress || address.isSiteLocalAddress || address.isMulticastAddress) return false
        val b = address.address
        val first = b[0].toInt() and 0xff
        val second = b[1].toInt() and 0xff
        return when (address) {
            is Inet4Address -> first != 0 && first < 240 && !(first == 100 && second in 64..127) && !(first == 198 && second in 18..19) && !(first == 192 && second == 0 && b[2].toInt() == 0)
            is Inet6Address -> (first and 0xfe) != 0xfc
            else -> false
        }
    }

    private fun leadsOutside(host: String): Boolean =
        try {
            val all = InetAddress.getAllByName(host)
            all.isNotEmpty() && all.all(::isPublic)
        } catch (e: UnknownHostException) {
            false
        }

    suspend fun fetch(request: Request): Response? = gate.withPermit {
        withContext(Dispatchers.IO) { send(request) }
    }

    private fun send(request: Request): Response? {
        var connection: HttpURLConnection? = null
        return try {
            if (request.open && !leadsOutside(request.url.host)) return null
            val conn = request.url.openConnection() as HttpURLConnection
            connection = conn
            conn.instanceFollowRedirects = false
            conn.useCaches = false
            conn.connectTimeout = request.timeoutMs.coerceAtMost(10_000)
            conn.readTimeout = request.timeoutMs
            conn.requestMethod = request.method
            conn.setRequestProperty("User-Agent", USER_AGENT)
            for ((k, v) in request.headers) conn.setRequestProperty(k, v)
            val body = request.body
            if (body != null) {
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(body.size)
                conn.outputStream.use { it.write(body) }
            }
            val status = conn.responseCode
            val stream = if (status >= 400) conn.errorStream else conn.inputStream
            val bytes = stream?.use { read(it, if (request.binary) MAX_BINARY else MAX_TEXT) } ?: ByteArray(0)
            val text = if (request.binary) Base64.encodeToString(bytes, Base64.NO_WRAP) else String(bytes, Charsets.UTF_8)
            Response(status, text)
        } catch (e: IOException) {
            null
        } catch (e: RuntimeException) {
            null
        } finally {
            connection?.disconnect()
        }
    }

    private fun read(input: InputStream, limit: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        var total = 0
        while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            total += n
            if (total > limit) throw IOException("Response too large")
            out.write(buffer, 0, n)
        }
        return out.toByteArray()
    }

    private const val MAX_URL = 6_000
    private const val MAX_BODY = 600_000
    private const val MAX_TEXT = 8 * 1024 * 1024
    private const val MAX_BINARY = 256 * 1024
    private const val USER_AGENT = "DigamberWallet/1.0"
    private val HEADERS = listOf("Accept", "Content-Type")
    private val SUFFIXES = listOf(".publicnode.com", ".drpc.org")
    private val OPEN_PORTS = setOf(443, 2053, 2083, 2087, 2096, 8443, 8545, 8546, 9545, 9650)
    private val OPEN_HOST = Regex("^[a-z0-9.-]{4,200}$")
    private val LOCAL_NAMES = setOf("localhost", "local", "internal", "intranet", "lan", "home", "arpa", "test", "invalid", "example", "onion")
    private val NODE_METHOD = Regex("^(eth|net|web3)_[A-Za-z0-9]{1,48}$")
    private const val LOGO_HOST = "raw.githubusercontent.com"
    private val LOGO_PATH = Regex("^/trustwallet/assets/master/blockchains/[a-z]{2,20}/assets/[A-Za-z0-9]{20,64}/logo\\.png$")
}
