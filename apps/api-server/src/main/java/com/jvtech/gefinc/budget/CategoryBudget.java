package com.jvtech.gefinc.budget;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

@Entity
@Table(name = "category_budgets")
public class CategoryBudget {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "user_id", nullable = false, updatable = false)
  private long userId;

  @Column(name = "category_id", nullable = false, updatable = false)
  private long categoryId;

  /** Primeiro dia do mês para override pontual, ou {@code null} para regra recorrente padrão. */
  @Column(name = "reference_month", updatable = false)
  private LocalDate referenceMonth;

  @Column(name = "limit_amount", nullable = false, precision = 19, scale = 2)
  private BigDecimal limitAmount;

  @Version
  @Column(nullable = false)
  private long version;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt;

  protected CategoryBudget() {}

  public CategoryBudget(
      long userId, long categoryId, LocalDate referenceMonth, BigDecimal limitAmount, Instant now) {
    this.userId = userId;
    this.categoryId = categoryId;
    this.referenceMonth = referenceMonth;
    this.limitAmount = limitAmount;
    this.createdAt = now;
    this.updatedAt = now;
  }

  public Long getId() {
    return id;
  }

  public long getUserId() {
    return userId;
  }

  public long getCategoryId() {
    return categoryId;
  }

  public LocalDate getReferenceMonth() {
    return referenceMonth;
  }

  public BigDecimal getLimitAmount() {
    return limitAmount;
  }

  public long getVersion() {
    return version;
  }

  public Instant getCreatedAt() {
    return createdAt;
  }

  public Instant getUpdatedAt() {
    return updatedAt;
  }

  public void updateLimit(BigDecimal limitAmount, Instant now) {
    this.limitAmount = limitAmount;
    this.updatedAt = now;
  }

  /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
  @Override
  public String toString() {
    return "CategoryBudget[REDACTED]";
  }
}
