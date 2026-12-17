package com.jvtech.gefinc.alert;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.jvtech.gefinc.alert.AlertDtos.AlertCandidate;
import com.jvtech.gefinc.alert.AlertDtos.AlertPreferenceInput;
import com.jvtech.gefinc.alert.AlertDtos.AlertPreferenceView;
import com.jvtech.gefinc.alert.AlertDtos.FinancialAlertListView;
import com.jvtech.gefinc.alert.AlertDtos.FinancialAlertView;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class AlertServiceTest {

  private static final Clock FIXED_CLOCK =
      Clock.fixed(Instant.parse("2026-11-10T12:00:00Z"), ZoneOffset.UTC);

  @Test
  void todosOsRecordsEEntidadesOcultamDadosNoToString() {
    Instant now = FIXED_CLOCK.instant();
    AlertPreference pref = AlertPreference.defaults(1L, now);
    FinancialAlert entity =
        new FinancialAlert(
            1L,
            AlertType.BUDGET_EXCEEDED,
            AlertSeverity.CRITICAL,
            "Título sensível",
            "R$ 9.999,99",
            "BUDGET_EXCEEDED:1:2026-11",
            AlertResourceType.BUDGET,
            1L,
            LocalDate.of(2026, 11, 1),
            now);
    FinancialAlertView view =
        new FinancialAlertView(
            1L,
            AlertType.BUDGET_EXCEEDED,
            AlertSeverity.CRITICAL,
            "Título sensível",
            "R$ 9.999,99",
            AlertResourceType.BUDGET,
            1L,
            YearMonth.of(2026, 11),
            null,
            null,
            now);
    FinancialAlertListView listView = new FinancialAlertListView(1, List.of(view));
    AlertPreferenceView prefView = new AlertPreferenceView(true, true, 3, true, true, true);
    AlertPreferenceInput prefInput = new AlertPreferenceInput(true, true, 3, true, true, true);
    AlertCandidate candidate =
        new AlertCandidate(
            AlertType.BUDGET_EXCEEDED,
            AlertSeverity.CRITICAL,
            "Título sensível",
            "R$ 9.999,99",
            "BUDGET_EXCEEDED:1:2026-11",
            AlertResourceType.BUDGET,
            1L,
            YearMonth.of(2026, 11));
    FinancialDataChangedEvent event = new FinancialDataChangedEvent(1L);

    for (Object o : List.of(pref, entity, view, listView, prefView, prefInput, candidate, event)) {
      assertThat(o.toString()).contains("[REDACTED]").doesNotContain("sensível", "9.999");
    }
  }

  @Test
  void markReadEDismissRetornam404QuandoAlertaNaoPertenceAoUsuario() {
    FinancialAlertRepository alertRepo = mock(FinancialAlertRepository.class);
    AlertPreferenceRepository prefRepo = mock(AlertPreferenceRepository.class);
    when(alertRepo.findByIdAndUserId(99L, 1L)).thenReturn(Optional.empty());

    AlertService service = new AlertService(alertRepo, prefRepo, FIXED_CLOCK);

    assertThatThrownBy(() -> service.markRead(1L, 99L))
        .isInstanceOf(ApiException.class)
        .extracting(e -> ((ApiException) e).code())
        .isEqualTo(ErrorCode.NOT_FOUND);
    assertThatThrownBy(() -> service.dismiss(1L, 99L))
        .isInstanceOf(ApiException.class)
        .extracting(e -> ((ApiException) e).code())
        .isEqualTo(ErrorCode.NOT_FOUND);
  }

  @Test
  void getPreferencesRetornaPadroesQuandoAindaNaoPersistido() {
    FinancialAlertRepository alertRepo = mock(FinancialAlertRepository.class);
    AlertPreferenceRepository prefRepo = mock(AlertPreferenceRepository.class);
    when(prefRepo.findByUserId(1L)).thenReturn(Optional.empty());

    AlertService service = new AlertService(alertRepo, prefRepo, FIXED_CLOCK);
    AlertPreferenceView view = service.getPreferences(1L);

    assertThat(view.budgetAlertsEnabled()).isTrue();
    assertThat(view.cardClosingAlertsEnabled()).isTrue();
    assertThat(view.cardClosingDaysBefore()).isEqualTo(3);
    assertThat(view.lowLimitAlertsEnabled()).isTrue();
    assertThat(view.cashflowAlertsEnabled()).isTrue();
    assertThat(view.atypicalSpendingAlertsEnabled()).isTrue();
  }

  @Test
  void listenerIsolaExcecoesParaNuncaReverterMutacaoPrincipal() {
    AlertEvaluationService evalService = mock(AlertEvaluationService.class);
    doThrow(new RuntimeException("falha simulada"))
        .when(evalService)
        .evaluateForUser(any(Long.class));

    AlertEvaluationListener listener = new AlertEvaluationListener(evalService);

    assertThatCode(() -> listener.onFinancialDataChanged(new FinancialDataChangedEvent(7L)))
        .doesNotThrowAnyException();
  }
}
