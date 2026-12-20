package com.qureocity.floor

private const val MINUTE = 60_000L

internal enum class TimerTone { NORMAL, WARNING, OVERDUE }
internal data class SessionTimer(val label: String, val tone: TimerTone, val nextAt: Long)

internal fun widgetSessionTimer(end: Long, now: Long, warning: Long): SessionTimer {
  if (end <= 0) return SessionTimer("Active", TimerTone.NORMAL, Long.MAX_VALUE)
  val left = end - now
  if (left <= 0) {
    val minutes = -left / MINUTE
    val label = if (minutes == 0L) "<1m over" else "+${minutes}m over"
    return SessionTimer(label, TimerTone.OVERDUE, end + (minutes + 1) * MINUTE)
  }
  // Round remaining time up so a session never shows 0m left before its deadline.
  val minutes = (left - 1) / MINUTE + 1
  val nextAt = end - (minutes - 1) * MINUTE
  val tone = if (left <= warning) TimerTone.WARNING else TimerTone.NORMAL
  return SessionTimer("${minutes}m left", tone, nextAt)
}
