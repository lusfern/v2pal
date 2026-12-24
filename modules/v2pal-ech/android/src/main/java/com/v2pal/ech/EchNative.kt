package com.v2pal.ech

internal object EchNative {
  @Volatile private var loaded = false

  private fun ensureLoaded() {
    if (loaded) return
    synchronized(this) {
      if (!loaded) {
        System.loadLibrary("v2pal_ech_core")
        loaded = true
      }
    }
  }

  fun open(): Long {
    ensureLoaded()
    return nativeOpen()
  }

  fun close(session: Long) {
    if (session != 0L) nativeClose(session)
  }

  fun task(): Long {
    ensureLoaded()
    return nativeTask()
  }

  fun cancel(task: Long) {
    if (task != 0L) nativeCancel(task)
  }

  fun release(task: Long) {
    if (task != 0L) nativeRelease(task)
  }

  fun run(session: Long, task: Long, input: ByteArray): ByteArray? =
    nativeRun(session, task, input)

  private external fun nativeOpen(): Long
  private external fun nativeClose(session: Long)
  private external fun nativeTask(): Long
  private external fun nativeCancel(task: Long)
  private external fun nativeRelease(task: Long)
  private external fun nativeRun(session: Long, task: Long, input: ByteArray): ByteArray?
}
