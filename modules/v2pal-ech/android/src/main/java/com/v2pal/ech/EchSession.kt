package com.v2pal.ech

import android.net.Network
import android.util.Base64
import android.util.Log
import com.bumptech.glide.load.HttpException
import com.facebook.react.modules.network.ForwardingCookieHandler
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.URI
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write

private val ALLOWED_ECH_HOSTS = setOf(
  "www.v2ex.com",
  "edge.v2ex.com",
  "cdn.v2ex.com",
  "i.v2ex.co",
  "i.v2ex.com",
)

private val REDIRECT_STATUSES = setOf(301, 302, 303, 307, 308)
private val ALLOWED_METHODS = setOf("GET", "POST", "PUT", "DELETE", "PATCH")

internal fun isAllowedEchUrl(raw: String): Boolean {
  val uri = runCatching { URI(raw) }.getOrNull() ?: return false
  val scheme = uri.scheme?.lowercase() ?: return false
  val host = uri.host?.lowercase() ?: return false
  if (scheme != "https") return false
  if (uri.rawUserInfo != null) return false
  if (uri.port != -1 && uri.port != 443) return false
  return ALLOWED_ECH_HOSTS.contains(host)
}

internal class EchTaskHandle {
  private val lock = ReentrantReadWriteLock()
  private var ptr: Long = EchNative.task().also {
    if (it == 0L) throw IOException("无法创建 ECH 任务")
  }
  private var released = false

  fun pointer(): Long = lock.read {
    if (released) 0L else ptr
  }

  fun cancel() {
    lock.read {
      if (!released && ptr != 0L) {
        EchNative.cancel(ptr)
      }
    }
  }

  fun release() {
    val toRelease = lock.write {
      if (released) 0L else {
        released = true
        val current = ptr
        ptr = 0L
        current
      }
    }
    if (toRelease != 0L) {
      EchNative.release(toRelease)
    }
  }
}

internal class EchSession(
  private val cacheFile: File,
  private val feedUrlProvider: () -> String,
  private val networkProvider: () -> Network?,
) {
  private val sessionLock = ReentrantReadWriteLock()
  private var sessionPtr: Long = EchNative.open().also {
    if (it == 0L) throw IOException("无法初始化 ECH 会话")
  }
  @Volatile private var closed = false

  private val networkLock = Any()
  private var networkVersion = 0L
  private var lastNetwork: Network? = null
  private var hasSeenNetwork = false

  private val tasks = ConcurrentHashMap<String, EchTaskHandle>()
  private val imageExecutor = Executors.newFixedThreadPool(6)

  private fun currentNetworkVersion(): Long {
    val current = runCatching { networkProvider() }.getOrNull()
    synchronized(networkLock) {
      if (!hasSeenNetwork) {
        hasSeenNetwork = true
        lastNetwork = current
      } else if (lastNetwork != current) {
        networkVersion += 1
        lastNetwork = current
      }
      return networkVersion
    }
  }

  fun cancel(id: String) {
    tasks[id]?.cancel()
  }

  fun close() {
    if (closed) return
    closed = true
    tasks.values.forEach { it.cancel() }
    imageExecutor.shutdownNow()
    val toClose = sessionLock.write {
      val current = sessionPtr
      sessionPtr = 0L
      current
    }
    tasks.clear()
    if (toClose != 0L) {
      EchNative.close(toClose)
    }
  }

  private fun runRust(taskId: String?, params: JSONObject): JSONObject {
    if (closed) throw IOException("ECH 会话已关闭")
    val key = taskId ?: "op-${UUID.randomUUID()}"
    val handle = EchTaskHandle()
    tasks[key] = handle
    try {
      if (closed) {
        handle.cancel()
        throw IOException("ECH 会话已关闭")
      }
      params.put("cachePath", cacheFile.absolutePath)
      params.put("feedUrl", feedUrlProvider())
      params.put("network", currentNetworkVersion())
      val inputBytes = params.toString().toByteArray(Charsets.UTF_8)
      val outputBytes = sessionLock.read {
        if (closed || sessionPtr == 0L) throw IOException("ECH 会话已关闭")
        val taskPtr = handle.pointer()
        if (taskPtr == 0L) throw IOException("ECH 请求已取消")
        EchNative.run(sessionPtr, taskPtr, inputBytes)
      } ?: throw IOException("ECH 请求失败")
      val json = JSONObject(String(outputBytes, Charsets.UTF_8))
      if (json.has("__v2ech_error")) {
        val reason = json.optString("__v2ech_error", "unknown")
        Log.w("V2PalEch", "Rust core error (action=${params.optString("action")}): $reason")
        throw IOException("ECH 请求失败: $reason")
      }
      return json
    } finally {
      tasks.remove(key, handle)
      handle.release()
    }
  }

  fun clearCache(): Map<String, Any> =
    jsonObjectToMap(runRust(null, JSONObject().put("action", "clear")))

  fun status(refresh: Boolean, reselect: Boolean, ip: String? = null): Map<String, Any> {
    val payload = JSONObject()
    if (ip != null) {
      payload.put("action", "select")
      payload.put("ip", ip)
    } else {
      val action = when {
        refresh -> "refresh"
        reselect -> "reselect"
        else -> "read"
      }
      payload.put("action", action)
    }
    return jsonObjectToMap(runRust(null, payload))
  }

  fun request(
    id: String,
    url: String,
    method: String,
    headers: Map<String, String>,
    body: String?,
    cookieHandler: ForwardingCookieHandler?,
    binary: Boolean,
    isCancelled: () -> Boolean,
  ): Map<String, Any> {
    if (!isAllowedEchUrl(url)) throw IOException("不支持的 ECH 主机")
    if (!ALLOWED_METHODS.contains(method)) throw IOException("不支持的 HTTP 方法")
    var currentUri = runCatching { URI(url) }.getOrNull() ?: throw IOException("无效 URL")
    var currentMethod = method
    var currentBody = body
    val currentHeaders = LinkedHashMap<String, String>(headers)
    if (currentHeaders.keys.none { it.equals("user-agent", ignoreCase = true) }) {
      currentHeaders["User-Agent"] = "V2Pal/Android"
    }

    for (hop in 0..8) {
      if (isCancelled()) throw IOException("ECH 请求已取消")
      val outgoing = LinkedHashMap<String, String>(currentHeaders)
      if (cookieHandler != null) {
        outgoing.keys.removeAll { it.equals("cookie", ignoreCase = true) }
        val cookieHeader = loadCookieHeader(cookieHandler, currentUri)
        if (!cookieHeader.isNullOrEmpty()) {
          outgoing["Cookie"] = cookieHeader
        }
      }

      val payload = JSONObject().apply {
        put("action", "request")
        put("url", currentUri.toString())
        put("method", currentMethod)
        put("headers", JSONObject(outgoing as Map<*, *>))
        put("binary", binary)
        if (currentBody != null) {
          put("body", currentBody)
        }
      }

      val response = runRust(id, payload)
      val status = response.optInt("status", -1)
      if (status < 0) throw IOException("无效 ECH 响应")

      val responseHeaders = LinkedHashMap<String, String>()
      response.optJSONObject("headers")?.let { hdrObj ->
        val keys = hdrObj.keys()
        while (keys.hasNext()) {
          val key = keys.next()
          val value = hdrObj.optString(key, "")
          responseHeaders[key] = value
        }
      }

      val cookies = ArrayList<String>()
      response.optJSONArray("cookies")?.let { arr ->
        for (i in 0 until arr.length()) {
          val line = arr.optString(i, "")
          if (line.isNotEmpty()) cookies.add(line)
        }
      }

      if (cookies.isNotEmpty()) {
        responseHeaders["set-cookie"] = cookies.joinToString(", ")
        if (cookieHandler != null) {
          runCatching {
            cookieHandler.put(currentUri, mapOf("Set-Cookie" to cookies))
          }
        }
      }

      val location = responseHeaders.entries
        .firstOrNull { it.key.equals("location", ignoreCase = true) }
        ?.value

      if (!REDIRECT_STATUSES.contains(status) || location.isNullOrEmpty()) {
        val data = response.optString("data", "")
        return mapOf(
          "url" to currentUri.toString(),
          "status" to status,
          "headers" to responseHeaders,
          "data" to data,
        )
      }

      val nextUri = runCatching { currentUri.resolve(location) }.getOrNull()
        ?: throw IOException("无效重定向地址")
      if (nextUri.scheme?.lowercase() != "https" ||
          nextUri.rawUserInfo != null ||
          (nextUri.port != -1 && nextUri.port != 443)
      ) {
        throw IOException("不安全的重定向地址")
      }

      if (status == 303 || (currentMethod == "POST" && (status == 301 || status == 302))) {
        currentMethod = "GET"
        currentBody = null
        currentHeaders.keys.removeAll {
          it.equals("content-type", ignoreCase = true) || it.equals("origin", ignoreCase = true)
        }
      }

      if (!nextUri.host.equals(currentUri.host, ignoreCase = true)) {
        if (currentMethod != "GET") {
          throw IOException("禁止跨主机非 GET 重定向")
        }
        currentHeaders.keys.removeAll {
          it.equals("authorization", ignoreCase = true) ||
            it.equals("cookie", ignoreCase = true) ||
            it.equals("referer", ignoreCase = true)
        }
      }

      currentUri = nextUri
    }

    throw IOException("重定向次数过多")
  }

  fun submitImage(
    url: String,
    headers: Map<String, String>,
    onSuccess: (ByteArray) -> Unit,
    onFailure: (Exception) -> Unit,
  ): () -> Unit {
    if (!isAllowedEchUrl(url)) {
      onFailure(IOException("不支持的 ECH 图片主机"))
      return {}
    }
    val sanitizedHeaders = LinkedHashMap<String, String>()
    headers.forEach { (key, value) ->
      if (!key.equals("Host", ignoreCase = true) && !key.equals("Cookie", ignoreCase = true)) {
        sanitizedHeaders[key] = value
      }
    }
    if (sanitizedHeaders.keys.none { it.equals("Accept", ignoreCase = true) }) {
      sanitizedHeaders["Accept"] = "image/*,*/*;q=0.8"
    }
    val id = "img-${UUID.randomUUID()}"
    val cancelled = AtomicBoolean(false)
    val future = imageExecutor.submit {
      try {
        if (cancelled.get()) throw IOException("图片请求已取消")
        val response = request(
          id = id,
          url = url,
          method = "GET",
          headers = sanitizedHeaders,
          body = null,
          cookieHandler = null,
          binary = true,
          isCancelled = { cancelled.get() },
        )
        val status = (response["status"] as? Int) ?: 0
        if (status !in 200..299) {
          throw HttpException("HTTP $status", status)
        }
        val base64 = (response["data"] as? String) ?: ""
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        if (bytes.isEmpty()) {
          throw IOException("空图片响应")
        }
        if (!cancelled.get()) {
          onSuccess(bytes)
        }
      } catch (error: Exception) {
        if (!cancelled.get()) {
          onFailure(error)
        }
      }
    }
    return {
      cancelled.set(true)
      cancel(id)
      future.cancel(false)
    }
  }

  private fun loadCookieHeader(handler: ForwardingCookieHandler, uri: URI): String? {
    val map = runCatching { handler.get(uri, emptyMap()) }.getOrNull() ?: return null
    val values = map.entries
      .filter { it.key.equals("cookie", ignoreCase = true) }
      .flatMap { it.value }
      .filter { it.isNotBlank() }
    return if (values.isEmpty()) null else values.joinToString("; ")
  }
}

private fun jsonObjectToMap(obj: JSONObject): Map<String, Any> {
  val result = LinkedHashMap<String, Any>()
  val keys = obj.keys()
  while (keys.hasNext()) {
    val key = keys.next()
    val value = obj.opt(key)
    if (value != null && value !== JSONObject.NULL) {
      result[key] = convertJsonValue(value)
    }
  }
  return result
}

private fun convertJsonValue(value: Any): Any = when (value) {
  is JSONObject -> jsonObjectToMap(value)
  is JSONArray -> {
    val list = ArrayList<Any>(value.length())
    for (i in 0 until value.length()) {
      val item = value.opt(i)
      if (item != null && item !== JSONObject.NULL) {
        list.add(convertJsonValue(item))
      }
    }
    list
  }
  else -> value
}
