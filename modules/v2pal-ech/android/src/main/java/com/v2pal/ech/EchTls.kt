package com.v2pal.ech

import android.net.ssl.EchConfigList
import android.net.ssl.SSLSockets
import android.security.NetworkSecurityPolicy
import java.io.IOException
import java.net.InetAddress
import java.net.Socket
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

// OkHttp connects to a ranked IP, then layers TLS with the original hostname.
@android.annotation.TargetApi(37)
internal class EchTls(
  private val delegate: SSLSocketFactory,
  private val config: EchConfigList
) : SSLSocketFactory() {
  override fun createSocket(socket: Socket, host: String, port: Int, autoClose: Boolean): SSLSocket {
    val policy = NetworkSecurityPolicy.getInstance().getDomainEncryptionMode(host)
    if (policy == NetworkSecurityPolicy.DOMAIN_ENCRYPTION_MODE_DISABLED ||
        policy == NetworkSecurityPolicy.DOMAIN_ENCRYPTION_MODE_UNKNOWN) {
      throw IOException("系统策略未允许 ECH")
    }
    val tls = delegate.createSocket(socket, host, port, autoClose) as SSLSocket
    try {
      tls.sslParameters = tls.sslParameters.apply {
        endpointIdentificationAlgorithm = "HTTPS"
      }
      SSLSockets.setEchConfigList(tls, config)
      return tls
    } catch (error: Exception) {
      tls.close()
      throw IOException("无法应用 ECH 配置", error)
    }
  }

  override fun getDefaultCipherSuites() = delegate.defaultCipherSuites
  override fun getSupportedCipherSuites() = delegate.supportedCipherSuites
  override fun createSocket(host: String, port: Int): Socket = unsupported()
  override fun createSocket(host: String, port: Int, local: InetAddress, localPort: Int): Socket = unsupported()
  override fun createSocket(host: InetAddress, port: Int): Socket = unsupported()
  override fun createSocket(host: InetAddress, port: Int, local: InetAddress, localPort: Int): Socket = unsupported()
  private fun unsupported(): Nothing = throw IOException("ECH 需要原始主机名和已连接的套接字")
}
