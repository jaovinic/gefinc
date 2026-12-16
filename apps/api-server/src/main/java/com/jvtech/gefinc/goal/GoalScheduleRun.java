package com.jvtech.gefinc.goal;

import jakarta.persistence.Column;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.time.Instant;
import java.time.LocalDate;

/** Resultado da ocorrência de um dia do aporte automático. */
@Entity
@Table(name = "goal_schedule_runs")
public class GoalScheduleRun {

  @EmbeddedId private GoalScheduleRunId id;

  @Column(name = "user_id", nullable = false, updatable = false)
  private long userId;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 24)
  private GoalScheduleResult result;

  @Column(name = "contribution_id")
  private Long contributionId;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt;

  /** Só o descarte do aviso escreve, para que o job nunca o sobrescreva. */
  @Column(name = "dismissed_at", insertable = false, updatable = false)
  private Instant dismissedAt;

  protected GoalScheduleRun() {}

  public GoalScheduleRun(long goalId, long userId, LocalDate occurrenceDate) {
    this.id = new GoalScheduleRunId(goalId, occurrenceDate);
    this.userId = userId;
  }

  public void record(GoalScheduleResult result, Long contributionId, Instant now) {
    this.result = result;
    this.contributionId = contributionId;
    this.updatedAt = now;
  }

  public long getGoalId() {
    return id.goalId();
  }

  public LocalDate getOccurrenceDate() {
    return id.occurrenceDate();
  }

  public GoalScheduleResult getResult() {
    return result;
  }

  @Override
  public String toString() {
    return "GoalScheduleRun[goalId=" + id.goalId() + ", date=" + id.occurrenceDate() + "]";
  }
}
