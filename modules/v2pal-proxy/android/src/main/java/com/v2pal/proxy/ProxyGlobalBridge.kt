package com.v2pal.proxy

import android.content.Context
import androidx.webkit.ProxyConfig as WebViewProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewFeature
import com.bumptech.glide.Glide
import com.bumptech.glide.Priority
import com.bumptech.glide.load.DataSource
import com.bumptech.glide.load.HttpException
import com.bumptech.glide.load.Options
import com.bumptech.glide.load.data.DataFetcher
import com.bumptech.glide.load.model.GlideUrl
import com.bumptech.glide.load.model.ModelLoader
import com.bumptech.glide.load.model.ModelLoaderFactory
import com.bumptech.glide.load.model.MultiModelLoaderFactory
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Credentials
import okhttp3.Response
import okhttp3.ResponseBody
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.lang.reflect.Method
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.Executors

/**
 * Local loopback HTTP CONNECT relay for Android WebView (`ProxyController.setProxyOverride`).
 * Supports forwarding to authenticated HTTP, HTTPS (TLS), and SOCKS5 upstream proxies.
 */
internal class LocalConnectRelay(val config: ProxyConfig) {
  private val serverSocket = ServerSocket(0, 50, InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)))
  private val acceptExecutor = Executors.newSingleThreadExecutor()
  private val workerExecutor = Executors.newCachedThreadPool()
  @Volatile private var closed = false

  val port: Int get() = serverSocket.localPort

  init {
    acceptExecutor.execute {
      while (!closed) {
        val client = try {
          serverSocket.accept()
        } catch (_: IOException) {
          break
        }
        workerExecutor.execute { handleClient(client) }
      }
    }
  }

  fun close() {
    if (closed) return
    closed = true
    runCatching { serverSocket.close() }
    acceptExecutor.shutdownNow()
    workerExecutor.shutdownNow()
  }

  private fun handleClient(client: Socket) {
    client.use { clientSock ->
      runCatching {
        clientSock.soTimeout = 30_000
        val input = clientSock.getInputStream()
        val output = clientSock.getOutputStream()
        val headerBytes = readHeaders(input) ?: return
        val headerStr = headerBytes.toString(Charsets.ISO_8859_1)
        val firstLine = headerStr.substringBefore("\r\n")
        val parts = firstLine.split(" ")
        if (parts.size < 2 || !parts[0].equals("CONNECT", ignoreCase = true)) {
          output.write("HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\n\r\n".toByteArray())
          output.flush()
          return
        }

        val authority = parts[1]
        val colonIdx = authority.lastIndexOf(':')
        if (colonIdx <= 0 || colonIdx >= authority.length - 1) {
          output.write("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n".toByteArray())
          output.flush()
          return
        }
        val targetHost = authority.substring(0, colonIdx)
        val targetPort = authority.substring(colonIdx + 1).toIntOrNull()
        if (targetPort == null || targetPort !in 1..65535 || isLoopbackHost(targetHost)) {
          output.write("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n".toByteArray())
          output.flush()
          return
        }

        val upstream = openUpstreamTunnel(targetHost, targetPort)
        if (upstream == null) {
          output.write("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n".toByteArray())
          output.flush()
          return
        }

        upstream.use { upSock ->
          output.write("HTTP/1.1 200 Connection Established\r\n\r\n".toByteArray())
          output.flush()
          clientSock.soTimeout = 0
          upSock.soTimeout = 0

          val upToClient = workerExecutor.submit {
            pipe(upSock.getInputStream(), output)
            runCatching { clientSock.shutdownOutput() }
          }
          pipe(input, upSock.getOutputStream())
          runCatching { upSock.shutdownOutput() }
          runCatching { upToClient.get() }
        }
      }
    }
  }

  private fun openUpstreamTunnel(targetHost: String, targetPort: Int): Socket? {
    val cleanProxyHost = stripBrackets(config.host)
    return when (config.scheme) {
      ProxyScheme.SOCKS5 -> {
        val factory = Socks5SocketFactory(cleanProxyHost, config.port, config.username, config.password)
        val sock = factory.createSocket()
        sock.connect(InetSocketAddress.createUnresolved(targetHost, targetPort), 15_000)
        sock
      }
      ProxyScheme.HTTP, ProxyScheme.HTTPS -> {
        val sock = if (config.scheme == ProxyScheme.HTTPS) {
          HttpsProxySocketFactory(cleanProxyHost).createSocket()
        } else {
          Socket()
        }
        try {
          sock.connect(InetSocketAddress(cleanProxyHost, config.port), 15_000)
          sock.soTimeout = 15_000
          val authority = "$targetHost:$targetPort"
          val req = StringBuilder()
            .append("CONNECT ").append(authority).append(" HTTP/1.1\r\n")
            .append("Host: ").append(authority).append("\r\n")
          if (config.username.isNotEmpty()) {
            val cred = Credentials.basic(config.username, config.password)
            req.append("Proxy-Authorization: ").append(cred).append("\r\n")
          }
          req.append("Proxy-Connection: Keep-Alive\r\n\r\n")
          val upOut = sock.getOutputStream()
          upOut.write(req.toString().toByteArray(Charsets.ISO_8859_1))
          upOut.flush()

          val respBytes = readHeaders(sock.getInputStream())
          val statusLine = respBytes?.toString(Charsets.ISO_8859_1)?.substringBefore("\r\n") ?: ""
          val statusCode = statusLine.split(" ").getOrNull(1)?.toIntOrNull() ?: 0
          if (statusCode !in 200..299) {
            runCatching { sock.close() }
            return null
          }
          sock
        } catch (_: Exception) {
          runCatching { sock.close() }
          null
        }
      }
    }
  }

  private fun readHeaders(input: InputStream): ByteArray? {
    val buf = ByteArrayOutputStream(512)
    var state = 0
    while (buf.size() < 16_384) {
      val b = input.read()
      if (b == -1) return null
      buf.write(b)
      state = when {
        state == 0 && b == '\r'.code -> 1
        state == 1 && b == '\n'.code -> 2
        state == 2 && b == '\r'.code -> 3
        state == 3 && b == '\n'.code -> return buf.toByteArray()
        b == '\r'.code -> 1
        else -> 0
      }
    }
    return null
  }

  private fun pipe(input: InputStream, output: OutputStream) {
    val buf = ByteArray(16_384)
    try {
      while (true) {
        val read = input.read(buf)
        if (read <= 0) break
        output.write(buf, 0, read)
        output.flush()
      }
    } catch (_: IOException) {
      // connection closed
    }
  }
}

internal object ProxyWebViewController {
  @Volatile private var applied = false

  fun apply(port: Int) {
    runCatching {
      if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) return
      val proxyConfig = WebViewProxyConfig.Builder()
        .addProxyRule("http://127.0.0.1:$port")
        .addDirect()
        .build()
      ProxyController.getInstance().setProxyOverride(proxyConfig, { it.run() }, {})
      applied = true
    }
  }

  fun clear() {
    if (!applied) return
    applied = false
    runCatching {
      if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) return
      ProxyController.getInstance().clearProxyOverride({ it.run() }, {})
    }
  }
}

private class ProxyImageDataFetcher(
  private val url: String,
  private val headers: Map<String, String>,
  private val sessionProvider: () -> ProxySession
) : DataFetcher<InputStream> {
  @Volatile private var call: Call? = null
  private var stream: InputStream? = null
  private var responseBody: ResponseBody? = null

  override fun loadData(priority: Priority, callback: DataFetcher.DataCallback<in InputStream>) {
    try {
      val currentCall = sessionProvider().newImageCall(url, headers)
      call = currentCall
      currentCall.enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) {
          callback.onLoadFailed(e)
        }

        override fun onResponse(call: Call, response: Response) {
          val body = response.body
          if (response.isSuccessful && body != null) {
            responseBody = body
            stream = body.byteStream()
            callback.onDataReady(stream)
          } else {
            response.close()
            callback.onLoadFailed(HttpException(response.message, response.code))
          }
        }
      })
    } catch (e: Exception) {
      callback.onLoadFailed(e)
    }
  }

  override fun cleanup() {
    runCatching { stream?.close() }
    runCatching { responseBody?.close() }
    stream = null
    responseBody = null
  }

  override fun cancel() {
    call?.cancel()
  }

  override fun getDataClass(): Class<InputStream> = InputStream::class.java
  override fun getDataSource(): DataSource = DataSource.REMOTE
}

private class ProxyGlideUrlLoader(
  private val isGlobalEnabled: () -> Boolean,
  private val sessionProvider: () -> ProxySession
) : ModelLoader<GlideUrl, InputStream> {
  override fun handles(model: GlideUrl): Boolean =
    isGlobalEnabled() && isAllowedGlobalProxyUrl(model.toStringUrl())

  override fun buildLoadData(
    model: GlideUrl,
    width: Int,
    height: Int,
    options: Options
  ): ModelLoader.LoadData<InputStream> =
    ModelLoader.LoadData(
      model,
      ProxyImageDataFetcher(model.toStringUrl(), model.headers, sessionProvider)
    )

  class Factory(
    private val isGlobalEnabled: () -> Boolean,
    private val sessionProvider: () -> ProxySession
  ) : ModelLoaderFactory<GlideUrl, InputStream> {
    override fun build(multiFactory: MultiModelLoaderFactory): ModelLoader<GlideUrl, InputStream> =
      ProxyGlideUrlLoader(isGlobalEnabled, sessionProvider)

    override fun teardown() = Unit
  }
}

private class ProxyGlideWrapperLoader(
  private val getGlideUrlMethod: Method,
  private val isGlobalEnabled: () -> Boolean,
  private val sessionProvider: () -> ProxySession
) : ModelLoader<Any, InputStream> {
  private fun extractGlideUrl(model: Any): GlideUrl? =
    runCatching { getGlideUrlMethod.invoke(model) as? GlideUrl }.getOrNull()

  override fun handles(model: Any): Boolean {
    if (!isGlobalEnabled()) return false
    val glideUrl = extractGlideUrl(model) ?: return false
    return isAllowedGlobalProxyUrl(glideUrl.toStringUrl())
  }

  override fun buildLoadData(
    model: Any,
    width: Int,
    height: Int,
    options: Options
  ): ModelLoader.LoadData<InputStream>? {
    val glideUrl = extractGlideUrl(model) ?: return null
    return ModelLoader.LoadData(
      glideUrl,
      ProxyImageDataFetcher(glideUrl.toStringUrl(), glideUrl.headers, sessionProvider)
    )
  }

  class Factory(
    private val getGlideUrlMethod: Method,
    private val isGlobalEnabled: () -> Boolean,
    private val sessionProvider: () -> ProxySession
  ) : ModelLoaderFactory<Any, InputStream> {
    override fun build(multiFactory: MultiModelLoaderFactory): ModelLoader<Any, InputStream> =
      ProxyGlideWrapperLoader(getGlideUrlMethod, isGlobalEnabled, sessionProvider)

    override fun teardown() = Unit
  }
}

internal object ProxyGlideImageRegistry {
  @Volatile private var registered = false
  @Volatile private var ownerToken: Int = 0
  @Volatile private var globalEnabledProvider: () -> Boolean = { false }
  @Volatile private var sessionProvider: (() -> ProxySession)? = null

  private fun currentGlobalEnabled(): Boolean = globalEnabledProvider()

  private fun currentSession(): ProxySession =
    sessionProvider?.invoke() ?: throw IOException("代理会话不可用")

  @Suppress("UNCHECKED_CAST")
  fun ensureRegistered(
    owner: Any,
    context: Context,
    isGlobalEnabled: () -> Boolean,
    sessionProvider: () -> ProxySession
  ) {
    synchronized(this) {
      ownerToken = System.identityHashCode(owner)
      globalEnabledProvider = isGlobalEnabled
      this.sessionProvider = sessionProvider
      if (registered) return
      runCatching {
        val registry = Glide.get(context.applicationContext).registry
        registry.prepend(
          GlideUrl::class.java,
          InputStream::class.java,
          ProxyGlideUrlLoader.Factory(::currentGlobalEnabled, ::currentSession)
        )
        runCatching {
          val wrapperClass = Class.forName("expo.modules.image.okhttp.GlideUrlWrapper") as Class<Any>
          val getGlideUrlMethod = wrapperClass.getMethod("getGlideUrl")
          registry.prepend(
            wrapperClass,
            InputStream::class.java,
            ProxyGlideWrapperLoader.Factory(getGlideUrlMethod, ::currentGlobalEnabled, ::currentSession)
          )
        }
        registered = true
      }
    }
  }

  fun detach(owner: Any) {
    synchronized(this) {
      if (ownerToken != System.identityHashCode(owner)) return
      ownerToken = 0
      globalEnabledProvider = { false }
      sessionProvider = null
    }
  }
}
