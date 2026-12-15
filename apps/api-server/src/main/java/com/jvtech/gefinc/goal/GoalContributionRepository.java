package com.jvtech.gefinc.goal;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Toda consulta é filtrada pelo usuário dono (Princípio III). */
public interface GoalContributionRepository extends JpaRepository<GoalContribution, Long> {

  @Query(
      "select c from GoalContribution c where c.userId = :userId and c.goalId = :goalId"
          + " order by c.contributionDate desc, c.id desc")
  List<GoalContribution> findAllOfGoal(@Param("userId") long userId, @Param("goalId") long goalId);

  /** A movimentação só é encontrada dentro da meta e do usuário informados. */
  @Query(
      "select c from GoalContribution c where c.id = :id and c.goalId = :goalId"
          + " and c.userId = :userId")
  Optional<GoalContribution> findOfGoal(
      @Param("id") long id, @Param("goalId") long goalId, @Param("userId") long userId);

  /**
   * Linhas {@code [goalId, total, externasPositivas, resgates]} por meta: o total de cada meta e as
   * parcelas de que sai o saldo inicial ainda não resgatado. Metas sem movimentação não voltam.
   */
  @Query(
      "select c.goalId, coalesce(sum(c.amount), 0),"
          + " coalesce(sum(case when c.funding = com.jvtech.gefinc.goal.GoalFunding.EXTERNAL"
          + " and c.amount > 0 then c.amount else 0 end), 0),"
          + " coalesce(sum(case when c.amount < 0 then c.amount else 0 end), 0)"
          + " from GoalContribution c"
          + " where c.userId = :userId and c.goalId in :goalIds group by c.goalId")
  List<Object[]> totalsByGoalIds(
      @Param("userId") long userId, @Param("goalIds") Collection<Long> goalIds);

  @Query(
      "select coalesce(sum(c.amount), 0) from GoalContribution c"
          + " where c.userId = :userId and c.goalId = :goalId")
  java.math.BigDecimal sumByGoal(@Param("userId") long userId, @Param("goalId") long goalId);

  /** Quantas movimentações de meta (de qualquer meta, inclusive excluída) usam a conta. */
  @Query(
      "select count(c) from GoalContribution c where c.userId = :userId"
          + " and c.accountId = :accountId")
  long countByAccount(@Param("userId") long userId, @Param("accountId") long accountId);

  /**
   * Linhas {@code [accountId, soma]} das movimentações de conta com data até {@code asOf}: o que os
   * aportes tiraram (positivo) menos o que os resgates devolveram a cada conta.
   */
  @Query(
      "select c.accountId, sum(c.amount) from GoalContribution c"
          + " where c.userId = :userId and c.funding = com.jvtech.gefinc.goal.GoalFunding.ACCOUNT"
          + " and c.contributionDate <= :asOf group by c.accountId")
  List<Object[]> sumsByAccountUntil(@Param("userId") long userId, @Param("asOf") LocalDate asOf);

  /**
   * Linhas {@code [accountId, data, aportes, resgates]} por conta e dia, com aportes em positivo e
   * resgates em negativo, mantidos separados para que no mesmo dia um não compense o outro.
   */
  @Query(
      "select c.accountId, c.contributionDate,"
          + " coalesce(sum(case when c.amount > 0 then c.amount else 0 end), 0),"
          + " coalesce(sum(case when c.amount < 0 then c.amount else 0 end), 0)"
          + " from GoalContribution c"
          + " where c.userId = :userId and c.funding = com.jvtech.gefinc.goal.GoalFunding.ACCOUNT"
          + " and c.contributionDate between :first and :last"
          + " group by c.accountId, c.contributionDate")
  List<Object[]> sumsByAccountAndDay(
      @Param("userId") long userId, @Param("first") LocalDate first, @Param("last") LocalDate last);
}
