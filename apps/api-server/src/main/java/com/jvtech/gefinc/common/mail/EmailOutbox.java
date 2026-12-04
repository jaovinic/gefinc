package com.jvtech.gefinc.common.mail;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

/**
 * Item pendente na fila persistente de envio de e-mail ({@code email_outbox}). Guarda apenas o
 * mínimo para reconstruir a mensagem no momento do envio: nunca endereço, link, token ou corpo.
 */
@Entity
@Table(name = "email_outbox")
public class EmailOutbox {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 24)
  private MailKind kind;

  @Column(name = "user_id", nullable = false)
  private Long userId;

  @Column(name = "created_at", nullable = false)
  private Instant createdAt;

  @Column(name = "expires_at", nullable = false)
  private Instant expiresAt;

  @Column(nullable = false)
  private short attempts;

  @Column(name = "next_attempt_at", nullable = false)
  private Instant nextAttemptAt;

  @Column(name = "locked_until")
  private Instant lockedUntil;

  @Enumerated(EnumType.STRING)
  @Column(name = "last_failure", length = 20)
  private MailFailureReason lastFailure;

  protected EmailOutbox() {}

  public EmailOutbox(
      MailKind kind,
      Long userId,
      Instant createdAt,
      Instant expiresAt,
      short attempts,
      Instant nextAttemptAt) {
    this.kind = kind;
    this.userId = userId;
    this.createdAt = createdAt;
    this.expiresAt = expiresAt;
    this.attempts = attempts;
    this.nextAttemptAt = nextAttemptAt;
  }

  public Long getId() {
    return id;
  }

  public MailKind getKind() {
    return kind;
  }

  public Long getUserId() {
    return userId;
  }

  public Instant getCreatedAt() {
    return createdAt;
  }

  public Instant getExpiresAt() {
    return expiresAt;
  }

  public short getAttempts() {
    return attempts;
  }

  public Instant getNextAttemptAt() {
    return nextAttemptAt;
  }

  public Instant getLockedUntil() {
    return lockedUntil;
  }

  public MailFailureReason getLastFailure() {
    return lastFailure;
  }

  @Override
  public String toString() {
    return "EmailOutbox[id=" + id + ", kind=" + kind + ", attempts=" + attempts + "]";
  }
}
