package com.qureocity.floor

import android.app.*
import android.appwidget.*
import android.content.*
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import java.io.File

private const val MAX_AGE = 3600000L
// Retain the two older receiver names so placed widgets survive the upgrade.
private val adminOnlyProviders = listOf(StaffSmall::class.java, StaffExpanded::class.java, CombinedWidget::class.java)
private val providers = listOf(AdminWidget::class.java, EmployeeWidget::class.java) + adminOnlyProviders

private fun Context.ids(type: Class<*>) =
  AppWidgetManager.getInstance(this).getAppWidgetIds(ComponentName(this, type))

private fun Context.cache() = File(noBackupFilesDir, "qc_floor.json")

@Synchronized
private fun snapshot(ctx: Context): JSONObject? {
  if (!ctx.cache().exists()) return null
  val value = runCatching { JSONObject(ctx.cache().readText()) }.getOrNull()
  if (value != null && value.optInt("format") == 2 &&
      System.currentTimeMillis() - value.optLong("at") in 0L until MAX_AGE) return value
  ctx.cache().delete()
  return null
}

@Synchronized
private fun publish(ctx: Context, json: String?) {
  if (json == null || providers.none { ctx.ids(it).isNotEmpty() }) ctx.cache().delete()
  else ctx.cache().writeText(json)
  providers.forEach { render(ctx, it) }
}

class FloorModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("QureoFloor")
    Function("installed") {
      val ctx = requireNotNull(appContext.reactContext)
      providers.any { ctx.ids(it).isNotEmpty() }
    }
    Function("setAdmin") { admin: Boolean ->
      val ctx = requireNotNull(appContext.reactContext)
      val pm = ctx.packageManager
      val state = if (admin) PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
      // An expired or missing cache does not mean the launcher cleared its last bitmap.
      if (!admin && snapshot(ctx)?.optString("role") != "staff") publish(ctx, null)
      for (type in adminOnlyProviders) {
        val component = ComponentName(ctx, type)
        if (pm.getComponentEnabledSetting(component) != state)
          pm.setComponentEnabledSetting(component, state, PackageManager.DONT_KILL_APP)
      }
      true
    }
    AsyncFunction("publish") { json: String? ->
      publish(requireNotNull(appContext.reactContext), json)
    }
  }
}

open class FloorProvider : AppWidgetProvider() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == "com.qureocity.RECOLOR") render(context, javaClass)
    else super.onReceive(context, intent)
  }
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = render(context, javaClass)
  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) =
    render(context, javaClass)
  override fun onDisabled(context: Context) {
    if (providers.none { context.ids(it).isNotEmpty() }) publish(context, null)
  }
}
class AdminWidget : FloorProvider()
class EmployeeWidget : FloorProvider()
class StaffSmall : FloorProvider()
class StaffExpanded : FloorProvider()
class CombinedWidget : FloorProvider()

private fun launch(ctx: Context, path: String): PendingIntent {
  val intent = requireNotNull(ctx.packageManager.getLaunchIntentForPackage(ctx.packageName))
  intent.action = Intent.ACTION_VIEW
  intent.data = Uri.parse("qureocity://widget/$path")
  intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
  return PendingIntent.getActivity(ctx, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
}

private fun render(ctx: Context, type: Class<*>) {
  val ids = ctx.ids(type)
  if (ids.isEmpty()) return
  val staff = type == StaffSmall::class.java || type == StaffExpanded::class.java
  val combined = type == CombinedWidget::class.java
  val expanded = combined || type == AdminWidget::class.java || type == StaffExpanded::class.java
  val manager = AppWidgetManager.getInstance(ctx)
  val data = snapshot(ctx)?.takeIf { type !in adminOnlyProviders || it.optString("role") == "admin" }
  val role = data?.optString("role") ?: "open"
  val list = if (staff) "staff" else "kids"
  val path = if (role == "admin" && !combined) "admin/$list" else role
  val now = System.currentTimeMillis()
  val tile = WidgetStyle(ctx, data, staff, expanded, now, combined)
  for (id in ids) {
    val options = manager.getAppWidgetOptions(id)
    val width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)
    val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
    val views = RemoteViews(ctx.packageName, R.layout.qc_tile)
    views.setImageViewBitmap(R.id.tile, tile.draw(width, height))
    views.setContentDescription(R.id.tile, tile.description())
    views.setOnClickPendingIntent(R.id.tile, launch(ctx, path))
    views.setViewVisibility(R.id.reload, if (expanded) View.VISIBLE else View.GONE)
    views.setOnClickPendingIntent(R.id.reload, launch(ctx, role))
    manager.updateAppWidget(id, views)
  }
  // Only visible timed rows need minute updates. Android can defer alarms in Doze.
  val alarm = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
  val token = PendingIntent.getBroadcast(ctx, 0, Intent("com.qureocity.RECOLOR").setComponent(ComponentName(ctx, type)),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  alarm.cancel(token)
  if (data != null) alarm.set(AlarmManager.RTC, minOf(tile.nextUpdate(), data.getLong("at") + MAX_AGE), token)
}
