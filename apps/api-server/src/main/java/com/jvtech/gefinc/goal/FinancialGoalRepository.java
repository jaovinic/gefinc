package com.jvtech.gefinc.goal;

import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * Toda consulta é filtrada pelo usuário dono (Princípio III) e ignora metas excluídas logicamente:
 * meta excluída responde como inexistente.
 */
public interface FinancialGoalRepository extends JpaRepository<FinancialGoal, Long> {

  @Query(
      "select g from FinancialGoal g where g.userId = :userId and g.deletedAt is null"
          + " order by case g.status when 'ACTIVE' then 0 when 'COMPLETED' then 1 else 2 end,"
          + " case when g.targetDate is null then 1 else 0 end, g.targetDate asc, lower(g.name) asc")
  List<FinancialGoal> findAllOfUser(@Param("userId") long userId);

  @Query(
      "select g from FinancialGoal g where g.userId = :userId and g.status = :status"
          + " and g.deletedAt is null"
          + " order by case when g.targetDate is null then 1 else 0 end, g.targetDate asc, lower(g.name) asc")
  List<FinancialGoal> findByUserIdAndStatus(
      @Param("userId") long userId, @Param("status") GoalStatus status);

  @Query(
      "select g from FinancialGoal g where g.id = :id and g.userId = :userId"
          + " and g.deletedAt is null")
  Optional<FinancialGoal> findByIdAndUserId(@Param("id") long id, @Param("userId") long userId);

  /**
   * Trava a meta até o fim da transação, serializando aportes, resgates e exclusões concorrentes.
   * Meta excluída logicamente não é encontrada.
   */
  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @Query(
      "select g from FinancialGoal g where g.id = :id and g.userId = :userId"
          + " and g.deletedAt is null")
  Optional<FinancialGoal> findForUpdate(@Param("id") long id, @Param("userId") long userId);
}
