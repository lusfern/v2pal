package com.v2pal.proxy

import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketAddress
import javax.net.SocketFactory
import javax.net.ssl.SSLParameters
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

internal fun stripBrackets(host: String): String =
  if (host.startsWith("[") && host.endsWith("]") && host.length > 2) {
    host.substring(1, host.length - 1)
  } else {
    host
  }

/**
 * Isolated SOCKS5 SocketFactory (RFC 1928 + RFC 1929) supporting optional username/password auth
 * without mutating the process-global java.net.Authenticator.
 */
internal class Socks5SocketFactory(
  private val proxyHost: String,
  private val proxyPort: Int,
  private val username: String,
  private val password: String
) : SocketFactory() {

  override fun createSocket(): Socket = Socks5TunnelSocket()

  override fun createSocket(host: String, port: Int): Socket =
    createSocket().apply { connect(InetSocketAddress.createUnresolved(host, port)) }

  override fun createSocket(host: String, port: Int, localHost: InetAddress, localPort: Int): Socket =
    createSocket().apply {
      bind(InetSocketAddress(localHost, localPort))
      connect(InetSocketAddress.createUnresolved(host, port))
    }

  override fun createSocket(host: InetAddress, port: Int): Socket =
    createSocket().apply { connect(InetSocketAddress(host, port)) }

  override fun createSocket(
    address: InetAddress,
    port: Int,
    localAddress: InetAddress,
    localPort: Int
  ): Socket =
    createSocket().apply {
      bind(InetSocketAddress(localAddress, localPort))
      connect(InetSocketAddress(address, port))
    }

  private inner class Socks5TunnelSocket : Socket() {
    override fun connect(endpoint: SocketAddress) {
      connect(endpoint, 15_000)
    }

    override fun connect(endpoint: SocketAddress, timeout: Int) {
      val target = endpoint as? InetSocketAddress
        ?: throw IOException("不支持的目标地址类型")
      val effectiveTimeout = if (timeout > 0) timeout else 15_000
      val cleanProxyHost = stripBrackets(proxyHost)
      super.connect(InetSocketAddress(cleanProxyHost, proxyPort), effectiveTimeout)

      val prevSoTimeout = soTimeout
      soTimeout = effectiveTimeout
      try {
        performSocks5Handshake(target)
      } catch (err: IOException) {
        runCatching { close() }
        throw err
      } finally {
        runCatching { soTimeout = prevSoTimeout }
      }
    }

    private fun performSocks5Handshake(target: InetSocketAddress) {
      val out = getOutputStream()
      val input = DataInputStream(getInputStream())
      val hasAuth = username.isNotEmpty()

      // 1. Greeting
      if (hasAuth) {
        out.write(byteArrayOf(0x05, 0x02, 0x00, 0x02))
      } else {
        out.write(byteArrayOf(0x05, 0x01, 0x00))
      }
      out.flush()

      val version = input.readUnsignedByte()
      val method = input.readUnsignedByte()
      if (version != 0x05) {
        throw IOException("SOCKS5 协议版本异常")
      }
      if (method == 0xFF) {
        throw IOException("SOCKS5 代理拒绝了认证方式")
      }

      // 2. Optional RFC 1929 Username/Password Authentication
      if (method == 0x02) {
        if (!hasAuth) {
          throw IOException("SOCKS5 代理需要用户名和密码")
        }
        val userBytes = username.toByteArray(Charsets.UTF_8)
        val passBytes = password.toByteArray(Charsets.UTF_8)
        if (userBytes.size > 255 || passBytes.size > 255) {
          throw IOException("SOCKS5 用户名或密码过长")
        }
        val authBuf = ByteArrayOutputStream(3 + userBytes.size + passBytes.size)
        authBuf.write(0x01)
        authBuf.write(userBytes.size)
        authBuf.write(userBytes)
        authBuf.write(passBytes.size)
        authBuf.write(passBytes)
        out.write(authBuf.toByteArray())
        out.flush()

        val authVer = input.readUnsignedByte()
        val authStatus = input.readUnsignedByte()
        if (authVer != 0x01 || authStatus != 0x00) {
          throw IOException("代理认证失败，请检查用户名和密码")
        }
      } else if (method != 0x00) {
        throw IOException("不支持的 SOCKS5 认证方式")
      }

      // 3. CONNECT request (prefer ATYP=0x03 domain name so DNS resolves at proxy)
      val hostBytes = target.hostString.toByteArray(Charsets.UTF_8)
      if (hostBytes.isEmpty() || hostBytes.size > 255) {
        throw IOException("目标域名无效")
      }
      val reqBuf = ByteArrayOutputStream(7 + hostBytes.size)
      reqBuf.write(0x05)
      reqBuf.write(0x01) // CONNECT
      reqBuf.write(0x00) // RSV
      reqBuf.write(0x03) // DOMAINNAME
      reqBuf.write(hostBytes.size)
      reqBuf.write(hostBytes)
      reqBuf.write((target.port ushr 8) and 0xFF)
      reqBuf.write(target.port and 0xFF)
      out.write(reqBuf.toByteArray())
      out.flush()

      val repVer = input.readUnsignedByte()
      val repStatus = input.readUnsignedByte()
      input.readUnsignedByte() // RSV
      val atyp = input.readUnsignedByte()
      if (repVer != 0x05) {
        throw IOException("SOCKS5 连接响应异常")
      }
      if (repStatus != 0x00) {
        throw IOException("SOCKS5 代理连接目标失败 (code=$repStatus)")
      }
      when (atyp) {
        0x01 -> input.readFully(ByteArray(4))
        0x03 -> {
          val len = input.readUnsignedByte()
          input.readFully(ByteArray(len))
        }
        0x04 -> input.readFully(ByteArray(16))
        else -> throw IOException("SOCKS5 地址类型异常")
      }
      input.readFully(ByteArray(2)) // BND.PORT
    }
  }
}

/**
 * Wraps the transport socket to an HTTPS proxy in TLS so OkHttp's HTTP CONNECT runs over TLS.
 */
internal class HttpsProxySocketFactory(
  private val proxyHost: String
) : SocketFactory() {
  private val sslFactory = SSLSocketFactory.getDefault() as SSLSocketFactory

  override fun createSocket(): Socket = TlsProxySocket()

  override fun createSocket(host: String, port: Int): Socket =
    createSocket().apply { connect(InetSocketAddress(host, port)) }

  override fun createSocket(host: String, port: Int, localHost: InetAddress, localPort: Int): Socket =
    createSocket().apply {
      bind(InetSocketAddress(localHost, localPort))
      connect(InetSocketAddress(host, port))
    }

  override fun createSocket(host: InetAddress, port: Int): Socket =
    createSocket().apply { connect(InetSocketAddress(host, port)) }

  override fun createSocket(
    address: InetAddress,
    port: Int,
    localAddress: InetAddress,
    localPort: Int
  ): Socket =
    createSocket().apply {
      bind(InetSocketAddress(localAddress, localPort))
      connect(InetSocketAddress(address, port))
    }

  private inner class TlsProxySocket : Socket() {
    private var tlsSocket: SSLSocket? = null

    override fun connect(endpoint: SocketAddress) {
      connect(endpoint, 15_000)
    }

    override fun connect(endpoint: SocketAddress, timeout: Int) {
      val addr = endpoint as? InetSocketAddress ?: throw IOException("代理地址无效")
      val effectiveTimeout = if (timeout > 0) timeout else 15_000
      val raw = Socket()
      var ssl: SSLSocket? = null
      try {
        raw.connect(addr, effectiveTimeout)
        raw.soTimeout = effectiveTimeout
        val cleanHost = stripBrackets(proxyHost)
        val createdSsl = sslFactory.createSocket(raw, cleanHost, addr.port, true) as SSLSocket
        ssl = createdSsl
        val params: SSLParameters = createdSsl.sslParameters
        params.endpointIdentificationAlgorithm = "HTTPS"
        createdSsl.sslParameters = params
        createdSsl.startHandshake()
        tlsSocket = createdSsl
      } catch (err: Exception) {
        runCatching { ssl?.close() }
        runCatching { raw.close() }
        throw err
      }
    }

    override fun getInputStream() = requireNotNull(tlsSocket).inputStream
    override fun getOutputStream() = requireNotNull(tlsSocket).outputStream
    override fun isConnected() = tlsSocket?.isConnected == true
    override fun isClosed() = tlsSocket?.isClosed ?: super.isClosed()
    override fun setSoTimeout(timeout: Int) {
      tlsSocket?.soTimeout = timeout
    }
    override fun getSoTimeout() = tlsSocket?.soTimeout ?: super.getSoTimeout()
    override fun close() {
      tlsSocket?.close()
      super.close()
    }
  }
}
