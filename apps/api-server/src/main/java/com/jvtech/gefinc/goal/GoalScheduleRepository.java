package com.jvtech.gefinc.goal;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Toda consulta é filtrada pelo usuário dono (Princípio III), salvo {@link #findCandidates}. */
public interface GoalScheduleRepository extends JpaRepository<GoalSchedule, Long> {

  @Query("select s from GoalSchedule s where s.goalId = :goalId and s.userId = :userId")
  Optional<GoalSchedule> findOfGoal(@Param("userId") long userId, @Param("goalId") long goalId);

  @Query("select s from GoalSchedule s where s.userId = :userId and s.goalId in :goalIds")
  List<GoalSchedule> findOfGoals(
      @Param("userId") long userId, @Param("goalIds") Collection<Long> goalIds);

  /**
   * Agendas ligadas, com conta, já iniciadas e sem aporte executado no dia, de todos os usuários.
   * Única consulta sem filtro por dono: serve só ao job e devolve apenas identificadores; cada
   * operação seguinte é filtrada pelo dono.
   */
  @Query(
      "select new com.jvtech.gefinc.goal.GoalScheduleCandidate(s.userId, s.goalId)"
          + " from GoalSchedule s where s.active = true and s.accountId is not null"
          + " and s.startDate <= :today and not exists (select 1 from GoalScheduleRun r"
          + " where r.id.goalId = s.goalId and r.userId = s.userId"
          + " and r.id.occurrenceDate = :today"
          + " and r.result = com.jvtech.gefinc.goal.GoalScheduleResult.EXECUTED)"
          + " order by s.userId, s.goalId")
  List<GoalScheduleCandidate> findCandidates(@Param("today") LocalDate today);
}
