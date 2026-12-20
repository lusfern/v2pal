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
          "hasA2O" to false,
          "cookieNames" to emptyList<String>()
        )
      }

      val urls = listOf("https://www.v2ex.com/", "https://edge.v2ex.com/")
      val cookieNames = linkedSetOf<String>()
      var foundA2Pair: String? = null
      var foundA2OPair: String? = null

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
          if (name == "A2" && isValidCookieValue(value) && foundA2Pair == null) {
            foundA2Pair = "A2=$value"
          } else if (name == "A2O" && isValidCookieValue(value) && foundA2OPair == null) {
            foundA2OPair = "A2O=$value"
          }
        }
      }

      val result = mutableMapOf<String, Any>(
        "hasA2" to (foundA2Pair != null),
        "hasA2O" to (foundA2OPair != null),
        "cookieNames" to cookieNames.sorted()
      )
      if (foundA2Pair != null) {
        result["a2Cookie"] = foundA2Pair
      }
      if (foundA2OPair != null) {
        result["a2oCookie"] = foundA2OPair
      }
      result
    }

    AsyncFunction("setV2exAuthCookie") { a2Cookie: String, expiresAtMs: Double? ->
      val value = extractCookieValue("A2", a2Cookie) ?: return@AsyncFunction false
      writePersistentCookie("A2", value, expiresAtMs)
    }

    AsyncFunction("setV2exAuthCookies") { cookieHeader: String, a2ExpiresAtMs: Double?, a2oExpiresAtMs: Double? ->
      val a2Value = extractCookieValue("A2", cookieHeader)
      val a2oValue = extractCookieValue("A2O", cookieHeader)
      if (a2Value == null && a2oValue == null) {
        return@AsyncFunction false
      }

      var wroteAny = false
      if (a2Value != null && writePersistentCookie("A2", a2Value, a2ExpiresAtMs)) {
        wroteAny = true
      }
      if (a2oValue != null && writePersistentCookie("A2O", a2oValue, a2oExpiresAtMs)) {
        wroteAny = true
      }
      wroteAny
    }
  }

  private fun writePersistentCookie(name: String, value: String, expiresAtMs: Double?): Boolean {
    val manager = safeCookieManager() ?: return false
    val nowMs = System.currentTimeMillis()
    val maxAgeSeconds = if (expiresAtMs != null && expiresAtMs > nowMs.toDouble()) {
      max(1L, ((expiresAtMs - nowMs.toDouble()) / 1000.0).roundToLong())
    } else {
      DEFAULT_PERSISTENT_SECONDS
    }

    val headerValue = "$name=$value; Domain=.v2ex.com; Path=/; Max-Age=$maxAgeSeconds; Secure; HttpOnly"
    return try {
      manager.setCookie("https://www.v2ex.com", headerValue)
      manager.flush()
      true
    } catch (_: Throwable) {
      false
    }
  }

  private fun safeCookieManager(): CookieManager? {
    return try {
      CookieManager.getInstance()
    } catch (_: Throwable) {
      null
    }
  }

  private fun isValidCookieValue(value: String): Boolean {
    if (value.isEmpty() || value == "\"\"") return false
    val lowered = value.lowercase()
    if (lowered == "deleted" || lowered == "\"deleted\"") return false
    if (value.contains(';') || value.contains('\r') || value.contains('\n')) return false
    return true
  }

  private fun extractCookieValue(name: String, rawCookie: String): String? {
    val prefix = "$name="
    for (segment in rawCookie.split(";")) {
      val trimmed = segment.trim()
      if (!trimmed.startsWith(prefix)) continue
      val value = trimmed.substring(prefix.length).trim()
      if (isValidCookieValue(value)) return value
    }
    return null
  }
}
