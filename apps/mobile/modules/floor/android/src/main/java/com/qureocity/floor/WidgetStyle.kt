package com.qureocity.floor

import android.content.Context
import android.graphics.*
import android.text.TextPaint
import android.text.TextUtils
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.*

/** Render at launcher dimensions. Canvas keeps the bundled fonts and pill shapes
 * consistent across hosts without relying on launcher support for custom views. */
internal class WidgetStyle(ctx: Context, private val data: JSONObject?, private val staff: Boolean,
                          private val expanded: Boolean, private val now: Long, private val combined: Boolean) {
  private data class Section(val staff: Boolean, val title: String, val count: Int, val rows: List<JSONObject>)

  private val config = data?.optJSONObject("config") ?: JSONObject()
  private val palette = config.optJSONObject("dark")
  private val kids = section(false)
  private val team = section(true)
  private val main = if (staff) team else kids
  private val columns = if (config.optBoolean("staffFirst")) listOf(team, kids) else listOf(kids, team)
  private val showTimers = config.optJSONObject("show")?.optBoolean("timers", true) ?: true
  private val warning = config.optInt("warningMinutes", 15).coerceIn(0, 1440) * 60000L
  private val regular = Typeface.createFromAsset(ctx.assets, "qc_instrument.ttf")
  private val bold = Typeface.createFromAsset(ctx.assets, "qc_lexend.ttf")
  private val ink = tint("text", "#F5F5F5")
  private val muted = Color.parseColor("#DED6E6")
  private val violet = Color.parseColor("#E0B6FF")
  private val paint = TextPaint(Paint.ANTI_ALIAS_FLAG)
  private val clock = SimpleDateFormat("hh:mm a", Locale.US).apply { timeZone = TimeZone.getTimeZone("Asia/Kolkata") }
  private fun tint(key: String, fallback: String): Int =
    runCatching { Color.parseColor(palette?.optString(key) ?: fallback) }.getOrDefault(Color.parseColor(fallback))

  private fun section(staff: Boolean): Section {
    val key = if (staff) "staff" else "kids"
    val title = config.optJSONObject("labels")?.optString(key)?.takeIf { it.isNotBlank() }
      ?: if (staff) "Staff On Site" else "Kids On Site"
    val count = data?.optInt(if (staff) "staffCount" else "kidCount") ?: 0
    val list = data?.optJSONArray(key)
    val rows = (0 until minOf(4, list?.length() ?: 0)).mapNotNull { list?.optJSONObject(it) }
    return Section(staff, title, count, rows)
  }

  private fun timer(row: JSONObject) = widgetSessionTimer(row.optLong("until"), now, warning)

  private fun badge(row: JSONObject, staff: Boolean): Pair<String, Int>? {
    if (staff) {
      val punch = row.optLong("punch")
      return (if (punch > 0) "In " + clock.format(Date(punch)) else "On site") to violet
    }
    if (!showTimers) return null
    val timer = timer(row)
    val color = when (timer.tone) {
      TimerTone.OVERDUE -> tint("overdue", "#FECACA")
      TimerTone.WARNING -> tint("warning", "#FDE68A")
      TimerTone.NORMAL -> tint("normal", "#62DF7D")
    }
    return timer.label to color
  }

  fun nextUpdate(): Long = if (staff || !showTimers) Long.MAX_VALUE else
    kids.rows.minOfOrNull { timer(it).nextAt } ?: Long.MAX_VALUE

  fun description() = if (data == null) "Open QureoCity" else
    (if (combined) columns else listOf(main)).joinToString(". ") { section ->
      "${section.title}, ${section.count}. " + section.rows.joinToString(". ") { row ->
        val status = if (section.staff && !expanded) null else badge(row, section.staff)?.first
        listOfNotNull(row.optString("name"), status).joinToString(", ")
      }
    }

  fun draw(width: Int, height: Int): Bitmap {
    val w = (if (width > 0) width else if (expanded) 358 else 172).coerceIn(100, 500).toFloat()
    val h = (if (height > 0) height else if (expanded) 244 else 172).coerceIn(90, 340).toFloat()
    val density = minOf(2f, kotlin.math.sqrt(245000f / (w*h)))
    val result = Bitmap.createBitmap((w*density).toInt(), (h*density).toInt(), Bitmap.Config.ARGB_8888)
    val canvas = Canvas(result)
    canvas.scale(density, density)
    fun box(x: Float, y: Float, right: Float, bottom: Float, radius: Float, color: Int) {
      paint.color = color
      canvas.drawRoundRect(x,y,right,bottom,radius,radius,paint)
    }
    fun text(value: String, x: Float, center: Float, size: Float, color: Int, heavy: Boolean = false,
             max: Float = w, align: Paint.Align = Paint.Align.LEFT): Float {
      paint.color = color
      paint.typeface = if (heavy) bold else regular
      paint.textAlign = align
      paint.textSize = size
      val line = TextUtils.ellipsize(value, paint, max.coerceAtLeast(1f), TextUtils.TruncateAt.END).toString()
      canvas.drawText(line, x, center - (paint.ascent()+paint.descent())/2f, paint)
      return paint.measureText(line)
    }
    val alpha = (config.optDouble("backgroundOpacity", .7).coerceIn(.6,1.0)*255).toInt()
    box(0f,0f,w,h,24f,(tint("background","#26232D") and 0xffffff) or (alpha shl 24))
    val nameSize = (config.optJSONObject("sizes")?.optInt("name",14) ?: 14).coerceIn(11,18).toFloat()
    if (data == null) {
      text("Open QureoCity",w/2,h/2,13f,ink,true,w-16,Paint.Align.CENTER)
      return result
    }
    fun reload(cx: Float, cy: Float, scale: Float) {
      paint.color = 0x1affffff
      canvas.drawCircle(cx,cy,11*scale,paint)
      paint.typeface = Typeface.DEFAULT
      paint.textAlign = Paint.Align.CENTER
      paint.color = muted
      paint.textSize = 15*scale
      canvas.drawText("↻",cx,cy+5*scale,paint)
    }
    if (combined) {
      val p = minOf(14f,w*.05f)
      val gutter = 14f
      val columnWidth = (w-2*p-gutter)/2
      val header = minOf(42f,h*.21f)
      val heading = header + 11f
      val rowTop = header + 23f
      val gap = (h-rowTop-22f)/4
      text("On Site",p,header*.52f,15f,ink,true,w-2*p-40f)
      reload(w-p-11f,header*.52f,1f)
      box(w/2-.4f,rowTop-4f,w/2+.4f,h-12f,0f,0x25ffffff)
      columns.forEachIndexed { index, section ->
        val x = p + index*(columnWidth+gutter)
        val countWidth = text("${section.count}",x+columnWidth,heading,13f,violet,true,columnWidth*.34f,Paint.Align.RIGHT)
        text(section.title,x,heading,12f,ink,true,columnWidth-countWidth-5f)
        section.rows.forEachIndexed { i, row ->
          val top = rowTop+i*gap
          if (i>0) box(x,top,x+columnWidth,top+.6f,0f,0x14ffffff)
          val status = badge(row, section.staff)
          text(row.optString("name"),x,top+gap*(if (status == null) .5f else .31f),
            minOf(nameSize,gap*.44f),ink,true,columnWidth)
          if (status != null) text(status.first,x,top+gap*.75f,minOf(11f,gap*.35f),status.second,false,columnWidth)
        }
        if (section.rows.isEmpty()) text("No one on site",x,rowTop+gap/2,11f,muted,false,columnWidth)
        val extra = section.count - section.rows.size
        if (section.rows.isNotEmpty() && extra > 0) text("+$extra more",x,h-10f,10f,muted,false,columnWidth)
      }
      return result
    }
    val (isStaff, title, count, rows) = main
    if (!expanded) {
      val p = minOf(16f,w*.08f,h*.08f)
      val scale = minOf(1f,w/155f,h/140f).coerceAtLeast(.75f)
      val right = text("$count",w-p,p+12*scale,24*scale,if(staff) violet else Color.parseColor("#FEC700"),true,w*.4f,Paint.Align.RIGHT)
      text(title,p,p+14*scale,12*scale,muted,false,w-2*p-right-4)
      val gap = minOf(23f,(h-2*p-24*scale)/4)
      rows.forEachIndexed { i,row ->
        val y = (h+24*scale)/2 + (i-1.5f)*gap
        val suffix = if (i==3 && count>4) " +${count-4}" else ""
        paint.typeface = regular
        paint.textSize = 13*scale
        val extra = paint.measureText(suffix)
        val status = if (isStaff) null else badge(row, false)
        val statusWidth = if (status == null) 0f else
          text(status.first,w-p,y,10*scale,status.second,false,w*.46f,Paint.Align.RIGHT) + 5f
        val length = text(row.optString("name"),p,y,(nameSize-1)*scale,if(i==0) ink else muted,false,w-2*p-extra-statusWidth)
        if (extra > 0) text(suffix,p+length,y,13*scale,muted)
      }
      if (rows.isEmpty()) text("No one on site",p,h*.56f,12f,muted,false,w-2*p)
      return result
    }
    val scale = minOf(1f,h/195f,w/310f).coerceAtLeast(.78f)
    val p = 14*scale
    val header = minOf(44f,h*.19f)
    val footer = minOf(38f,h*.16f)
    val gap = (h-header-footer)/4
    val stamp = clock.format(Date(data.getLong("at")))
    val timeWidth = text(stamp,w-p-30*scale,header*.55f,11*scale,muted,false,w*.32f,Paint.Align.RIGHT)
    val titleWidth = text(title,p,header*.55f,15*scale,ink,true,w-2*p-timeWidth-75*scale)
    text("· $count",p+titleWidth+6,header*.55f,12*scale,muted)
    val cx = w-p-11*scale
    val cy = header*.55f
    reload(cx,cy,scale)
    rows.forEachIndexed { i,row ->
      val y = header + gap*(i+.5f)
      if (i>0) box(p,y-gap/2,w-p,y-gap/2+.6f,0f,0x14ffffff)
      val status = badge(row, isStaff)
      var reserved = 0f
      if (status != null) {
        val (label,color) = status
        paint.typeface = regular
        paint.textSize = minOf(11*scale,gap*.55f)
        val badgeWidth = paint.measureText(label)+18*scale
        val badgeHeight = minOf(21*scale,gap*.83f)
        box(w-p-badgeWidth,y-badgeHeight/2,w-p,y+badgeHeight/2,12f,(color and 0xffffff) or 0x29_000000)
        text(label,w-p-badgeWidth/2,y,paint.textSize,color,false,badgeWidth,Paint.Align.CENTER)
        reserved = badgeWidth+6
      }
      text(row.optString("name"),p,y,minOf((nameSize-.5f)*scale,gap*.65f),ink,true,w-2*p-reserved)
    }
    if (rows.isEmpty()) text("No one on site",p,h/2,14f,muted)
    text("View all $count " + title.lowercase(Locale.US),p,h-footer/2,12*scale,violet,false,w-2*p-22)
    text("→",w-p,h-footer/2,17*scale,violet,true,22f,Paint.Align.RIGHT)
    return result
  }
}
