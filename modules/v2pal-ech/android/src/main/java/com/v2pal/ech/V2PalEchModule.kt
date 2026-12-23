package com.v2pal.ech

import android.net.ConnectivityManager
import android.os.Build
import com.facebook.react.modules.network.ForwardingCookieHandler
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import okhttp3.CookieJar
import okhttp3.JavaNetCookieJar
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class V2PalEchModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext)
  // The opt-in must not be restored by Android Auto Backup on a different device.
  private val marker get() = context.noBackupFilesDir.resolve("v2pal-ech-enabled")
  private val feedUrlFile get() = context.noBackupFilesDir.resolve("v2pal-ech-url")
  @Volatile private var enabled: Boolean? = null
  @Volatile private var feedUrl: String? = null
  @Volatile private var worker: Worker? = null

  @Synchronized
  private fun getFeedUrl(): String = feedUrl ?: runCatching {
    if (feedUrlFile.isFile) feedUrlFile.readText(Charsets.UTF_8).trim() else ""
  }.getOrDefault("").also { feedUrl = it }

  @Synchronized
  private fun setFeedUrl(value: String) {
    val normalized = value.trim()
    val previous = getFeedUrl()
    if (normalized.isEmpty()) {
      feedUrlFile.delete()
    } else {
      feedUrlFile.writeText(normalized, Charsets.UTF_8)
    }
    feedUrl = normalized
    if (previous != normalized) {
      worker?.session?.clearCache()
    }
  }

  @Synchronized
  private fun isEnabled(): Boolean = enabled ?: (Build.VERSION.SDK_INT >= 37 && marker.isFile)
    .also { enabled = it }

  @Synchronized
  private fun setEnabled(value: Boolean) {
    check(Build.VERSION.SDK_INT >= 37)
    if (value) check(marker.createNewFile() || marker.isFile)
    else check(marker.delete() || !marker.exists())
    enabled = value
    if (value) {
      EchGlideImageRegistry.ensureRegistered(this, context, { isEnabled() }, { active().session })
    } else {
      stop()
    }
  }

  @Synchronized
  private fun active(): Worker {
    check(isEnabled())
    worker?.let { return it }
    val connectivity = context.getSystemService(ConnectivityManager::class.java)
    return Worker(
      EchSession(
        context.noBackupFilesDir.resolve("v2pal-ech-v1.json"),
        { getFeedUrl() },
        { connectivity.activeNetwork }
      )
    ).also { worker = it }
  }

  @Synchronized
  private fun stop() {
    worker?.close()
    worker = null
  }

  override fun definition() = ModuleDefinition {
    Name("V2PalEch")
    OnCreate {
      if (isEnabled()) {
        EchGlideImageRegistry.ensureRegistered(this, context, { isEnabled() }, { active().session })
      }
    }
    Function("enabled") { isEnabled() }
    Function("setEnabled") { value: Boolean -> setEnabled(value) }
    Function("getFeedUrl") { getFeedUrl() }
    Function("setFeedUrl") { value: String -> setFeedUrl(value) }
    // Use the same Expo queue as request so an immediate abort cannot overtake registration.
    AsyncFunction("cancel") { id: String -> worker?.cancel(id) }
    AsyncFunction("clearCache") { promise: Promise ->
      val current = active()
      current.submit(null, promise) { current.session.clearCache() }
    }
    AsyncFunction("selectNode") { ip: String, promise: Promise ->
      val current = active()
      current.submit(null, promise) { current.session.status(false, false, ip) }
    }
    AsyncFunction("status") { refresh: Boolean, reselect: Boolean, promise: Promise ->
      val current = active()
      current.submit(null, promise) { current.session.status(refresh, reselect) }
    }
    AsyncFunction("request") { id: String, url: String, method: String, headers: Map<String, String>,
                               body: String?, credentials: Boolean, binary: Boolean, promise: Promise ->
      val current = active()
      current.submit(id, promise) {
        current.session.request(id, url, method, headers, body,
          if (credentials) current.cookies else CookieJar.NO_COOKIES, binary) { current.cancelled(id) }
      }
    }
    OnDestroy {
      EchGlideImageRegistry.detach(this)
      stop()
    }
  }

  private class Worker(val session: EchSession) {
    val cookies by lazy { JavaNetCookieJar(ForwardingCookieHandler()) }
    private val executor = Executors.newFixedThreadPool(5)
    private val pending = ConcurrentHashMap.newKeySet<String>()

    fun cancelled(id: String) = !pending.contains(id)
    fun cancel(id: String) {
      pending.remove(id)
      session.cancel(id)
    }

    fun submit(id: String?, promise: Promise, task: () -> Map<String, Any>) {
      if (id != null) pending.add(id)
      executor.execute {
        try {
          check(!executor.isShutdown && (id == null || !cancelled(id)))
          promise.resolve(task())
        } catch (error: Exception) {
          promise.reject("ERR_ECH", "ECH 请求失败，请检查网络或更新配置", error)
        } finally {
          if (id != null) pending.remove(id)
        }
      }
    }

    fun close() {
      executor.shutdown()
      pending.clear()
      session.close()
    }
  }
}
