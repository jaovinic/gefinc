package com.jvtech.gefinc.transaction;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** Fatia de categoria de um lançamento dividido (Issue #45). */
@Entity
@Table(name = "transaction_splits")
public class TransactionSplit {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "transaction_id", nullable = false, updatable = false)
  private long transactionId;

  @Column(name = "user_id", nullable = false, updatable = false)
  private long userId;

  @Column(name = "category_id", nullable = false)
  private long categoryId;

  @Column(nullable = false, precision = 19, scale = 2)
  private BigDecimal amount;

  @Column(length = 120)
  private String note;

  @JdbcTypeCode(SqlTypes.SMALLINT)
  @Column(nullable = false)
  private int position;

  protected TransactionSplit() {}

  public TransactionSplit(
      long transactionId,
      long userId,
      long categoryId,
      BigDecimal amount,
      String note,
      int position) {
    this.transactionId = transactionId;
    this.userId = userId;
    this.categoryId = categoryId;
    this.amount = amount;
    this.note = note;
    this.position = position;
  }

  public Long getId() {
    return id;
  }

  public long getTransactionId() {
    return transactionId;
  }

  public long getUserId() {
    return userId;
  }

  public long getCategoryId() {
    return categoryId;
  }

  public BigDecimal getAmount() {
    return amount;
  }

  public String getNote() {
    return note;
  }

  public int getPosition() {
    return position;
  }

  public void setAmount(BigDecimal amount) {
    this.amount = amount;
  }
}
