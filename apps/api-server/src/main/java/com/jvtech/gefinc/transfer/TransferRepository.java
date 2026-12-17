package com.jvtech.gefinc.transfer;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Toda consulta é filtrada pelo usuário dono (Princípio III). */
public interface TransferRepository extends JpaRepository<AccountTransfer, Long> {

  String IN_PERIOD =
      " from AccountTransfer t where t.userId = :userId"
          + " and t.transferDate between :from and :to"
          + " and (:accountId is null or t.fromAccountId = :accountId"
          + " or t.toAccountId = :accountId)";

  Optional<AccountTransfer> findByIdAndUserId(long id, long userId);

  /**
   * Transferências do período, da mais recente para a mais antiga; com {@code accountId}, só as que
   * têm a conta como origem ou destino.
   */
  @Query("select t" + IN_PERIOD + " order by t.transferDate desc, t.id desc")
  Page<AccountTransfer> search(
      @Param("userId") long userId,
      @Param("from") LocalDate from,
      @Param("to") LocalDate to,
      @Param("accountId") Long accountId,
      Pageable pageable);

  /** Quantas transferências {@link #search} alcança, sem carregar nenhuma. */
  @Query("select count(t)" + IN_PERIOD)
  long countBetween(
      @Param("userId") long userId,
      @Param("from") LocalDate from,
      @Param("to") LocalDate to,
      @Param("accountId") Long accountId);

  /** Transferências em que a conta é origem ou destino (impede a exclusão da conta). */
  @Query(
      "select count(t) from AccountTransfer t where t.userId = :userId"
          + " and (t.fromAccountId = :accountId or t.toAccountId = :accountId)")
  long countByAccount(@Param("userId") long userId, @Param("accountId") long accountId);

  /** Linhas {@code [contaDeDestino, soma]} das transferências com data até o limite (inclusive). */
  @Query(
      "select t.toAccountId, sum(t.amount) from AccountTransfer t where t.userId = :userId"
          + " and t.transferDate <= :until group by t.toAccountId")
  List<Object[]> receivedUntil(@Param("userId") long userId, @Param("until") LocalDate until);

  /** Linhas {@code [contaDeOrigem, soma]} das transferências com data até o limite (inclusive). */
  @Query(
      "select t.fromAccountId, sum(t.amount) from AccountTransfer t where t.userId = :userId"
          + " and t.transferDate <= :until group by t.fromAccountId")
  List<Object[]> sentUntil(@Param("userId") long userId, @Param("until") LocalDate until);

  /** Linhas {@code [contaDeOrigem, contaDeDestino, data, soma]} das transferências do período. */
  @Query(
      "select t.fromAccountId, t.toAccountId, t.transferDate, sum(t.amount) from AccountTransfer t"
          + " where t.userId = :userId and t.transferDate between :from and :to"
          + " group by t.fromAccountId, t.toAccountId, t.transferDate")
  List<Object[]> sumsBetween(
      @Param("userId") long userId, @Param("from") LocalDate from, @Param("to") LocalDate to);
}
