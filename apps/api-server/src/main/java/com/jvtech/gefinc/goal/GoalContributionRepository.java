package com.jvtech.gefinc.goal;

import java.math.BigDecimal;
import java.util.Collection;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Toda consulta é filtrada pelo usuário dono (Princípio III). */
public interface GoalContributionRepository extends JpaRepository<GoalContribution, Long> {

  @Query(
      "select c from GoalContribution c where c.userId = :userId and c.goalId = :goalId"
          + " order by c.contributionDate desc, c.id desc")
  List<GoalContribution> findAllOfGoal(@Param("userId") long userId, @Param("goalId") long goalId);

  @Query(
      "select c.goalId, coalesce(sum(c.amount), 0) from GoalContribution c"
          + " where c.userId = :userId and c.goalId in :goalIds group by c.goalId")
  List<Object[]> sumByGoalIds(
      @Param("userId") long userId, @Param("goalIds") Collection<Long> goalIds);

  @Query(
      "select coalesce(sum(c.amount), 0) from GoalContribution c"
          + " where c.userId = :userId and c.goalId = :goalId")
  BigDecimal sumByGoal(@Param("userId") long userId, @Param("goalId") long goalId);
}
