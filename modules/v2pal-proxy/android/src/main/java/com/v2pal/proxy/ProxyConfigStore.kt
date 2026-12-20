package com.v2pal.proxy

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal enum class ProxyScheme(val raw: String) {
  HTTP("http"),
  HTTPS("https"),
  SOCKS5("socks5");

  companion object {
    fun parse(raw: String?): ProxyScheme =
      entries.firstOrNull { it.raw.equals(raw?.trim(), ignoreCase = true) } ?: HTTP
  }
}

internal enum class PasswordMode {
  KEEP,
  SET,
  CLEAR;

  companion object {
    fun parse(raw: String?): PasswordMode = when (raw?.trim()?.lowercase()) {
      "set" -> SET
      "clear" -> CLEAR
      else -> KEEP
    }
  }
}

internal data class ProxyConfig(
  val scheme: ProxyScheme,
  val host: String,
  val port: Int,
  val username: String,
  val password: String
) {
  val isValid: Boolean get() = host.isNotEmpty() && port in 1..65535
  val hasPassword: Boolean get() = password.isNotEmpty()

  fun toPublicMap(): Map<String, Any> = mapOf(
    "scheme" to scheme.raw,
    "host" to host,
    "port" to port,
    "username" to username,
    "hasPassword" to hasPassword
  )
}

internal class ProxyConfigStore(private val context: Context) {
  // Stored under noBackupFilesDir so Android Auto Backup never copies device-local proxy settings.
  private val enabledMarker: File get() = context.noBackupFilesDir.resolve("v2pal-proxy-enabled")
  private val configFile: File get() = context.noBackupFilesDir.resolve("v2pal-proxy-config.json")
  private val secretFile: File get() = context.noBackupFilesDir.resolve("v2pal-proxy-secret.bin")

  private val keyAlias = "com.lusitong.v2pal.proxy.secret"
  private val keyStoreProvider = "AndroidKeyStore"

  fun isEnabled(): Boolean = enabledMarker.isFile

  fun setEnabled(enabled: Boolean) {
    if (enabled) {
      enabledMarker.parentFile?.mkdirs()
      if (!enabledMarker.exists()) {
        enabledMarker.createNewFile()
      }
    } else if (enabledMarker.exists()) {
      enabledMarker.delete()
    }
  }

  fun loadConfig(): ProxyConfig {
    val json = runCatching {
      if (configFile.isFile) JSONObject(configFile.readText(Charsets.UTF_8)) else JSONObject()
    }.getOrDefault(JSONObject())
    val scheme = ProxyScheme.parse(json.optString("scheme", "http"))
    val host = json.optString("host", "").trim()
    val port = json.optInt("port", 0)
    val username = json.optString("username", "")
    val password = readSecretPassword()
    return ProxyConfig(scheme, host, port, username, password)
  }

  fun saveConfig(
    scheme: ProxyScheme,
    host: String,
    port: Int,
    username: String,
    password: String?,
    passwordMode: PasswordMode
  ): ProxyConfig {
    val cleanHost = host.trim()
    val cleanUser = username.trim()
    val json = JSONObject()
      .put("scheme", scheme.raw)
      .put("host", cleanHost)
      .put("port", port)
      .put("username", cleanUser)
    configFile.parentFile?.mkdirs()
    configFile.writeText(json.toString(), Charsets.UTF_8)

    val nextPassword = when (passwordMode) {
      PasswordMode.KEEP -> readSecretPassword()
      PasswordMode.CLEAR -> {
        deleteSecretPassword()
        ""
      }
      PasswordMode.SET -> {
        val value = password.orEmpty()
        if (value.isEmpty()) {
          deleteSecretPassword()
        } else {
          writeSecretPassword(value)
        }
        value
      }
    }
    return ProxyConfig(scheme, cleanHost, port, cleanUser, nextPassword)
  }

  fun resolveDraftConfig(
    scheme: ProxyScheme,
    host: String,
    port: Int,
    username: String,
    password: String?,
    passwordMode: PasswordMode
  ): ProxyConfig {
    val resolvedPassword = when (passwordMode) {
      PasswordMode.KEEP -> readSecretPassword()
      PasswordMode.CLEAR -> ""
      PasswordMode.SET -> password.orEmpty()
    }
    return ProxyConfig(
      scheme = scheme,
      host = host.trim(),
      port = port,
      username = username.trim(),
      password = resolvedPassword
    )
  }

  private fun getOrCreateKey(): SecretKey {
    val ks = KeyStore.getInstance(keyStoreProvider).apply { load(null) }
    val existing = ks.getKey(keyAlias, null) as? SecretKey
    if (existing != null) return existing
    val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, keyStoreProvider)
    val spec = KeyGenParameterSpec.Builder(
      keyAlias,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build()
    gen.init(spec)
    return gen.generateKey()
  }

  private fun writeSecretPassword(password: String) {
    runCatching {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
      val iv = cipher.iv
      val ciphertext = cipher.doFinal(password.toByteArray(Charsets.UTF_8))
      val payload = ByteArray(1 + iv.size + ciphertext.size)
      payload[0] = iv.size.toByte()
      System.arraycopy(iv, 0, payload, 1, iv.size)
      System.arraycopy(ciphertext, 0, payload, 1 + iv.size, ciphertext.size)
      secretFile.parentFile?.mkdirs()
      secretFile.writeBytes(payload)
    }
  }

  private fun readSecretPassword(): String {
    if (!secretFile.isFile) return ""
    return runCatching {
      val payload = secretFile.readBytes()
      if (payload.size < 14) return ""
      val ivLen = payload[0].toInt() and 0xFF
      if (ivLen <= 0 || payload.size <= 1 + ivLen) return ""
      val iv = payload.copyOfRange(1, 1 + ivLen)
      val ciphertext = payload.copyOfRange(1 + ivLen, payload.size)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
      String(cipher.doFinal(ciphertext), Charsets.UTF_8)
    }.getOrDefault("")
  }

  private fun deleteSecretPassword() {
    if (secretFile.exists()) {
      secretFile.delete()
    }
  }
}
