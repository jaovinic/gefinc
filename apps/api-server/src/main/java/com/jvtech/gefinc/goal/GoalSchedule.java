package com.jvtech.gefinc.goal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import org.hibernate.annotations.DynamicUpdate;

/**
 * Agenda de aporte automático de uma meta. A chave é a própria meta (no máximo uma agenda por
 * meta).
 *
 * <p>{@code @DynamicUpdate}: o banco zera {@code account_id} quando a conta é excluída, sem mudar a
 * versão. Gravar só as colunas alteradas impede que uma escrita concorrente devolva a conta
 * apagada.
 */
@Entity
@Table(name = "goal_schedules")
@DynamicUpdate
public class GoalSchedule {

  @Id
  @Column(name = "goal_id", nullable = false, updatable = false)
  private Long goalId;

  @Column(name = "user_id", nullable = false, updatable = false)
  private long userId;

  @Column(name = "account_id")
  private Long accountId;

  @Column(nullable = false, precision = 19, scale = 2)
  private BigDecimal amount;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 10)
  private GoalFrequency frequency;

  @Column(name = "start_date", nullable = false)
  private LocalDate startDate;

  @Column(nullable = false)
  private boolean active;

  // Objeto, e não primitivo: com a chave atribuída, é a versão nula que indica agenda nova.
  @Version private Long version;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt;

  protected GoalSchedule() {}

  public GoalSchedule(long goalId, long userId, Instant now) {
    this.goalId = goalId;
    this.userId = userId;
    this.createdAt = now;
  }

  public void define(
      long accountId,
      BigDecimal amount,
      GoalFrequency frequency,
      LocalDate startDate,
      boolean active,
      Instant now) {
    this.accountId = accountId;
    this.amount = amount.setScale(2);
    this.frequency = frequency;
    this.startDate = startDate;
    this.active = active;
    this.updatedAt = now;
  }

  public void turnOff(Instant now) {
    if (active) {
      this.active = false;
      this.updatedAt = now;
    }
  }

  public long getGoalId() {
    return goalId;
  }

  public long getUserId() {
    return userId;
  }

  public Long getAccountId() {
    return accountId;
  }

  public BigDecimal getAmount() {
    return amount;
  }

  public GoalFrequency getFrequency() {
    return frequency;
  }

  public LocalDate getStartDate() {
    return startDate;
  }

  public boolean isActive() {
    return active;
  }

  public Long getVersion() {
    return version;
  }

  /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
  @Override
  public String toString() {
    return "GoalSchedule[goalId=" + goalId + "]";
  }
}
