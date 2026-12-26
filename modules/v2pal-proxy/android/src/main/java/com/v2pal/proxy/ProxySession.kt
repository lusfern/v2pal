package com.v2pal.proxy

import android.util.Base64
import okhttp3.Authenticator
import okhttp3.Call
import okhttp3.CookieJar
import okhttp3.Credentials
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

private val allowedProxyHosts = setOf(
  "www.v2ex.com",
  "edge.v2ex.com",
  "cdn.v2ex.com",
  "i.v2ex.co",
  "i.v2ex.com"
)

internal fun isLoopbackHost(host: String): Boolean {
  val clean = stripBrackets(host).trim().lowercase()
  return clean.isEmpty() || clean == "localhost" || clean == "127.0.0.1" || clean == "::1" || clean == "0.0.0.0"
}

internal fun HttpUrl.isAllowedGlobalProxyUrl(): Boolean =
  (scheme == "https" || scheme == "http") &&
    username.isEmpty() &&
    password.isEmpty() &&
    !isLoopbackHost(host)

internal fun isAllowedGlobalProxyUrl(rawUrl: String): Boolean {
  val parsed = runCatching { rawUrl.toHttpUrl() }.getOrNull() ?: return false
  return parsed.isAllowedGlobalProxyUrl()
}

private fun HttpUrl.isAllowedProxyUrl(): Boolean =
  isHttps && port == 443 && host.lowercase() in allowedProxyHosts &&
    username.isEmpty() && password.isEmpty()

private object UnresolvedSocksDns : Dns {
  override fun lookup(hostname: String): List<InetAddress> =
    listOf(InetAddress.getByAddress(hostname, byteArrayOf(0, 0, 0, 0)))
}

internal class ProxySession(
  val config: ProxyConfig,
  timeoutSeconds: Long = 30
) {
  private val client: OkHttpClient
  private val activeCalls = ConcurrentHashMap<String, Call>()

  init {
    if (!config.isValid) {
      throw IOException("代理主机或端口配置无效")
    }
    val cleanHost = stripBrackets(config.host)
    val builder = OkHttpClient.Builder()
      .connectTimeout(timeoutSeconds, TimeUnit.SECONDS)
      .readTimeout(timeoutSeconds, TimeUnit.SECONDS)
      .writeTimeout(timeoutSeconds, TimeUnit.SECONDS)
      .followRedirects(false)
      .followSslRedirects(false)
      .retryOnConnectionFailure(false)

    when (config.scheme) {
      ProxyScheme.HTTP -> {
        builder.proxy(Proxy(Proxy.Type.HTTP, InetSocketAddress.createUnresolved(cleanHost, config.port)))
        if (config.username.isNotEmpty()) {
          builder.proxyAuthenticator(buildProxyAuthenticator(config.username, config.password))
        }
      }
      ProxyScheme.HTTPS -> {
        builder.proxy(Proxy(Proxy.Type.HTTP, InetSocketAddress.createUnresolved(cleanHost, config.port)))
        builder.socketFactory(HttpsProxySocketFactory(cleanHost))
        if (config.username.isNotEmpty()) {
          builder.proxyAuthenticator(buildProxyAuthenticator(config.username, config.password))
        }
      }
      ProxyScheme.SOCKS5 -> {
        builder.proxy(Proxy.NO_PROXY)
        builder.dns(UnresolvedSocksDns)
        builder.socketFactory(
          Socks5SocketFactory(cleanHost, config.port, config.username, config.password)
        )
      }
    }

    client = builder.build()
  }

  private fun buildProxyAuthenticator(username: String, password: String): Authenticator {
    val credential = Credentials.basic(username, password)
    return Authenticator { _, response ->
      if (response.request.header("Proxy-Authorization") != null) {
        // Avoid infinite 407 retry loops when credentials are rejected.
        return@Authenticator null
      }
      response.request.newBuilder()
        .header("Proxy-Authorization", credential)
        .build()
    }
  }

  fun cancel(id: String) {
    activeCalls.remove(id)?.cancel()
  }

  fun close() {
    activeCalls.values.forEach { it.cancel() }
    activeCalls.clear()
    client.dispatcher.cancelAll()
    client.connectionPool.evictAll()
    client.dispatcher.executorService.shutdown()
  }

  private fun isUrlAllowed(url: HttpUrl): Boolean =
    url.isAllowedGlobalProxyUrl()

  fun newImageCall(rawUrl: String, headers: Map<String, String>): Call {
    val parsed = runCatching { rawUrl.toHttpUrl() }.getOrNull()
      ?: throw IOException("图片地址格式无效")
    if (!isUrlAllowed(parsed)) {
      throw IOException("图片地址不在代理允许范围内")
    }
    val reqBuilder = Request.Builder().url(parsed).get()
    var hasUserAgent = false
    for ((k, v) in headers) {
      if (k.equals("user-agent", ignoreCase = true)) hasUserAgent = true
      reqBuilder.header(k, v)
    }
    if (!hasUserAgent) {
      reqBuilder.header("User-Agent", "V2Pal/1.0 (Android)")
    }
    return client.newCall(reqBuilder.build())
  }

  fun request(
    id: String,
    rawUrl: String,
    initialMethod: String,
    initialHeaders: Map<String, String>,
    initialBody: String?,
    cookieJar: CookieJar,
    credentials: Boolean,
    binary: Boolean,
    isCancelled: () -> Boolean
  ): Map<String, Any> {
    var currentUrl = runCatching { rawUrl.toHttpUrl() }.getOrNull()
      ?: throw IOException("请求地址格式无效")
    if (!isUrlAllowed(currentUrl)) {
      throw IOException("请求地址不在代理白名单内")
    }

    var method = initialMethod.uppercase()
    var body = initialBody
    val headers = LinkedHashMap(initialHeaders)
    if (headers.keys.none { it.equals("user-agent", ignoreCase = true) }) {
      headers["User-Agent"] = "V2Pal/1.0 (Android)"
    }

    val collectedSetCookies = mutableListOf<String>()
    val requestClient = client.newBuilder().cookieJar(cookieJar).build()

    for (hop in 0..8) {
      if (isCancelled()) throw IOException("请求已取消")
      if (!isUrlAllowed(currentUrl)) throw IOException("重定向目标不在允许范围内")

      val reqBuilder = Request.Builder().url(currentUrl)
      for ((k, v) in headers) {
        if (credentials && k.equals("cookie", ignoreCase = true)) continue
        reqBuilder.header(k, v)
      }

      val requestBody = when {
        method == "GET" || method == "HEAD" -> null
        body != null -> {
          val contentType = headers.entries
            .firstOrNull { it.key.equals("content-type", ignoreCase = true) }
            ?.value?.toMediaTypeOrNull()
          body.toRequestBody(contentType)
        }
        method == "POST" || method == "PUT" || method == "PATCH" -> ByteArray(0).toRequestBody(null)
        else -> null
      }
      reqBuilder.method(method, requestBody)

      val call = requestClient.newCall(reqBuilder.build())
      activeCalls[id] = call
      val response = try {
        call.execute()
      } finally {
        activeCalls.remove(id, call)
      }

      response.use { res ->
        val setCookies = res.headers("Set-Cookie")
        if (setCookies.isNotEmpty()) {
          collectedSetCookies.addAll(setCookies)
        }

        if (res.code == 407) {
          throw IOException("代理认证失败，请检查用户名和密码")
        }

        val location = res.header("Location")
        if (res.code in setOf(301, 302, 303, 307, 308) && !location.isNullOrEmpty()) {
          val nextUrl = currentUrl.resolve(location)
            ?: throw IOException("重定向目标无效")
          if (!isUrlAllowed(nextUrl)) {
            throw IOException("重定向目标不在允许范围内")
          }
          if (res.code == 303 || (method == "POST" && (res.code == 301 || res.code == 302))) {
            method = "GET"
            body = null
            headers.keys.removeAll {
              it.equals("content-type", ignoreCase = true) || it.equals("origin", ignoreCase = true)
            }
          }
          if (!nextUrl.host.equals(currentUrl.host, ignoreCase = true)) {
            if (method != "GET") throw IOException("重定向目标不在允许范围内")
            headers.keys.removeAll {
              it.equals("authorization", ignoreCase = true) ||
                it.equals("cookie", ignoreCase = true) ||
                it.equals("referer", ignoreCase = true)
            }
          }
          currentUrl = nextUrl
          continue
        }

        val outHeaders = LinkedHashMap<String, String>()
        for (name in res.headers.names()) {
          if (name.equals("set-cookie", ignoreCase = true)) continue
          outHeaders[name.lowercase()] = res.headers(name).joinToString(", ")
        }
        if (collectedSetCookies.isNotEmpty()) {
          outHeaders["set-cookie"] = collectedSetCookies.joinToString(", ")
        }

        val rawBytes = res.body?.bytes() ?: ByteArray(0)
        val payload = if (binary) {
          Base64.encodeToString(rawBytes, Base64.NO_WRAP)
        } else {
          rawBytes.toString(Charsets.UTF_8)
        }

        return mapOf(
          "status" to res.code,
          "url" to currentUrl.toString(),
          "headers" to outHeaders,
          "data" to payload
        )
      }
    }

    throw IOException("重定向次数过多")
  }
}
