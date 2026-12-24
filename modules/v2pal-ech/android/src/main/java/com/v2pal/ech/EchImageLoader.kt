package com.v2pal.ech

import android.content.Context
import com.bumptech.glide.Glide
import com.bumptech.glide.Priority
import com.bumptech.glide.load.DataSource
import com.bumptech.glide.load.Options
import com.bumptech.glide.load.data.DataFetcher
import com.bumptech.glide.load.model.GlideUrl
import com.bumptech.glide.load.model.ModelLoader
import com.bumptech.glide.load.model.ModelLoaderFactory
import com.bumptech.glide.load.model.MultiModelLoaderFactory
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.lang.reflect.Method

private class EchImageDataFetcher(
  private val url: String,
  private val headers: Map<String, String>,
  private val sessionProvider: () -> EchSession,
) : DataFetcher<InputStream> {
  @Volatile private var cancelHandle: (() -> Unit)? = null
  private var stream: InputStream? = null

  override fun loadData(priority: Priority, callback: DataFetcher.DataCallback<in InputStream>) {
    try {
      cancelHandle = sessionProvider().submitImage(
        url = url,
        headers = headers,
        onSuccess = { bytes ->
          val input = ByteArrayInputStream(bytes)
          stream = input
          callback.onDataReady(input)
        },
        onFailure = { error ->
          callback.onLoadFailed(error)
        },
      )
    } catch (e: Exception) {
      callback.onLoadFailed(e)
    }
  }

  override fun cleanup() {
    runCatching { stream?.close() }
    stream = null
  }

  override fun cancel() {
    cancelHandle?.invoke()
  }

  override fun getDataClass(): Class<InputStream> = InputStream::class.java

  override fun getDataSource(): DataSource = DataSource.REMOTE
}

private class EchGlideUrlLoader(
  private val isEnabled: () -> Boolean,
  private val sessionProvider: () -> EchSession,
) : ModelLoader<GlideUrl, InputStream> {
  override fun handles(model: GlideUrl): Boolean =
    isEnabled() && isAllowedEchUrl(model.toStringUrl())

  override fun buildLoadData(
    model: GlideUrl,
    width: Int,
    height: Int,
    options: Options,
  ): ModelLoader.LoadData<InputStream> =
    ModelLoader.LoadData(
      model,
      EchImageDataFetcher(model.toStringUrl(), model.headers, sessionProvider),
    )

  class Factory(
    private val isEnabled: () -> Boolean,
    private val sessionProvider: () -> EchSession,
  ) : ModelLoaderFactory<GlideUrl, InputStream> {
    override fun build(multiFactory: MultiModelLoaderFactory): ModelLoader<GlideUrl, InputStream> =
      EchGlideUrlLoader(isEnabled, sessionProvider)

    override fun teardown() = Unit
  }
}

private class EchGlideWrapperLoader(
  private val getGlideUrlMethod: Method,
  private val isEnabled: () -> Boolean,
  private val sessionProvider: () -> EchSession,
) : ModelLoader<Any, InputStream> {
  private fun extractGlideUrl(model: Any): GlideUrl? =
    runCatching { getGlideUrlMethod.invoke(model) as? GlideUrl }.getOrNull()

  override fun handles(model: Any): Boolean {
    if (!isEnabled()) return false
    val glideUrl = extractGlideUrl(model) ?: return false
    return isAllowedEchUrl(glideUrl.toStringUrl())
  }

  override fun buildLoadData(
    model: Any,
    width: Int,
    height: Int,
    options: Options,
  ): ModelLoader.LoadData<InputStream>? {
    val glideUrl = extractGlideUrl(model) ?: return null
    return ModelLoader.LoadData(
      glideUrl,
      EchImageDataFetcher(glideUrl.toStringUrl(), glideUrl.headers, sessionProvider),
    )
  }

  class Factory(
    private val getGlideUrlMethod: Method,
    private val isEnabled: () -> Boolean,
    private val sessionProvider: () -> EchSession,
  ) : ModelLoaderFactory<Any, InputStream> {
    override fun build(multiFactory: MultiModelLoaderFactory): ModelLoader<Any, InputStream> =
      EchGlideWrapperLoader(getGlideUrlMethod, isEnabled, sessionProvider)

    override fun teardown() = Unit
  }
}

internal object EchGlideImageRegistry {
  @Volatile private var registered = false
  @Volatile private var ownerToken: Int = 0
  @Volatile private var enabledProvider: () -> Boolean = { false }
  @Volatile private var sessionProvider: (() -> EchSession)? = null

  private fun currentEnabled(): Boolean = enabledProvider()

  private fun currentSession(): EchSession =
    sessionProvider?.invoke() ?: throw IOException("ECH 会话不可用")

  @Suppress("UNCHECKED_CAST")
  fun ensureRegistered(
    owner: Any,
    context: Context,
    isEnabled: () -> Boolean,
    sessionProvider: () -> EchSession,
  ) {
    synchronized(this) {
      ownerToken = System.identityHashCode(owner)
      enabledProvider = isEnabled
      this.sessionProvider = sessionProvider
      if (registered) return
      runCatching {
        val registry = Glide.get(context.applicationContext).registry
        registry.prepend(
          GlideUrl::class.java,
          InputStream::class.java,
          EchGlideUrlLoader.Factory(::currentEnabled, ::currentSession),
        )
        runCatching {
          val wrapperClass = Class.forName("expo.modules.image.okhttp.GlideUrlWrapper") as Class<Any>
          val getGlideUrlMethod = wrapperClass.getMethod("getGlideUrl")
          registry.prepend(
            wrapperClass,
            InputStream::class.java,
            EchGlideWrapperLoader.Factory(getGlideUrlMethod, ::currentEnabled, ::currentSession),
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
      enabledProvider = { false }
      sessionProvider = null
    }
  }
}
