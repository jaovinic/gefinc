package com.jvtech.gefinc.goal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

@Entity
@Table(name = "goal_contributions")
public class GoalContribution {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "goal_id", nullable = false, updatable = false)
  private long goalId;

  @Column(name = "user_id", nullable = false, updatable = false)
  private long userId;

  @Column(nullable = false, precision = 19, scale = 2, updatable = false)
  private BigDecimal amount;

  @Column(name = "contribution_date", nullable = false, updatable = false)
  private LocalDate contributionDate;

  @Column(length = 120, updatable = false)
  private String note;

  @Column(name = "transfer_id")
  private Long transferId;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt;

  protected GoalContribution() {}

  public GoalContribution(
      long goalId,
      long userId,
      BigDecimal amount,
      LocalDate contributionDate,
      String note,
      Long transferId,
      Instant createdAt) {
    this.goalId = goalId;
    this.userId = userId;
    this.amount = amount.setScale(2);
    this.contributionDate = contributionDate;
    this.note = note;
    this.transferId = transferId;
    this.createdAt = createdAt;
  }

  public Long getId() {
    return id;
  }

  public long getGoalId() {
    return goalId;
  }

  public long getUserId() {
    return userId;
  }

  public BigDecimal getAmount() {
    return amount;
  }

  public LocalDate getContributionDate() {
    return contributionDate;
  }

  public String getNote() {
    return note;
  }

  public Long getTransferId() {
    return transferId;
  }

  public Instant getCreatedAt() {
    return createdAt;
  }

  /** Sem dados do usuário em logs: valor e observação nunca são impressos (FR-003). */
  @Override
  public String toString() {
    return "GoalContribution[id=" + id + ", goalId=" + goalId + "]";
  }
}
