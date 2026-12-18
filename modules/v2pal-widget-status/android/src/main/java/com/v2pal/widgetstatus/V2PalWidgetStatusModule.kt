package com.v2pal.widgetstatus

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val PROVIDER_SUFFIX = "Provider"

class V2PalWidgetStatusModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("V2PalWidgetStatus")

    AsyncFunction("getInstalledWidgets") Coroutine { widgetNames: List<String> ->
      withContext(Dispatchers.Default) {
        val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
        val appWidgetManager =
          AppWidgetManager.getInstance(context) ?: return@withContext emptyList<String>()
        val packageName = context.packageName

        widgetNames
          .asSequence()
          .map { it.trim() }
          .filter { it.isNotEmpty() }
          .distinct()
          .filter { name ->
            val component = ComponentName(packageName, "$packageName.$name$PROVIDER_SUFFIX")
            val ids = appWidgetManager.getAppWidgetIds(component)
            ids != null && ids.isNotEmpty()
          }
          .sorted()
          .toList()
      }
    }
  }
}
