package com.jvtech.gefinc.tag;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.tag.TagDtos.TagSummary;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

class TagServiceTest {

  private final TagRepository tags = mock(TagRepository.class);
  private final TransactionGroupTagRepository groupTags = mock(TransactionGroupTagRepository.class);
  private final TagSummaryQuery summaryQuery = mock(TagSummaryQuery.class);
  private final Clock clock = Clock.fixed(Instant.parse("2026-11-15T12:00:00Z"), ZoneOffset.UTC);
  private final TagService service = new TagService(tags, groupTags, summaryQuery, clock);

  @Test
  void normalizeTagNameRemoveEspacosEControle() {
    assertThat(TagService.normalizeTagName("  viagem\t\r\nferias  ")).isEqualTo("viagemferias");
  }

  @Test
  void normalizeTagNameRejeitaVazioAposLimpeza() {
    assertThatThrownBy(() -> TagService.normalizeTagName("  \t\r\n  "))
        .isInstanceOf(ApiException.class)
        .satisfies(
            e -> assertThat(((ApiException) e).code()).isEqualTo(ErrorCode.VALIDATION_ERROR));
  }

  @Test
  void normalizeNotesPreservaQuebraDeLinhaERemoveOutrosCaracteresDeControle() {
    assertThat(TagService.normalizeNotes("  Linha 1\u0007\nLinha 2  "))
        .isEqualTo("Linha 1\nLinha 2");
    assertThat(TagService.normalizeNotes("   ")).isNull();
    assertThat(TagService.normalizeNotes(null)).isNull();
  }

  @Test
  void summaryCalculaSaldoEValidaPeriodo() {
    Tag viagem = new Tag(7L, "viagem", "#3B82F6", clock.instant());
    ReflectionTestUtils.setField(viagem, "id", 1L);
    TagSummaryQuery.RawSummary raw =
        new TagSummaryQuery.RawSummary(
            List.of(
                new TagSummaryQuery.PerTagRow(
                    viagem, new BigDecimal("500.0"), new BigDecimal("1200.5"), 3L)),
            new TagSummaryQuery.Totals(new BigDecimal("500.0"), new BigDecimal("1200.5"), 3L));
    when(summaryQuery.aggregate(eq(7L), any())).thenReturn(raw);

    TagSummary summary = service.summary(7L, null, null, null, null, null);
    assertThat(summary.incomeTotal()).isEqualByComparingTo("500.00");
    assertThat(summary.expenseTotal()).isEqualByComparingTo("1200.50");
    assertThat(summary.balance()).isEqualByComparingTo("-700.50");
    assertThat(summary.transactionCount()).isEqualTo(3L);
    assertThat(summary.items()).hasSize(1);
    assertThat(summary.items().get(0).balance()).isEqualByComparingTo("-700.50");

    assertThatThrownBy(
            () ->
                service.summary(
                    7L, null, LocalDate.of(2026, 11, 20), LocalDate.of(2026, 11, 10), null, null))
        .isInstanceOf(ApiException.class)
        .satisfies(e -> assertThat(((ApiException) e).code()).isEqualTo(ErrorCode.BAD_REQUEST));
  }

  @Test
  void dtosNaoExpemDadosNoToString() {
    assertThat(new TagDtos.TagInput("viagem", "#3B82F6").toString())
        .isEqualTo("TagInput[REDACTED]");
    assertThat(new TagDtos.TagPatch("viagem", "#3B82F6").toString())
        .isEqualTo("TagPatch[REDACTED]");
    assertThat(new TagDtos.TagResponse(1L, "viagem", "#3B82F6").toString())
        .isEqualTo("TagResponse[REDACTED]");
  }
}
