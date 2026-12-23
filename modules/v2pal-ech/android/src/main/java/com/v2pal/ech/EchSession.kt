package com.v2pal.ech

import android.net.Network
import android.net.InetAddresses
import android.net.ssl.EchConfigList
import android.net.ssl.EchConfigMismatchException
import android.os.SystemClock.elapsedRealtime
import android.util.AtomicFile
import android.util.Base64
import java.io.File
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit.SECONDS
import java.util.concurrent.atomic.AtomicReference

private val hosts = setOf("www.v2ex.com", "edge.v2ex.com", "cdn.v2ex.com", "i.v2ex.co", "i.v2ex.com")

private val dohFallbackUrls = listOf(
  "https://dns.alidns.com/resolve?name=cloudflare-ech.com&type=65",
  "https://223.5.5.5/resolve?name=cloudflare-ech.com&type=65",
  "https://dns.alidns.com/resolve?name=crypto.cloudflare.com&type=65"
)

private val echParamRegex = Regex("""(?:^|\s)ech="([^"]+)"""")
private val ipv4HintRegex = Regex("""(?:^|\s)ipv4hint="([^"]+)"""")
private val ipv6HintRegex = Regex("""(?:^|\s)ipv6hint="([^"]+)"""")

private fun parseFeedUrl(raw: String): HttpUrl {
  val trimmed = raw.trim()
  if (trimmed.isEmpty()) throw IOException("未配置 ECH 路由地址")
  val parsed = runCatching { trimmed.toHttpUrl() }.getOrNull()
    ?: throw IOException("ECH 路由地址格式无效")
  if (!parsed.isHttps || parsed.username.isNotEmpty() || parsed.password.isNotEmpty()) {
    throw IOException("仅支持 HTTPS ECH 路由地址")
  }
  return parsed
}

private fun HttpUrl.allowed() =
  isHttps && port == 443 && host in hosts && username.isEmpty() && password.isEmpty()

internal fun isAllowedEchUrl(rawUrl: String): Boolean =
  rawUrl.toHttpUrlOrNull()?.allowed() == true

// Only accept the Cloudflare ranges used by this feed. Never resolve a feed value as a name.
private fun candidate(value: String): InetAddress? {
  if (!InetAddresses.isNumericAddress(value)) return null
  val ip = InetAddresses.parseNumericAddress(value)
  val bytes = ip.address.map { it.toInt() and 255 }
  return ip.takeIf {
    when (bytes.size) {
      4 -> (bytes[0] == 172 && bytes[1] in 64..71) ||
        (bytes[0] == 104 && bytes[1] in 16..27) ||
        (bytes[0] == 162 && bytes[1] in 158..159)
      16 -> bytes.take(4) in listOf(listOf(0x26, 6, 0x47, 0), listOf(0x2a, 6, 0x98, 0xc1))
      else -> false
    }
  }
}

private fun buildSyntheticFeedJson(
  echBase64: String,
  ips: List<InetAddress>,
  ttlSeconds: Long,
  source: String
): JSONObject {
  val v4 = JSONArray()
  val v6 = JSONArray()
  ips.forEach { ip ->
    val addr = ip.hostAddress ?: return@forEach
    if (ip.address.size == 4) v4.put(addr) else v6.put(addr)
  }
  val route = JSONObject()
    .put("name", "v2ex.com")
    .put("wildcard", true)
    .put("v4", v4)
    .put("v6", v6)
    .put("ech", echBase64)
    .put("ttl", ttlSeconds)
  return JSONObject()
    .put("ttl", ttlSeconds)
    .put("max_stale", 86400)
    .put("source", source)
    .put("routes", JSONArray().put(route))
}

private data class Feed(
  val data: JSONObject, val fetched: Long, val expires: Long, val until: Long,
  val ips: List<InetAddress>, val tls: EchTls, val local: Boolean,
  val source: String = "feed", var saved: Boolean = local
) {
  fun hasIps() = ips.isNotEmpty()
  fun usable(now: Long) = now >= fetched && now < until
}

private data class Route(
  val network: Network?,
  val nodes: List<Pair<InetAddress, Long>>,
  val manual: Boolean,
  val total: Int,
  val client: OkHttpClient
)

@android.annotation.TargetApi(37)
internal class EchSession(
  file: File,
  private val feedUrlProvider: () -> String,
  private val activeNetwork: () -> Network?
) {
  private val disk = AtomicFile(file)
  private var loaded = false
  private var retryAt = 0L
  private var failed = false
  private var forceRefresh = false
  private val bootstrap = OkHttpClient.Builder().followRedirects(false).callTimeout(6, SECONDS).build()
  private val probes = Executors.newFixedThreadPool(3)
  private val sockets = ConcurrentHashMap.newKeySet<Socket>()
  private val calls = ConcurrentHashMap<String, Call>()
  private val lock = Any()
  private var feed: Feed? = null
  @Volatile private var closed = false
  @Volatile private var cached: Route? = null

  fun close() {
    closed = true
    bootstrap.dispatcher.cancelAll()
    probes.shutdownNow().forEach { (it as? java.util.concurrent.Future<*>)?.cancel(true) }
    sockets.forEach { runCatching { it.close() } }
    calls.values.forEach { it.cancel() }
    cached?.client?.connectionPool?.evictAll()
    bootstrap.connectionPool.evictAll()
  }

  fun cancel(id: String) { calls[id]?.cancel() }

  private fun measure(
    ip: InetAddress,
    tls: EchTls,
    retrySlot: AtomicReference<EchConfigList?>
  ): Pair<InetAddress, Long>? {
    val raw = Socket(Proxy.NO_PROXY)
    sockets.add(raw)
    try {
      if (closed) return null
      val start = elapsedRealtime()
      raw.connect(InetSocketAddress(ip, 443), 1800)
      raw.soTimeout = 2000
      tls.createSocket(raw, "www.v2ex.com", 443, true).use { socket ->
        socket.startHandshake()
        return ip to (elapsedRealtime() - start)
      }
    } catch (mismatch: EchConfigMismatchException) {
      if (mismatch.hasRetryConfigList()) {
        mismatch.retryConfigList?.let { retrySlot.compareAndSet(null, it) }
      }
      return null
    } catch (_: IOException) {
      return null
    } finally {
      sockets.remove(raw)
      raw.close()
    }
  }

  private fun fetchFeed(): Feed {
    val targetUrl = parseFeedUrl(feedUrlProvider())
    val json = bootstrap.newCall(Request.Builder().url(targetUrl).build()).execute().use {
      if (!it.isSuccessful) throw IOException("获取 ECH 配置失败")
      val source = requireNotNull(it.body).source()
      if (source.request(65537)) throw IOException("ECH 配置过大")
      JSONObject(source.readUtf8())
    }
    return parseFeed(json, System.currentTimeMillis(), false, "feed")
  }

  private fun fetchDohFallback(existingIps: List<InetAddress>): Feed {
    var lastError: Exception? = null
    for (dohUrl in dohFallbackUrls) {
      if (closed) break
      try {
        val json = bootstrap.newCall(
          Request.Builder().url(dohUrl).header("Accept", "application/dns-json").build()
        ).execute().use { response ->
          if (!response.isSuccessful) throw IOException("DoH 查询失败 (${response.code})")
          val source = requireNotNull(response.body).source()
          if (source.request(65537)) throw IOException("DoH 响应过大")
          JSONObject(source.readUtf8())
        }
        val parsed = parseDohJson(json, existingIps, System.currentTimeMillis())
        if (parsed != null) return parsed
      } catch (e: Exception) {
        if (e is InterruptedException) throw e
        lastError = e
      }
    }
    throw lastError ?: IOException("DoH 兜底获取 ECH 配置失败")
  }

  private fun parseDohJson(json: JSONObject, existingIps: List<InetAddress>, now: Long): Feed? {
    if (json.optInt("Status", -1) != 0) return null
    val answers = json.optJSONArray("Answer") ?: return null
    for (i in 0 until answers.length()) {
      val item = answers.optJSONObject(i) ?: continue
      if (item.optInt("type", -1) != 65) continue
      val data = item.optString("data")
      val ech = echParamRegex.find(data)?.groupValues?.getOrNull(1)?.trim() ?: continue
      val dohIps = buildList {
        ipv4HintRegex.find(data)?.groupValues?.getOrNull(1)?.split(",")
          ?.mapNotNull { candidate(it.trim()) }?.let { addAll(it) }
        ipv6HintRegex.find(data)?.groupValues?.getOrNull(1)?.split(",")
          ?.mapNotNull { candidate(it.trim()) }?.let { addAll(it) }
      }
      val mergedIps = (existingIps + dohIps).distinct().take(12)
      if (mergedIps.isEmpty()) continue
      val ttl = item.optLong("TTL", 600L).coerceIn(300L, 3600L)
      val synthetic = buildSyntheticFeedJson(ech, mergedIps, ttl, "doh")
      return parseFeed(synthetic, now, false, "doh")
    }
    return null
  }

  private fun parseFeed(
    json: JSONObject,
    now: Long,
    local: Boolean,
    sourceOverride: String? = null
  ): Feed {
    require(now in 1..System.currentTimeMillis())
    val routes = json.getJSONArray("routes")
    val entries = (0 until routes.length()).map { routes.getJSONObject(it) }
    val entry = entries.firstOrNull { it.optString("name") in setOf("v2ex.com", "www.v2ex.com") }
      ?: entries.firstOrNull { it.optString("name") == "linux.do" }
      ?: entries.first { it.optString("ech").isNotEmpty() }
    val ttl = minOf(3600L, json.getLong("ttl"), entry.getLong("ttl"))
    require(ttl > 0)
    val config = EchConfigList.fromBytes(Base64.decode(entry.getString("ech"), Base64.NO_WRAP))
    val tls = EchTls(bootstrap.sslSocketFactory, config)
    val ips = listOf("v4", "v6").flatMap { key ->
      val list = entry.optJSONArray(key) ?: return@flatMap emptyList()
      (0 until minOf(list.length(), 6)).mapNotNull { candidate(list.optString(it)) }
    }.distinct()
    require(ips.isNotEmpty())
    val expires = now + ttl * 1000
    val stale = json.optLong("max_stale", 0).coerceIn(0, 86400)
    val source = sourceOverride ?: json.optString("source").ifEmpty { "feed" }
    return Feed(json, now, expires, expires + stale * 1000, ips, tls, local, source)
  }

  private fun withRetryConfig(base: Feed, retryConfig: EchConfigList): Feed {
    val now = System.currentTimeMillis()
    val echBase64 = Base64.encodeToString(retryConfig.toBytes(), Base64.NO_WRAP)
    val synthetic = buildSyntheticFeedJson(echBase64, base.ips, 3600L, "retry")
    return parseFeed(synthetic, now, false, "retry")
  }

  private fun restore() {
    if (loaded) return
    loaded = true
    feed = runCatching {
      require(disk.baseFile.length() in 1..131072L)
      val record = JSONObject(String(disk.readFully(), Charsets.UTF_8))
      parseFeed(record.getJSONObject("data"), record.getLong("fetched"), true)
    }.getOrNull()
  }

  private fun save(value: Feed) {
    value.saved = runCatching {
      val record = JSONObject().put("data", value.data).put("fetched", value.fetched)
      val stream = disk.startWrite()
      try {
        stream.write(record.toString().toByteArray())
        disk.finishWrite(stream)
      } catch (e: Exception) {
        disk.failWrite(stream)
        throw e
      }
    }.isSuccess
  }

  fun clearCache(): Map<String, Any> = synchronized(lock) {
    disk.delete()
    check(!disk.baseFile.exists())
    cached?.client?.connectionPool?.evictAll()
    cached = null
    feed = null
    loaded = true
    failed = false
    forceRefresh = false
    retryAt = 0
    emptyMap()
  }

  private fun rankOnce(
    value: Feed,
    retrySlot: AtomicReference<EchConfigList?>
  ): List<Pair<InetAddress, Long>> {
    val tasks = value.ips.map { ip -> java.util.concurrent.Callable { measure(ip, value.tls, retrySlot) } }
    return probes.invokeAll(tasks, 6, SECONDS)
      .mapNotNull { if (it.isCancelled) null else it.get() }.sortedBy { it.second }
  }

  private fun rankWithSelfHeal(value: Feed): Pair<Feed, List<Pair<InetAddress, Long>>> {
    val retrySlot = AtomicReference<EchConfigList?>(null)
    val nodes = rankOnce(value, retrySlot)
    if (!closed && nodes.isNotEmpty()) {
      return value to nodes
    }
    val retryConfig = retrySlot.get()
    if (!closed && retryConfig != null) {
      val healed = withRetryConfig(value, retryConfig)
      val healedNodes = rankOnce(healed, AtomicReference(null))
      if (!closed && healedNodes.isNotEmpty()) {
        return healed to healedNodes
      }
    }
    throw IOException("无可用 ECH 节点")
  }

  private fun route(force: Boolean = false, reselect: Boolean = false, selection: String? = null): Route = synchronized(lock) {
    check(!closed)
    val network = activeNetwork()
    restore()
    val now = System.currentTimeMillis()
    val previous = cached?.takeIf { it.network == network }
    val cachedFeed = feed?.takeIf { it.hasIps() }
    val valid = previous?.takeIf { cachedFeed != null && cachedFeed.usable(now) }
    val refresh = force || forceRefresh || cachedFeed == null || (now >= cachedFeed.expires && now >= retryAt)
    if (!refresh && !reselect && selection == null && valid != null) return valid
    if (selection != null && valid == null) throw IOException("节点已过期，请重新测速")

    var resolved: Pair<Feed, List<Pair<InetAddress, Long>>>? = null
    var refreshedFromPrimary = false

    if (selection == null && refresh) {
      try {
        val next = fetchFeed()
        resolved = rankWithSelfHeal(next)
        refreshedFromPrimary = true
      } catch (e: Exception) {
        failed = true
        if (closed || e is InterruptedException) throw e
      }
    }

    if (selection == null && resolved == null && cachedFeed != null) {
      // Discard the previous connection before validating or self-healing the cached key.
      cached?.client?.connectionPool?.evictAll()
      cached = null
      forceRefresh = true
      resolved = runCatching { rankWithSelfHeal(cachedFeed) }.getOrNull()
    }

    if (selection == null && resolved == null) {
      val dohFeed = fetchDohFallback(cachedFeed?.ips.orEmpty())
      resolved = rankWithSelfHeal(dohFeed)
    }

    val nextFeed = resolved?.first ?: requireNotNull(cachedFeed)
    val tls = nextFeed.tls
    val nodes = if (selection != null) requireNotNull(valid).nodes else requireNotNull(resolved).second
    check(!closed && activeNetwork() == network)
    val preferred = selection ?: previous?.takeIf { it.manual }?.let { it.nodes.first().first.hostAddress }
    val pinned = nodes.find { it.first.hostAddress == preferred }
    require(selection.isNullOrEmpty() || pinned != null)
    val ordered = if (pinned == null) nodes.sortedBy { it.second } else listOf(pinned) + nodes.filterNot { it == pinned }
    val addresses = if (pinned != null) listOf(pinned.first) else ordered.take(3).map { it.first }
    val client = OkHttpClient.Builder()
      .proxy(Proxy.NO_PROXY)
      .dns(object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
          if (hostname !in hosts) throw java.net.UnknownHostException(hostname)
          return addresses
        }
      })
      .sslSocketFactory(tls, requireNotNull(bootstrap.x509TrustManager))
      .connectionSpecs(listOf(ConnectionSpec.Builder(ConnectionSpec.MODERN_TLS).tlsVersions(TlsVersion.TLS_1_3).build()))
      .followSslRedirects(false)
      .addNetworkInterceptor { chain ->
        val request = chain.request()
        if (!request.url.allowed()) throw IOException("禁止跳转到 ECH 范围之外")
        if (request.header("Cookie") != null &&
          (request.url.host == "i.v2ex.co") != (chain.call().request().url.host == "i.v2ex.co")) {
          throw IOException("禁止跨站转发 Cookie")
        }
        chain.proceed(request)
      }
      .connectTimeout(3, SECONDS)
      .build()
    cached?.client?.connectionPool?.evictAll()
    if (refreshedFromPrimary) {
      save(nextFeed)
      failed = false
      retryAt = 0
    } else if (selection == null) {
      if (nextFeed !== cachedFeed) {
        save(nextFeed)
      }
      if (refresh) {
        retryAt = System.currentTimeMillis() + 60000
      }
    }
    if (selection == null) forceRefresh = false
    feed = nextFeed
    Route(network, ordered, pinned != null, nextFeed.ips.size, client).also { cached = it }
  }

  fun status(refresh: Boolean, reselect: Boolean, selection: String? = null): Map<String, Any> = synchronized(lock) {
    restore()
    val current = if (refresh || reselect || selection != null) route(refresh, reselect, selection)
      else cached?.takeIf { it.network == activeNetwork() && feed?.hasIps() == true }
    val info = mutableMapOf<String, Any>()
    feed?.let {
      info["cache"] = mapOf("fetched" to it.fetched, "expires" to it.expires, "until" to it.until,
        "local" to (it.local || failed), "saved" to it.saved, "failed" to failed, "source" to it.source)
    }
    val node = current?.nodes?.firstOrNull() ?: return info
    info + mapOf(
      "ip" to node.first.hostAddress.orEmpty(), "latency" to node.second.toInt(),
      "manual" to current.manual, "total" to current.total,
      "nodes" to current.nodes.sortedBy { it.second }.map {
        mapOf("ip" to it.first.hostAddress.orEmpty(), "latency" to it.second.toInt())
      }
    )
  }

  fun newImageCall(url: String, headers: Map<String, String>): Call {
    val target = url.toHttpUrl()
    require(target.allowed())
    val req = Request.Builder().url(target)
    headers.forEach { (key, value) ->
      if (!key.equals("Host", true) && !key.equals("Cookie", true)) {
        req.header(key, value)
      }
    }
    if (headers.keys.none { it.equals("User-Agent", true) }) {
      req.header("User-Agent", "V2Pal/Android")
    }
    if (headers.keys.none { it.equals("Accept", true) }) {
      req.header("Accept", "image/*,*/*;q=0.8")
    }
    val selected = route()
    return selected.client.newBuilder()
      .cookieJar(CookieJar.NO_COOKIES)
      .retryOnConnectionFailure(true)
      .build()
      .newCall(req.build())
  }

  fun request(id: String, url: String, method: String, headers: Map<String, String>, body: String?,
              jar: CookieJar, binary: Boolean, cancelled: () -> Boolean): Map<String, Any> {
    val target = url.toHttpUrl()
    require(target.allowed() && method in setOf("GET", "POST", "PUT", "DELETE", "PATCH"))
    val req = Request.Builder().url(target)
    headers.forEach { (key, value) -> if (!key.equals("Host", true)) req.header(key, value) }
    if (headers.keys.none { it.equals("User-Agent", true) }) {
      req.header("User-Agent", "V2Pal/Android")
    }
    req.method(method, if (method == "GET") null else (body ?: "").toRequestBody())
    if (cancelled()) throw IOException("请求已取消")
    val selected = route()
    val call = selected.client.newBuilder().cookieJar(jar)
      .retryOnConnectionFailure(method == "GET").build().newCall(req.build())
    calls[id] = call
    try {
      if (closed || cancelled()) throw IOException("请求已取消")
      return call.execute().use { response ->
        val data = requireNotNull(response.body)
        mapOf(
          "status" to response.code,
          "url" to response.request.url.toString(),
          "headers" to response.headers.names().associateWith { name ->
            if (name.equals("Set-Cookie", ignoreCase = true)) {
              response.headers.values(name).joinToString(", ")
            } else {
              response.header(name).orEmpty()
            }
          },
          "data" to if (binary) Base64.encodeToString(data.bytes(), Base64.NO_WRAP) else data.string()
        )
      }
    } catch (error: IOException) {
      // Never replay a submitted action. Refresh the config for the next independent request.
      if (!call.isCanceled()) synchronized(lock) {
        if (cached === selected) {
          cached = null
          forceRefresh = true
          selected.client.connectionPool.evictAll()
        }
      }
      throw error
    } finally {
      calls.remove(id)
    }
  }
}
