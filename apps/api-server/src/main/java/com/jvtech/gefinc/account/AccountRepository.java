package com.jvtech.gefinc.account;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Toda consulta é filtrada pelo usuário dono (Princípio III). */
public interface AccountRepository extends JpaRepository<Account, Long> {

  @Query("select a from Account a where a.userId = :userId order by lower(a.name)")
  List<Account> findAllOfUser(@Param("userId") long userId);

  @Query(
      "select a from Account a where a.userId = :userId and a.active = true order by lower(a.name)")
  List<Account> findActiveOfUser(@Param("userId") long userId);

  Optional<Account> findByIdAndUserId(long id, long userId);

  /** Cartões ligados a uma conta bancária (para avisar antes de excluir ou inativar). */
  @Query(
      "select a from Account a where a.userId = :userId and a.bankAccountId = :bankAccountId"
          + " order by lower(a.name)")
  List<Account> findCardsOfBank(
      @Param("userId") long userId, @Param("bankAccountId") long bankAccountId);

  @Query(
      "select count(a) > 0 from Account a where a.userId = :userId and a.active = true"
          + " and lower(a.name) = lower(:name) and (:excludeId is null or a.id <> :excludeId)")
  boolean activeNameExists(
      @Param("userId") long userId, @Param("name") String name, @Param("excludeId") Long excludeId);

  /**
   * Trava a linha da conta até o fim da transação, serializando operações sobre as suas faturas.
   */
  @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
  @Query("select a from Account a where a.id = :id and a.userId = :userId")
  Optional<Account> findForUpdate(@Param("id") long id, @Param("userId") long userId);

  /**
   * Se o usuário tem receita vencida por liquidar, trava todas as contas dele, em ordem de id; sem
   * nenhuma, não trava nada. Todas, e não só as das receitas: a operação que vem depois pode travar
   * qualquer uma delas.
   */
  @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
  @Query(
      "select a from Account a where a.userId = :userId and exists (select t.id from Transaction t,"
          + " Category c, Account d where t.userId = :userId"
          + " and t.status = com.jvtech.gefinc.transaction.TransactionStatus.PENDING"
          + " and t.dueDate <= :today"
          + " and c.id = t.categoryId and c.userId = :userId"
          + " and c.type = com.jvtech.gefinc.category.CategoryType.INCOME"
          + " and d.id = t.accountId and d.userId = :userId"
          + " and d.type in (com.jvtech.gefinc.account.AccountType.CHECKING,"
          + " com.jvtech.gefinc.account.AccountType.CASH))"
          + " order by a.id")
  List<Account> lockAllIfIncomeDue(
      @Param("userId") long userId, @Param("today") java.time.LocalDate today);
}
