package com.jvtech.gefinc.goal;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Toda consulta é filtrada pelo usuário dono (Princípio III). */
public interface GoalScheduleRunRepository
    extends JpaRepository<GoalScheduleRun, GoalScheduleRunId> {

  @Query(
      "select r from GoalScheduleRun r where r.userId = :userId and r.id.goalId = :goalId"
          + " and r.id.occurrenceDate = :date")
  Optional<GoalScheduleRun> findOfDay(
      @Param("userId") long userId, @Param("goalId") long goalId, @Param("date") LocalDate date);

  /** A execução mais recente de cada meta, só se for do início da agenda atual em diante. */
  @Query(
      "select r from GoalScheduleRun r, GoalSchedule s where r.userId = :userId"
          + " and s.userId = :userId and s.goalId = r.id.goalId and r.id.goalId in :goalIds"
          + " and r.id.occurrenceDate >= s.startDate and r.id.occurrenceDate ="
          + " (select max(x.id.occurrenceDate) from GoalScheduleRun x"
          + " where x.userId = :userId and x.id.goalId = r.id.goalId)")
  List<GoalScheduleRun> findLatestSinceStart(
      @Param("userId") long userId, @Param("goalIds") Collection<Long> goalIds);

  /**
   * Por meta não excluída, os dias pulados antes de {@code today} e ainda não descartados. Cada
   * linha é {@code [goalId, nome da meta, quantidade, último dia]}.
   */
  @Query(
      "select g.id, g.name, count(r), max(r.id.occurrenceDate)"
          + " from GoalScheduleRun r, FinancialGoal g where r.userId = :userId"
          + " and g.userId = :userId and g.id = r.id.goalId and g.deletedAt is null"
          + " and r.result = com.jvtech.gefinc.goal.GoalScheduleResult.INSUFFICIENT_BALANCE"
          + " and r.id.occurrenceDate < :today and r.dismissedAt is null"
          + " group by g.id, g.name order by max(r.id.occurrenceDate) desc, g.id")
  List<Object[]> findSkippedBefore(@Param("userId") long userId, @Param("today") LocalDate today);

  /** Descarta os dias pulados até {@code through}, sem regravar um descarte anterior. */
  @Modifying
  @Query(
      "update GoalScheduleRun r set r.dismissedAt = :now where r.userId = :userId"
          + " and r.id.goalId = :goalId and r.id.occurrenceDate <= :through"
          + " and r.result = com.jvtech.gefinc.goal.GoalScheduleResult.INSUFFICIENT_BALANCE"
          + " and r.dismissedAt is null")
  void dismissSkipped(
      @Param("userId") long userId,
      @Param("goalId") long goalId,
      @Param("through") LocalDate through,
      @Param("now") Instant now);
}
