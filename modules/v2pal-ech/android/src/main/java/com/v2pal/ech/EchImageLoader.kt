package com.v2pal.ech

import android.content.Context
import android.os.Build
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
import okhttp3.Response
import okhttp3.ResponseBody
import java.io.IOException
import java.io.InputStream
import java.lang.reflect.Method

@android.annotation.TargetApi(37)
private class EchImageDataFetcher(
  private val url: String,
  private val headers: Map<String, String>,
  private val sessionProvider: () -> EchSession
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

@android.annotation.TargetApi(37)
private class EchGlideUrlLoader(
  private val isEnabled: () -> Boolean,
  private val sessionProvider: () -> EchSession
) : ModelLoader<GlideUrl, InputStream> {
  override fun handles(model: GlideUrl): Boolean =
    isEnabled() && isAllowedEchUrl(model.toStringUrl())

  override fun buildLoadData(
    model: GlideUrl,
    width: Int,
    height: Int,
    options: Options
  ): ModelLoader.LoadData<InputStream> =
    ModelLoader.LoadData(
      model,
      EchImageDataFetcher(model.toStringUrl(), model.headers, sessionProvider)
    )

  class Factory(
    private val isEnabled: () -> Boolean,
    private val sessionProvider: () -> EchSession
  ) : ModelLoaderFactory<GlideUrl, InputStream> {
    override fun build(multiFactory: MultiModelLoaderFactory): ModelLoader<GlideUrl, InputStream> =
      EchGlideUrlLoader(isEnabled, sessionProvider)

    override fun teardown() = Unit
  }
}

@android.annotation.TargetApi(37)
private class EchGlideWrapperLoader(
  private val getGlideUrlMethod: Method,
  private val isEnabled: () -> Boolean,
  private val sessionProvider: () -> EchSession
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
    options: Options
  ): ModelLoader.LoadData<InputStream>? {
    val glideUrl = extractGlideUrl(model) ?: return null
    return ModelLoader.LoadData(
      glideUrl,
      EchImageDataFetcher(glideUrl.toStringUrl(), glideUrl.headers, sessionProvider)
    )
  }

  class Factory(
    private val getGlideUrlMethod: Method,
    private val isEnabled: () -> Boolean,
    private val sessionProvider: () -> EchSession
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
    sessionProvider: () -> EchSession
  ) {
    if (Build.VERSION.SDK_INT < 37) return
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
          EchGlideUrlLoader.Factory(::currentEnabled, ::currentSession)
        )
        runCatching {
          val wrapperClass = Class.forName("expo.modules.image.okhttp.GlideUrlWrapper") as Class<Any>
          val getGlideUrlMethod = wrapperClass.getMethod("getGlideUrl")
          registry.prepend(
            wrapperClass,
            InputStream::class.java,
            EchGlideWrapperLoader.Factory(getGlideUrlMethod, ::currentEnabled, ::currentSession)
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
