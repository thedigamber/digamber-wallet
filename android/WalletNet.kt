package `in`.digamber.vault

import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URISyntaxException
import java.net.URL

/**
 * When Digamber's server cannot be reached, Digamber Wallet asks the blockchain services directly
 * through the app ({"op":"http"} on the dvKeys bridge). Only https addresses of the fixed list of
 * public services below are allowed, without cookies and without following redirects.
 */
object WalletNet {

    class Request(
        val url: URL,
        val method: String,
        val headers: Map<String, String>,
        val body: String?,
        val timeoutMs: Int,
        val binary: Boolean,
    )

    class Response(val status: Int, val body: String)

    private val gate = Semaphore(6)

    fun parse(json: JSONObject): Request? {
        val text = json.optString("url")
        if (text.length > MAX_URL) return null
        val uri = try {
            URI(text)
        } catch (e: URISyntaxException) {
            return null
        }
        if (!allowed(uri)) return null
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
        val body = if (json.has("body") && !json.isNull("body")) json.optString("body") else null
        if (body != null && (method != "POST" || body.length > MAX_BODY)) return null
        val timeout = json.optInt("timeout", 12_000).coerceIn(1_000, 20_000)
        return try {
            Request(uri.toURL(), method, headers, body, timeout, json.optBoolean("binary", false))
        } catch (e: IllegalArgumentException) {
            null
        } catch (e: java.net.MalformedURLException) {
            null
        }
    }

    fun allowed(uri: URI): Boolean {
        if (!uri.scheme.equals("https", ignoreCase = true) || uri.rawUserInfo != null) return false
        if (uri.port != -1 && uri.port != 443) return false
        val host = uri.host?.lowercase() ?: return false
        if (host == LOGO_HOST) return LOGO_PATH.matches(uri.rawPath ?: "")
        return host in HOSTS || SUFFIXES.any { host.endsWith(it) && host.length > it.length }
    }

    suspend fun fetch(request: Request): Response? = gate.withPermit {
        withContext(Dispatchers.IO) { send(request) }
    }

    private fun send(request: Request): Response? {
        var connection: HttpURLConnection? = null
        return try {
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
                val bytes = body.toByteArray(Charsets.UTF_8)
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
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

    private const val MAX_URL = 2_048
    private const val MAX_BODY = 600_000
    private const val MAX_TEXT = 8 * 1024 * 1024
    private const val MAX_BINARY = 256 * 1024
    private const val USER_AGENT = "DigamberWallet/1.0"
    private val HEADERS = listOf("Accept", "Content-Type")
    private val SUFFIXES = listOf(".publicnode.com", ".drpc.org")
    private val HOSTS = setOf(
        "bsc-dataseed.bnbchain.org", "opbnb-mainnet-rpc.bnbchain.org", "mainnet.base.org", "arb1.arbitrum.io",
        "mainnet.optimism.io", "api.avax.network", "rpc.linea.build", "mainnet.era.zksync.io", "rpc.scroll.io",
        "rpc.mantle.xyz", "rpc.blast.io", "rpc.soniclabs.com", "rpc.gnosischain.com", "forno.celo.org",
        "evm.cronos.org", "mainnet.unichain.org", "rpc.berachain.com", "evm-rpc.sei-apis.com", "rpc.hyperliquid.xyz",
        "rpc.monad.xyz", "rpc.plasma.to", "evm.kava.io", "rpc.api.moonbeam.network", "andromeda.metis.io",
        "mainnet.mode.network", "pacific-rpc.manta.network", "rpc.zora.energy", "rpc.mainnet.taiko.xyz",
        "rpc-gel.inkonchain.com", "rpc.soneium.org", "worldchain-mainnet.g.alchemy.com", "api.mainnet.abs.xyz",
        "api.roninchain.com", "rpc.apechain.com", "public-en.node.kaia.io", "rpcapi.fantom.network",
        "rpc.fantom.network", "mempool.space", "blockstream.info", "litecoinspace.org", "doge1.trezor.io",
        "doge2.trezor.io", "api.blockcypher.com", "api.mainnet-beta.solana.com", "api.trongrid.io", "coins.llama.fi",
        "api.binance.com", "data-api.binance.vision", "open.er-api.com",
    )
    private const val LOGO_HOST = "raw.githubusercontent.com"
    private val LOGO_PATH = Regex("^/trustwallet/assets/master/blockchains/[a-z]{2,20}/assets/[A-Za-z0-9]{20,64}/logo\\.png$")
}
