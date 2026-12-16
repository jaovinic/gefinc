package com.jvtech.gefinc.goal;

import static com.jvtech.gefinc.goal.GoalFrequency.BIWEEKLY;
import static com.jvtech.gefinc.goal.GoalFrequency.DAILY;
import static com.jvtech.gefinc.goal.GoalFrequency.MONTHLY;
import static com.jvtech.gefinc.goal.GoalFrequency.WEEKLY;
import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Ocorrências do aporte automático: função pura do início, da frequência e do dia. */
class GoalScheduleCalendarTest {

  private static LocalDate day(String iso) {
    return LocalDate.parse(iso);
  }

  private static List<String> occurrences(
      String start, GoalFrequency frequency, String from, String to) {
    return day(from)
        .datesUntil(day(to).plusDays(1))
        .filter(d -> GoalScheduleCalendar.isOccurrence(day(start), frequency, d))
        .map(LocalDate::toString)
        .toList();
  }

  private static String next(String start, GoalFrequency frequency, String from) {
    return GoalScheduleCalendar.nextOccurrence(day(start), frequency, day(from)).toString();
  }

  @Test
  void diarioValeTodoDiaAPartirDoInicio() {
    assertThat(occurrences("2026-11-10", DAILY, "2026-11-08", "2026-11-12"))
        .containsExactly("2026-11-10", "2026-11-11", "2026-11-12");
  }

  @Test
  void semanalRepeteNoDiaDaSemanaDoInicio() {
    assertThat(occurrences("2026-12-22", WEEKLY, "2026-12-01", "2027-01-12"))
        .containsExactly("2026-12-22", "2026-12-29", "2027-01-05", "2027-01-12");
  }

  @Test
  void quinzenalContaQuinzeDiasDoInicio() {
    assertThat(occurrences("2026-12-20", BIWEEKLY, "2026-12-01", "2027-02-10"))
        .containsExactly("2026-12-20", "2027-01-04", "2027-01-19", "2027-02-03");
  }

  @Test
  void mensalNoDia31UsaOUltimoDiaDoMesMaisCurtoEVolta() {
    assertThat(occurrences("2027-01-31", MONTHLY, "2026-12-01", "2027-05-31"))
        .containsExactly("2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31");
  }

  @Test
  void mensalNosDias29E30EmFevereiroBissextoENao() {
    assertThat(occurrences("2027-01-29", MONTHLY, "2027-02-01", "2027-03-31"))
        .containsExactly("2027-02-28", "2027-03-29");
    assertThat(occurrences("2027-12-29", MONTHLY, "2028-02-01", "2028-03-31"))
        .containsExactly("2028-02-29", "2028-03-29");
    assertThat(occurrences("2027-12-30", MONTHLY, "2028-02-01", "2028-03-31"))
        .containsExactly("2028-02-29", "2028-03-30");
    assertThat(occurrences("2026-11-30", MONTHLY, "2027-02-01", "2027-02-28"))
        .containsExactly("2027-02-28");
  }

  @Test
  void mensalAtravessaAViradaDoAno() {
    assertThat(occurrences("2026-11-15", MONTHLY, "2026-11-01", "2027-02-28"))
        .containsExactly("2026-11-15", "2026-12-15", "2027-01-15", "2027-02-15");
  }

  @Test
  void antesDoInicioNaoHaOcorrencia() {
    for (GoalFrequency frequency : GoalFrequency.values()) {
      assertThat(GoalScheduleCalendar.isOccurrence(day("2026-11-10"), frequency, day("2026-10-10")))
          .as(frequency.name())
          .isFalse();
    }
  }

  @Test
  void proximaOcorrenciaIncluiODiaPedido() {
    assertThat(next("2026-11-10", DAILY, "2026-11-01")).isEqualTo("2026-11-10");
    assertThat(next("2026-11-10", DAILY, "2026-11-20")).isEqualTo("2026-11-20");
    assertThat(next("2026-11-10", WEEKLY, "2026-11-17")).isEqualTo("2026-11-17");
    assertThat(next("2026-11-10", WEEKLY, "2026-11-18")).isEqualTo("2026-11-24");
    assertThat(next("2026-11-10", BIWEEKLY, "2026-11-11")).isEqualTo("2026-11-25");
    assertThat(next("2026-01-31", MONTHLY, "2026-02-01")).isEqualTo("2026-02-28");
    assertThat(next("2026-01-31", MONTHLY, "2026-03-01")).isEqualTo("2026-03-31");
    assertThat(next("2026-12-15", MONTHLY, "2026-12-16")).isEqualTo("2027-01-15");
    assertThat(next("2026-11-10", MONTHLY, "2026-11-01")).isEqualTo("2026-11-10");
  }
}
