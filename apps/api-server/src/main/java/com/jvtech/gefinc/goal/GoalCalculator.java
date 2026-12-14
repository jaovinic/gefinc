package com.jvtech.gefinc.goal;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;

/** Cálculos puros de progresso, aporte mensal sugerido e ritmo das metas financeiras. */
public final class GoalCalculator {

  static final ZoneId BUSINESS_ZONE = ZoneId.of("America/Sao_Paulo");

  private static final BigDecimal ZERO = BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);
  private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);
  private static final BigDecimal AHEAD_THRESHOLD = new BigDecimal("1.05");
  private static final BigDecimal BEHIND_THRESHOLD = new BigDecimal("0.95");

  private GoalCalculator() {}

  public record Projection(
      BigDecimal currentAmount,
      BigDecimal remainingAmount,
      double progressPercent,
      Integer monthsRemaining,
      BigDecimal suggestedMonthlyContribution,
      GoalPaceStatus paceStatus) {}

  public static BigDecimal scale(BigDecimal value) {
    return value == null ? ZERO : value.setScale(2, RoundingMode.HALF_UP);
  }

  public static BigDecimal remaining(BigDecimal targetAmount, BigDecimal currentAmount) {
    BigDecimal diff = scale(targetAmount).subtract(scale(currentAmount));
    return diff.signum() <= 0 ? ZERO : diff.setScale(2, RoundingMode.HALF_UP);
  }

  /**
   * Percentual de progresso com 1 casa decimal ({@link RoundingMode#HALF_UP}). Nunca exibe {@code
   * 100.0} enquanto {@code currentAmount < targetAmount} (retorna {@code 99.9}).
   */
  public static double progressPercent(BigDecimal currentAmount, BigDecimal targetAmount) {
    BigDecimal current = scale(currentAmount);
    BigDecimal target = scale(targetAmount);
    if (target.signum() <= 0 || current.signum() <= 0) {
      return 0.0;
    }
    BigDecimal pct = current.multiply(HUNDRED).divide(target, 1, RoundingMode.HALF_UP);
    if (current.compareTo(target) < 0 && pct.compareTo(HUNDRED) >= 0) {
      return 99.9;
    }
    return pct.doubleValue();
  }

  public static Projection project(
      BigDecimal targetAmount,
      BigDecimal rawCurrentAmount,
      LocalDate targetDate,
      GoalStatus status,
      Instant createdAt,
      LocalDate today) {
    BigDecimal target = scale(targetAmount);
    BigDecimal current = scale(rawCurrentAmount);
    BigDecimal rem = remaining(target, current);
    double pct = progressPercent(current, target);

    if (targetDate == null || status != GoalStatus.ACTIVE) {
      return new Projection(current, rem, pct, null, null, null);
    }

    int months = monthsRemaining(today, targetDate);
    BigDecimal suggested = suggestedMonthlyContribution(rem, months);
    LocalDate startDate = LocalDate.ofInstant(createdAt, BUSINESS_ZONE);
    GoalPaceStatus pace = paceStatus(target, current, startDate, targetDate, today);
    return new Projection(current, rem, pct, months, suggested, pace);
  }

  static int monthsRemaining(LocalDate today, LocalDate targetDate) {
    if (targetDate.isBefore(today)) {
      return 0;
    }
    long between = ChronoUnit.MONTHS.between(YearMonth.from(today), YearMonth.from(targetDate)) + 1;
    return (int) Math.max(0L, between);
  }

  static BigDecimal suggestedMonthlyContribution(BigDecimal remainingAmount, int monthsRemaining) {
    BigDecimal rem = scale(remainingAmount);
    if (rem.signum() <= 0) {
      return ZERO;
    }
    if (monthsRemaining <= 1) {
      return rem;
    }
    return rem.divide(BigDecimal.valueOf(monthsRemaining), 2, RoundingMode.CEILING);
  }

  static GoalPaceStatus paceStatus(
      BigDecimal targetAmount,
      BigDecimal currentAmount,
      LocalDate startDate,
      LocalDate targetDate,
      LocalDate today) {
    if (currentAmount.compareTo(targetAmount) >= 0) {
      return GoalPaceStatus.COMPLETED;
    }
    if (targetDate.isBefore(today)) {
      return GoalPaceStatus.OVERDUE;
    }
    long totalDays = ChronoUnit.DAYS.between(startDate, targetDate);
    long elapsedDays = Math.max(0L, ChronoUnit.DAYS.between(startDate, today));
    if (totalDays <= 0 || elapsedDays == 0) {
      return currentAmount.signum() > 0 ? GoalPaceStatus.AHEAD : GoalPaceStatus.ON_TRACK;
    }
    BigDecimal expected =
        targetAmount
            .multiply(BigDecimal.valueOf(elapsedDays), MathContext.DECIMAL64)
            .divide(BigDecimal.valueOf(totalDays), MathContext.DECIMAL64);
    if (expected.signum() <= 0) {
      return currentAmount.signum() > 0 ? GoalPaceStatus.AHEAD : GoalPaceStatus.ON_TRACK;
    }
    BigDecimal ratio = currentAmount.divide(expected, MathContext.DECIMAL64);
    if (ratio.compareTo(AHEAD_THRESHOLD) >= 0) {
      return GoalPaceStatus.AHEAD;
    }
    if (ratio.compareTo(BEHIND_THRESHOLD) < 0) {
      return GoalPaceStatus.BEHIND;
    }
    return GoalPaceStatus.ON_TRACK;
  }
}
