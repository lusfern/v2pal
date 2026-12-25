package com.v2pal.androidupdate

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val DISTRIBUTION_CHANNEL_META_KEY = "com.v2pal.distribution_channel"
private const val PLAY_UPDATE_REQUEST_CODE = 58102

class V2PalAndroidUpdateModule : Module() {
  private var pendingUpdatePromise: Promise? = null
  private var activeFlexibleManager: AppUpdateManager? = null
  private var activeFlexibleListener: InstallStateUpdatedListener? = null

  override fun definition() = ModuleDefinition {
    Name("V2PalAndroidUpdate")

    Function("getInstallSourceInfo") {
      val context = appContext.reactContext ?: return@Function null
      mapOf(
        "installingPackageName" to readInstallingPackageName(context),
        "buildChannel" to readBuildChannel(context),
      )
    }

    Function("openOpenByDefaultSettings") {
      val context = appContext.reactContext ?: return@Function false
      openAppOpenByDefaultSettings(context, appContext.currentActivity)
    }

    AsyncFunction("checkPlayUpdate") { promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("E_CONTEXT_LOST", "React context is not available", null)
        return@AsyncFunction
      }

      val manager = AppUpdateManagerFactory.create(context)
      manager.appUpdateInfo
        .addOnSuccessListener { info ->
          val availability = info.updateAvailability()
          val installStatus = info.installStatus()
          val available =
            availability == UpdateAvailability.UPDATE_AVAILABLE ||
              availability == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS
          val downloaded = installStatus == InstallStatus.DOWNLOADED

          promise.resolve(
            mapOf(
              "available" to available,
              "downloaded" to downloaded,
              "availableVersionCode" to if (available) info.availableVersionCode() else null,
              "immediateAllowed" to info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE),
              "flexibleAllowed" to info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE),
            ),
          )
        }
        .addOnFailureListener { exception ->
          promise.reject(
            "E_PLAY_UPDATE_CHECK_FAILED",
            exception.message ?: "Failed to query Google Play update info",
            exception,
          )
        }
    }

    AsyncFunction("startPlayUpdate") { promise: Promise ->
      val context = appContext.reactContext
      val activity = appContext.currentActivity
      if (context == null || activity == null) {
        promise.resolve("unavailable")
        return@AsyncFunction
      }

      if (pendingUpdatePromise != null) {
        promise.resolve("in_progress")
        return@AsyncFunction
      }

      val manager = AppUpdateManagerFactory.create(context)
      manager.appUpdateInfo
        .addOnSuccessListener { info ->
          handleStartPlayUpdateInfo(manager, activity, info, promise)
        }
        .addOnFailureListener {
          promise.resolve("failed")
        }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode != PLAY_UPDATE_REQUEST_CODE) {
        return@OnActivityResult
      }
      val promise = pendingUpdatePromise
      pendingUpdatePromise = null
      when (payload.resultCode) {
        Activity.RESULT_OK -> promise?.resolve("accepted")
        Activity.RESULT_CANCELED -> {
          unregisterFlexibleListener()
          promise?.resolve("cancelled")
        }
        else -> {
          unregisterFlexibleListener()
          promise?.resolve("failed")
        }
      }
    }

    OnDestroy {
      pendingUpdatePromise?.resolve("cancelled")
      pendingUpdatePromise = null
      unregisterFlexibleListener()
    }
  }

  private fun handleStartPlayUpdateInfo(
    manager: AppUpdateManager,
    activity: Activity,
    info: AppUpdateInfo,
    promise: Promise,
  ) {
    if (info.installStatus() == InstallStatus.DOWNLOADED) {
      manager.completeUpdate()
        .addOnSuccessListener { promise.resolve("completed") }
        .addOnFailureListener { promise.resolve("failed") }
      return
    }

    val availability = info.updateAvailability()
    val available =
      availability == UpdateAvailability.UPDATE_AVAILABLE ||
        availability == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS
    if (!available) {
      promise.resolve("unavailable")
      return
    }

    val updateType = when {
      info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE) -> AppUpdateType.IMMEDIATE
      info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE) -> AppUpdateType.FLEXIBLE
      else -> {
        promise.resolve("unavailable")
        return
      }
    }

    if (updateType == AppUpdateType.FLEXIBLE) {
      registerFlexibleListener(manager)
    }

    activity.runOnUiThread {
      try {
        pendingUpdatePromise = promise
        val started = manager.startUpdateFlowForResult(
          info,
          activity,
          AppUpdateOptions.defaultOptions(updateType),
          PLAY_UPDATE_REQUEST_CODE,
        )
        if (!started) {
          pendingUpdatePromise = null
          unregisterFlexibleListener()
          promise.resolve("failed")
        }
      } catch (_: Throwable) {
        pendingUpdatePromise = null
        unregisterFlexibleListener()
        promise.resolve("failed")
      }
    }
  }

  private fun registerFlexibleListener(manager: AppUpdateManager) {
    unregisterFlexibleListener()
    val listener = InstallStateUpdatedListener { state ->
      if (state.installStatus() == InstallStatus.DOWNLOADED) {
        unregisterFlexibleListener()
        manager.completeUpdate()
      } else if (
        state.installStatus() == InstallStatus.CANCELED ||
        state.installStatus() == InstallStatus.FAILED ||
        state.installStatus() == InstallStatus.INSTALLED
      ) {
        unregisterFlexibleListener()
      }
    }
    activeFlexibleManager = manager
    activeFlexibleListener = listener
    manager.registerListener(listener)
  }

  private fun unregisterFlexibleListener() {
    val manager = activeFlexibleManager
    val listener = activeFlexibleListener
    activeFlexibleManager = null
    activeFlexibleListener = null
    if (manager != null && listener != null) {
      runCatching { manager.unregisterListener(listener) }
    }
  }

  private fun readInstallingPackageName(context: Context): String? {
    return runCatching {
      val pm = context.packageManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        pm.getInstallSourceInfo(context.packageName).installingPackageName
      } else {
        @Suppress("DEPRECATION")
        pm.getInstallerPackageName(context.packageName)
      }
    }.getOrNull()
  }

  private fun readBuildChannel(context: Context): String? {
    return runCatching {
      val pm = context.packageManager
      val appInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getApplicationInfo(
          context.packageName,
          PackageManager.ApplicationInfoFlags.of(PackageManager.GET_META_DATA.toLong()),
        )
      } else {
        @Suppress("DEPRECATION")
        pm.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
      }
      appInfo.metaData?.getString(DISTRIBUTION_CHANNEL_META_KEY)?.trim()?.takeIf { it.isNotEmpty() }
    }.getOrNull()
  }

  private fun openAppOpenByDefaultSettings(context: Context, activity: Activity?): Boolean {
    val packageUri = Uri.parse("package:${context.packageName}")
    val candidates = buildList {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        add(Intent(Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS, packageUri))
      }
      add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri))
    }

    for (intent in candidates) {
      val started = runCatching {
        if (activity != null) {
          activity.startActivity(intent)
        } else {
          intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          context.startActivity(intent)
        }
        true
      }.getOrDefault(false)
      if (started) {
        return true
      }
    }
    return false
  }
}
