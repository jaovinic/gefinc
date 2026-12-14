package com.jvtech.gefinc.goal;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;

class GoalCalculatorTest {

  @Test
  void progressPercentNaoArredondaParaCemAntesDeAtingirAlvo() {
    assertThat(GoalCalculator.progressPercent(new BigDecimal("999.99"), new BigDecimal("1000.00")))
        .isEqualTo(99.9);
    assertThat(GoalCalculator.progressPercent(new BigDecimal("1000.00"), new BigDecimal("1000.00")))
        .isEqualTo(100.0);
    assertThat(GoalCalculator.progressPercent(new BigDecimal("1250.00"), new BigDecimal("1000.00")))
        .isEqualTo(125.0);
    assertThat(GoalCalculator.progressPercent(new BigDecimal("0.00"), new BigDecimal("1000.00")))
        .isEqualTo(0.0);
  }

  @Test
  void projecaoSemPrazoOuInativaOmiteCamposDePrazoERitmo() {
    Instant created = Instant.parse("2026-01-10T15:00:00Z");
    LocalDate today = LocalDate.of(2026, 6, 15);

    GoalCalculator.Projection semPrazo =
        GoalCalculator.project(
            new BigDecimal("1000.00"),
            new BigDecimal("250.00"),
            null,
            GoalStatus.ACTIVE,
            created,
            today);
    assertThat(semPrazo.currentAmount()).isEqualByComparingTo("250.00");
    assertThat(semPrazo.remainingAmount()).isEqualByComparingTo("750.00");
    assertThat(semPrazo.progressPercent()).isEqualTo(25.0);
    assertThat(semPrazo.monthsRemaining()).isNull();
    assertThat(semPrazo.suggestedMonthlyContribution()).isNull();
    assertThat(semPrazo.paceStatus()).isNull();

    GoalCalculator.Projection arquivada =
        GoalCalculator.project(
            new BigDecimal("1000.00"),
            new BigDecimal("250.00"),
            LocalDate.of(2026, 12, 31),
            GoalStatus.ARCHIVED,
            created,
            today);
    assertThat(arquivada.monthsRemaining()).isNull();
    assertThat(arquivada.suggestedMonthlyContribution()).isNull();
    assertThat(arquivada.paceStatus()).isNull();
  }

  @Test
  void calculaMesesRestantesEAporteMensalSugeridoComTeto() {
    Instant created = Instant.parse("2026-01-01T15:00:00Z");
    LocalDate today = LocalDate.of(2026, 10, 15);
    LocalDate target = LocalDate.of(2026, 12, 20); // out, nov, dez -> 3 meses

    GoalCalculator.Projection proj =
        GoalCalculator.project(
            new BigDecimal("1000.00"), BigDecimal.ZERO, target, GoalStatus.ACTIVE, created, today);
    assertThat(proj.monthsRemaining()).isEqualTo(3);
    assertThat(proj.suggestedMonthlyContribution()).isEqualByComparingTo("333.34");
  }

  @Test
  void classificaRitmosAheadOnTrackBehindOverdueECompleted() {
    // 100 dias entre 2026-01-01 e 2026-04-11; hoje = 2026-02-20 (50 dias -> esperado 500.00)
    Instant created = Instant.parse("2026-01-01T15:00:00Z");
    LocalDate target = LocalDate.of(2026, 4, 11);
    LocalDate today = LocalDate.of(2026, 2, 20);

    assertThat(
            GoalCalculator.project(
                    new BigDecimal("1000.00"),
                    new BigDecimal("525.00"),
                    target,
                    GoalStatus.ACTIVE,
                    created,
                    today)
                .paceStatus())
        .isEqualTo(GoalPaceStatus.AHEAD);

    assertThat(
            GoalCalculator.project(
                    new BigDecimal("1000.00"),
                    new BigDecimal("500.00"),
                    target,
                    GoalStatus.ACTIVE,
                    created,
                    today)
                .paceStatus())
        .isEqualTo(GoalPaceStatus.ON_TRACK);

    assertThat(
            GoalCalculator.project(
                    new BigDecimal("1000.00"),
                    new BigDecimal("470.00"),
                    target,
                    GoalStatus.ACTIVE,
                    created,
                    today)
                .paceStatus())
        .isEqualTo(GoalPaceStatus.BEHIND);

    assertThat(
            GoalCalculator.project(
                    new BigDecimal("1000.00"),
                    new BigDecimal("1000.00"),
                    target,
                    GoalStatus.ACTIVE,
                    created,
                    today)
                .paceStatus())
        .isEqualTo(GoalPaceStatus.COMPLETED);

    GoalCalculator.Projection overdue =
        GoalCalculator.project(
            new BigDecimal("1000.00"),
            new BigDecimal("600.00"),
            LocalDate.of(2026, 2, 10),
            GoalStatus.ACTIVE,
            created,
            today);
    assertThat(overdue.paceStatus()).isEqualTo(GoalPaceStatus.OVERDUE);
    assertThat(overdue.monthsRemaining()).isEqualTo(0);
    assertThat(overdue.suggestedMonthlyContribution()).isEqualByComparingTo("400.00");
  }

  @Test
  void noDiaDaCriacaoSemDiasDecorridosUsaAheadQuandoHaSaldoEOnTrackQuandoZero() {
    Instant created = Instant.parse("2026-11-15T15:00:00Z");
    LocalDate today = LocalDate.of(2026, 11, 15);
    LocalDate target = LocalDate.of(2027, 5, 15);

    assertThat(
            GoalCalculator.project(
                    new BigDecimal("1000.00"),
                    BigDecimal.ZERO,
                    target,
                    GoalStatus.ACTIVE,
                    created,
                    today)
                .paceStatus())
        .isEqualTo(GoalPaceStatus.ON_TRACK);

    assertThat(
            GoalCalculator.project(
                    new BigDecimal("1000.00"),
                    new BigDecimal("100.00"),
                    target,
                    GoalStatus.ACTIVE,
                    created,
                    today)
                .paceStatus())
        .isEqualTo(GoalPaceStatus.AHEAD);
  }
}
