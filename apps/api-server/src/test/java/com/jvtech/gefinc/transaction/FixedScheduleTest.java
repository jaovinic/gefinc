package com.jvtech.gefinc.transaction;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;

class FixedScheduleTest {

  // Mesmos vetores usados por packages/utils (recurrenceDueDate).
  private static final Path FIXTURES =
      Path.of("..", "..", "packages", "core-models", "fixtures", "recurrence.json");

  @TestFactory
  List<DynamicTest> vetoresDeData() throws IOException {
    List<DynamicTest> tests = new ArrayList<>();
    for (JsonNode v : new ObjectMapper().readTree(FIXTURES.toFile()).get("dates")) {
      tests.add(
          DynamicTest.dynamicTest(
              v.get("name").asText(),
              () ->
                  assertThat(
                          FixedSchedule.step(
                              LocalDate.parse(v.get("anchor").asText()),
                              RecurrenceFrequency.valueOf(v.get("frequency").asText()),
                              v.get("index").asInt()))
                      .isEqualTo(LocalDate.parse(v.get("expected").asText()))));
    }
    assertThat(tests).hasSizeGreaterThanOrEqualTo(13);
    return tests;
  }

  @TestFactory
  List<DynamicTest> vetoresDeCartao() throws IOException {
    List<DynamicTest> tests = new ArrayList<>();
    for (JsonNode v : new ObjectMapper().readTree(FIXTURES.toFile()).get("card")) {
      tests.add(
          DynamicTest.dynamicTest(
              v.get("name").asText(),
              () ->
                  assertThat(
                          DueDateCalculator.invoiceDueDate(
                              FixedSchedule.step(
                                  LocalDate.parse(v.get("purchaseDate").asText()),
                                  RecurrenceFrequency.valueOf(v.get("frequency").asText()),
                                  v.get("index").asInt()),
                              v.get("closingDay").asInt(),
                              v.get("dueDay").asInt()))
                      .isEqualTo(LocalDate.parse(v.get("expected").asText()))));
    }
    assertThat(tests).hasSizeGreaterThanOrEqualTo(3);
    return tests;
  }

  @Test
  void soSemanalEQuinzenalRepetemOMes() {
    assertThat(RecurrenceFrequency.WEEKLY.repeatsMonth()).isTrue();
    assertThat(RecurrenceFrequency.BIWEEKLY.repeatsMonth()).isTrue();
    assertThat(RecurrenceFrequency.MONTHLY.repeatsMonth()).isFalse();
    assertThat(RecurrenceFrequency.QUARTERLY.repeatsMonth()).isFalse();
    assertThat(RecurrenceFrequency.SEMIANNUAL.repeatsMonth()).isFalse();
    assertThat(RecurrenceFrequency.ANNUAL.repeatsMonth()).isFalse();
  }
}
