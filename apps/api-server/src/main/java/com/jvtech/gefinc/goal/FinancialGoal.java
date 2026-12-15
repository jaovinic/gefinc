package com.jvtech.gefinc.goal;

import com.jvtech.gefinc.account.AccountIcon;
import com.jvtech.gefinc.account.AccountIconConverter;
import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

@Entity
@Table(name = "financial_goals")
public class FinancialGoal {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "user_id", nullable = false, updatable = false)
  private long userId;

  @Column(nullable = false, length = 80)
  private String name;

  @Column(name = "target_amount", nullable = false, precision = 19, scale = 2)
  private BigDecimal targetAmount;

  @Column(name = "target_date")
  private LocalDate targetDate;

  @Column(name = "linked_account_id")
  private Long linkedAccountId;

  @Convert(converter = AccountIconConverter.class)
  @Column(nullable = false, length = 32)
  private AccountIcon icon = AccountIcon.PIGGY;

  @Column(name = "color_hex", length = 7)
  private String colorHex;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 16)
  private GoalStatus status = GoalStatus.ACTIVE;

  @Version private long version;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt;

  protected FinancialGoal() {}

  public FinancialGoal(
      long userId,
      String name,
      BigDecimal targetAmount,
      LocalDate targetDate,
      Long linkedAccountId,
      AccountIcon icon,
      String colorHex,
      Instant now) {
    this.userId = userId;
    this.name = name;
    this.targetAmount = targetAmount.setScale(2);
    this.targetDate = targetDate;
    this.linkedAccountId = linkedAccountId;
    this.icon = icon == null ? AccountIcon.PIGGY : icon;
    this.colorHex = colorHex;
    this.status = GoalStatus.ACTIVE;
    this.createdAt = now;
    this.updatedAt = now;
  }

  public Long getId() {
    return id;
  }

  public long getUserId() {
    return userId;
  }

  public String getName() {
    return name;
  }

  public BigDecimal getTargetAmount() {
    return targetAmount;
  }

  public LocalDate getTargetDate() {
    return targetDate;
  }

  public Long getLinkedAccountId() {
    return linkedAccountId;
  }

  public AccountIcon getIcon() {
    return icon;
  }

  public String getColorHex() {
    return colorHex;
  }

  public GoalStatus getStatus() {
    return status;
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

  public void rename(String name, Instant now) {
    this.name = name;
    this.updatedAt = now;
  }

  public void changeTargetAmount(BigDecimal targetAmount, Instant now) {
    this.targetAmount = targetAmount.setScale(2);
    this.updatedAt = now;
  }

  public void changeTargetDate(LocalDate targetDate, Instant now) {
    this.targetDate = targetDate;
    this.updatedAt = now;
  }

  public void changeLinkedAccount(Long linkedAccountId, Instant now) {
    this.linkedAccountId = linkedAccountId;
    this.updatedAt = now;
  }

  public void changeIcon(AccountIcon icon, Instant now) {
    this.icon = icon == null ? AccountIcon.PIGGY : icon;
    this.updatedAt = now;
  }

  public void changeColor(String colorHex, Instant now) {
    this.colorHex = colorHex;
    this.updatedAt = now;
  }

  public void changeStatus(GoalStatus status, Instant now) {
    this.status = status;
    this.updatedAt = now;
  }

  public void touch(Instant now) {
    this.updatedAt = now;
  }

  /** Sem dados do usuário em logs: nome e valor-alvo nunca são impressos (FR-003). */
  @Override
  public String toString() {
    return "FinancialGoal[id=" + id + ", status=" + status + "]";
  }
}
