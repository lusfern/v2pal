package com.v2pal.proxy

import android.os.SystemClock
import com.facebook.react.modules.network.ForwardingCookieHandler
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import okhttp3.CookieJar
import okhttp3.JavaNetCookieJar
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class V2PalProxyModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext)
  private val store by lazy { ProxyConfigStore(context) }
  private val cookies by lazy { JavaNetCookieJar(ForwardingCookieHandler()) }
  private val executor = Executors.newFixedThreadPool(5)
  private val pending = ConcurrentHashMap.newKeySet<String>()

  @Volatile private var enabledCache: Boolean? = null
  @Volatile private var session: ProxySession? = null
  @Volatile private var webViewRelay: LocalConnectRelay? = null

  @Synchronized
  private fun isEnabled(): Boolean =
    enabledCache ?: store.isEnabled().also { enabledCache = it }

  @Synchronized
  private fun resetSession() {
    session?.close()
    session = null
  }

  @Synchronized
  private fun stopWebViewRelay() {
    webViewRelay?.close()
    webViewRelay = null
    ProxyWebViewController.clear()
  }

  @Synchronized
  private fun syncGlobalIntegrations() {
    if (isEnabled()) {
      val config = store.loadConfig()
      if (!config.isValid) {
        stopWebViewRelay()
        return
      }
      ProxyGlideImageRegistry.ensureRegistered(
        owner = this,
        context = context,
        isGlobalEnabled = { isEnabled() },
        sessionProvider = { activeSession() }
      )
      val currentRelay = webViewRelay
      if (currentRelay == null || currentRelay.config != config) {
        currentRelay?.close()
        val created = runCatching { LocalConnectRelay(config) }.getOrNull()
        webViewRelay = created
        if (created != null) {
          ProxyWebViewController.apply(created.port)
        } else {
          ProxyWebViewController.clear()
        }
      }
    } else {
      stopWebViewRelay()
    }
  }

  @Synchronized
  private fun activeSession(): ProxySession {
    check(isEnabled()) { "代理未开启" }
    val config = store.loadConfig()
    val current = session
    if (current != null && current.config == config) {
      return current
    }
    resetSession()
    return ProxySession(config).also { session = it }
  }

  @Synchronized
  private fun setEnabled(value: Boolean) {
    if (value && !store.loadConfig().isValid) {
      return
    }
    store.setEnabled(value)
    enabledCache = value
    if (!value) {
      resetSession()
    }
    syncGlobalIntegrations()
  }

  @Synchronized
  private fun setConfig(
    scheme: String,
    host: String,
    port: Int,
    username: String,
    password: String?,
    passwordMode: String
  ): Map<String, Any> {
    val saved = store.saveConfig(
      scheme = ProxyScheme.parse(scheme),
      host = host,
      port = port,
      username = username,
      password = password,
      passwordMode = PasswordMode.parse(passwordMode)
    )
    resetSession()
    if (!saved.isValid && isEnabled()) {
      store.setEnabled(false)
      enabledCache = false
    }
    syncGlobalIntegrations()
    return saved.toPublicMap()
  }

  override fun definition() = ModuleDefinition {
    Name("V2PalProxy")

    Function("enabled") { isEnabled() }

    Function("supportsHttpsProxy") { true }

    Function("getConfig") { store.loadConfig().toPublicMap() }

    Function("setEnabled") { value: Boolean -> setEnabled(value) }

    Function("setConfig") {
      scheme: String,
      host: String,
      port: Int,
      username: String,
      password: String?,
      passwordMode: String ->
      setConfig(scheme, host, port, username, password, passwordMode)
    }

    AsyncFunction("cancel") { id: String ->
      pending.remove(id)
      session?.cancel(id)
    }

    AsyncFunction("request") {
      id: String,
      url: String,
      method: String,
      headers: Map<String, String>,
      body: String?,
      credentials: Boolean,
      binary: Boolean,
      promise: Promise ->
      val current = try {
        activeSession()
      } catch (err: Exception) {
        promise.reject("ERR_PROXY", err.message ?: "代理未开启", err)
        return@AsyncFunction
      }
      pending.add(id)
      executor.execute {
        try {
          val result = current.request(
            id = id,
            rawUrl = url,
            initialMethod = method,
            initialHeaders = headers,
            initialBody = body,
            cookieJar = if (credentials) cookies else CookieJar.NO_COOKIES,
            credentials = credentials,
            binary = binary,
            isCancelled = { !pending.contains(id) }
          )
          promise.resolve(result)
        } catch (err: Exception) {
          promise.reject("ERR_PROXY", err.message ?: "代理请求失败", err)
        } finally {
          pending.remove(id)
        }
      }
    }

    AsyncFunction("testConnection") {
      scheme: String,
      host: String,
      port: Int,
      username: String,
      password: String?,
      passwordMode: String,
      promise: Promise ->
      val draft = store.resolveDraftConfig(
        scheme = ProxyScheme.parse(scheme),
        host = host,
        port = port,
        username = username,
        password = password,
        passwordMode = PasswordMode.parse(passwordMode)
      )
      executor.execute {
        val startedAt = SystemClock.elapsedRealtime()
        var probe: ProxySession? = null
        try {
          probe = ProxySession(draft, timeoutSeconds = 10)
          val result = probe.request(
            id = "probe-${UUID.randomUUID()}",
            rawUrl = "https://www.v2ex.com/api/site/info.json",
            initialMethod = "GET",
            initialHeaders = mapOf(
              "Accept" to "application/json",
              "Cache-Control" to "no-cache"
            ),
            initialBody = null,
            cookieJar = CookieJar.NO_COOKIES,
            credentials = false,
            binary = false,
            isCancelled = { false }
          )
          val latencyMs = maxOf(1L, SystemClock.elapsedRealtime() - startedAt).toInt()
          val status = (result["status"] as? Int) ?: 0
          val ok = status in 200..399
          promise.resolve(
            mapOf(
              "ok" to ok,
              "latencyMs" to latencyMs,
              "status" to status,
              "error" to if (ok) "" else "目标返回 HTTP $status"
            )
          )
        } catch (err: Exception) {
          val latencyMs = maxOf(1L, SystemClock.elapsedRealtime() - startedAt).toInt()
          promise.resolve(
            mapOf(
              "ok" to false,
              "latencyMs" to latencyMs,
              "status" to 0,
              "error" to (err.message ?: "连接代理失败")
            )
          )
        } finally {
          probe?.close()
        }
      }
    }

    OnCreate {
      if (isEnabled()) {
        syncGlobalIntegrations()
      }
    }

    OnDestroy {
      ProxyGlideImageRegistry.detach(this@V2PalProxyModule)
      stopWebViewRelay()
      resetSession()
      executor.shutdownNow()
    }
  }
}
