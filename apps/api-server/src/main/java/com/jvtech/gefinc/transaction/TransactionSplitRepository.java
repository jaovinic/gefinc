package com.jvtech.gefinc.transaction;

import java.util.Collection;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface TransactionSplitRepository extends JpaRepository<TransactionSplit, Long> {

  @Query(
      "select s from TransactionSplit s"
          + " where s.userId = :userId and s.transactionId = :transactionId"
          + " order by s.position asc, s.id asc")
  List<TransactionSplit> findByTransaction(
      @Param("userId") long userId, @Param("transactionId") long transactionId);

  @Query(
      "select s from TransactionSplit s"
          + " where s.userId = :userId and s.transactionId in :transactionIds"
          + " order by s.transactionId asc, s.position asc, s.id asc")
  List<TransactionSplit> findByTransactions(
      @Param("userId") long userId, @Param("transactionIds") Collection<Long> transactionIds);

  @Query(
      "select count(s) from TransactionSplit s"
          + " where s.userId = :userId and s.transactionId = :transactionId")
  long countByTransaction(@Param("userId") long userId, @Param("transactionId") long transactionId);

  @Query(
      "select count(distinct s.transactionId) from TransactionSplit s, Transaction t"
          + " where s.transactionId = t.id and s.userId = t.userId"
          + " and s.userId = :userId and s.categoryId = :categoryId"
          + " and t.categoryId <> :categoryId")
  long countAdditionalTransactionsByCategory(
      @Param("userId") long userId, @Param("categoryId") long categoryId);

  @Modifying
  @Query(
      "delete from TransactionSplit s"
          + " where s.userId = :userId and s.transactionId = :transactionId")
  void deleteByTransaction(
      @Param("userId") long userId, @Param("transactionId") long transactionId);
}
