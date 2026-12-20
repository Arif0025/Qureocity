package com.qureocity.floor

// Standalone JVM check: compile this with WidgetSessionTimer.kt, then run WidgetSessionTimerTestKt.
fun main() {
  val end = 9_000_000L
  val minute = 60_000L
  val warning = 15 * minute

  val early = widgetSessionTimer(end, end - 42 * minute - 1, warning)
  check(early.label == "43m left" && early.tone == TimerTone.NORMAL && early.nextAt == end - 42 * minute) { early }

  val warningBoundary = widgetSessionTimer(end, end - warning, warning)
  check(warningBoundary.label == "15m left" && warningBoundary.tone == TimerTone.WARNING) { warningBoundary }

  val lastSecond = widgetSessionTimer(end, end - 1, warning)
  check(lastSecond.label == "1m left" && lastSecond.nextAt == end) { lastSecond }

  val due = widgetSessionTimer(end, end, warning)
  check(due.label == "<1m over" && due.tone == TimerTone.OVERDUE && due.nextAt == end + minute) { due }

  val late = widgetSessionTimer(end, end + 12 * minute + 1, warning)
  check(late.label == "+12m over" && late.tone == TimerTone.OVERDUE && late.nextAt == end + 13 * minute) { late }

  val untimed = widgetSessionTimer(0, end, warning)
  check(untimed.label == "Active" && untimed.tone == TimerTone.NORMAL && untimed.nextAt == Long.MAX_VALUE) { untimed }

  println("Widget session timer checks passed")
}
