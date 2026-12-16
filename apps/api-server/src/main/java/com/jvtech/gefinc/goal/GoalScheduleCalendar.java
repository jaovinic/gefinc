package com.jvtech.gefinc.goal;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;

/** Ocorrências do aporte automático: função pura do início, da frequência e do dia. */
final class GoalScheduleCalendar {

  private GoalScheduleCalendar() {}

  static boolean isOccurrence(LocalDate start, GoalFrequency frequency, LocalDate day) {
    if (day.isBefore(start)) {
      return false;
    }
    return switch (frequency) {
      case DAILY -> true;
      case WEEKLY -> ChronoUnit.DAYS.between(start, day) % 7 == 0;
      case BIWEEKLY -> ChronoUnit.DAYS.between(start, day) % 15 == 0;
      // Início nos dias 29 a 31 cai no último dia dos meses mais curtos.
      case MONTHLY -> day.getDayOfMonth() == Math.min(start.getDayOfMonth(), day.lengthOfMonth());
    };
  }

  /** Primeira ocorrência a partir de {@code from}, inclusive. */
  static LocalDate nextOccurrence(LocalDate start, GoalFrequency frequency, LocalDate from) {
    LocalDate day = from.isBefore(start) ? start : from;
    while (!isOccurrence(start, frequency, day)) {
      day = day.plusDays(1);
    }
    return day;
  }
}
