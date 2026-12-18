package com.v2pal.cookiestore

import android.webkit.CookieManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.max
import kotlin.math.roundToLong

private const val DEFAULT_PERSISTENT_SECONDS = 30L * 24L * 60L * 60L

class V2PalCookieStoreModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("V2PalCookieStore")

    AsyncFunction("getV2exAuthCookieSnapshot") {
      val manager = safeCookieManager()
      if (manager == null) {
        return@AsyncFunction mapOf(
          "hasA2" to false,
          "cookieNames" to emptyList<String>()
        )
      }

      val urls = listOf("https://www.v2ex.com/", "https://edge.v2ex.com/")
      val cookieNames = linkedSetOf<String>()
      var foundA2Pair: String? = null

      for (url in urls) {
        val rawHeader = try {
          manager.getCookie(url)
        } catch (_: Throwable) {
          null
        } ?: continue

        for (segment in rawHeader.split(";")) {
          val trimmed = segment.trim()
          if (trimmed.isEmpty()) continue
          val eqIdx = trimmed.indexOf('=')
          if (eqIdx <= 0) continue
          val name = trimmed.substring(0, eqIdx).trim()
          val value = trimmed.substring(eqIdx + 1).trim()
          if (name.isNotEmpty()) {
            cookieNames.add(name)
          }
          if (name == "A2" && isValidA2Value(value) && foundA2Pair == null) {
            foundA2Pair = "A2=$value"
          }
        }
      }

      val result = mutableMapOf<String, Any>(
        "hasA2" to (foundA2Pair != null),
        "cookieNames" to cookieNames.sorted()
      )
      if (foundA2Pair != null) {
        result["a2Cookie"] = foundA2Pair
      }
      result
    }

    AsyncFunction("setV2exAuthCookie") { a2Cookie: String, expiresAtMs: Double? ->
      val value = extractA2Value(a2Cookie) ?: return@AsyncFunction false
      val manager = safeCookieManager() ?: return@AsyncFunction false

      val nowMs = System.currentTimeMillis()
      val maxAgeSeconds = if (expiresAtMs != null && expiresAtMs > nowMs.toDouble()) {
        max(1L, ((expiresAtMs - nowMs.toDouble()) / 1000.0).roundToLong())
      } else {
        DEFAULT_PERSISTENT_SECONDS
      }

      val headerValue = "A2=$value; Domain=.v2ex.com; Path=/; Max-Age=$maxAgeSeconds; Secure; HttpOnly"
      try {
        manager.setCookie("https://www.v2ex.com", headerValue)
        manager.flush()
        true
      } catch (_: Throwable) {
        false
      }
    }
  }

  private fun safeCookieManager(): CookieManager? {
    return try {
      CookieManager.getInstance()
    } catch (_: Throwable) {
      null
    }
  }

  private fun isValidA2Value(value: String): Boolean {
    if (value.isEmpty() || value == "\"\"") return false
    val lowered = value.lowercase()
    if (lowered == "deleted" || lowered == "\"deleted\"") return false
    if (value.contains(';') || value.contains('\r') || value.contains('\n')) return false
    return true
  }

  private fun extractA2Value(rawCookie: String): String? {
    val trimmed = rawCookie.trim()
    if (!trimmed.startsWith("A2=")) return null
    val value = trimmed.substring(3).trim()
    return if (isValidA2Value(value)) value else null
  }
}
