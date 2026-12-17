package com.jvtech.gefinc.alert;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.time.LocalDate;

@Entity
@Table(name = "financial_alerts")
public class FinancialAlert {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "user_id", nullable = false, updatable = false)
  private long userId;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, updatable = false, length = 40)
  private AlertType type;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, updatable = false, length = 16)
  private AlertSeverity severity;

  @Column(nullable = false, length = 160)
  private String title;

  @Column(nullable = false, columnDefinition = "TEXT")
  private String message;

  @Column(name = "reference_key", nullable = false, updatable = false, length = 120)
  private String referenceKey;

  @Enumerated(EnumType.STRING)
  @Column(name = "resource_type", updatable = false, length = 32)
  private AlertResourceType resourceType;

  @Column(name = "resource_id", updatable = false)
  private Long resourceId;

  @Column(name = "reference_month", updatable = false)
  private LocalDate referenceMonth;

  @Column(name = "read_at")
  private Instant readAt;

  @Column(name = "dismissed_at")
  private Instant dismissedAt;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt;

  protected FinancialAlert() {}

  public FinancialAlert(
      long userId,
      AlertType type,
      AlertSeverity severity,
      String title,
      String message,
      String referenceKey,
      AlertResourceType resourceType,
      Long resourceId,
      LocalDate referenceMonth,
      Instant createdAt) {
    this.userId = userId;
    this.type = type;
    this.severity = severity;
    this.title = title;
    this.message = message;
    this.referenceKey = referenceKey;
    this.resourceType = resourceType;
    this.resourceId = resourceId;
    this.referenceMonth = referenceMonth;
    this.createdAt = createdAt;
  }

  public Long getId() {
    return id;
  }

  public long getUserId() {
    return userId;
  }

  public AlertType getType() {
    return type;
  }

  public AlertSeverity getSeverity() {
    return severity;
  }

  public String getTitle() {
    return title;
  }

  public String getMessage() {
    return message;
  }

  public String getReferenceKey() {
    return referenceKey;
  }

  public AlertResourceType getResourceType() {
    return resourceType;
  }

  public Long getResourceId() {
    return resourceId;
  }

  public LocalDate getReferenceMonth() {
    return referenceMonth;
  }

  public Instant getReadAt() {
    return readAt;
  }

  public Instant getDismissedAt() {
    return dismissedAt;
  }

  public Instant getCreatedAt() {
    return createdAt;
  }

  public void markRead(Instant now) {
    if (this.readAt == null) {
      this.readAt = now;
    }
  }

  public void dismiss(Instant now) {
    if (this.dismissedAt == null) {
      this.dismissedAt = now;
    }
    if (this.readAt == null) {
      this.readAt = now;
    }
  }

  /** Sem dados do usuário em logs (FR-003). */
  @Override
  public String toString() {
    return "FinancialAlert[REDACTED]";
  }
}
