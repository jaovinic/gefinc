package com.jvtech.gefinc.common.mail;

import java.time.Instant;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * Acesso à fila persistente {@code email_outbox}. O claim usa {@code FOR UPDATE SKIP LOCKED} com
 * arrendamento ({@code locked_until}) em transação curta, evitando segurar conexões durante o SMTP
 * e prevenindo envios duplicados entre instâncias ou threads concorrentes.
 */
public interface EmailOutboxRepository extends JpaRepository<EmailOutbox, Long> {

  /**
   * Enfileira um pedido ou, se já houver pedido pendente do mesmo tipo para o usuário, funde o
   * prazo e agenda para envio imediato caso não esteja em processamento.
   */
  @Modifying
  @Query(
      value =
          """
          INSERT INTO email_outbox (kind, user_id, created_at, expires_at, attempts, next_attempt_at)
          VALUES (:kind, :userId, :now, :expiresAt, 0, :now)
          ON CONFLICT (user_id, kind) DO UPDATE
          SET expires_at = EXCLUDED.expires_at,
              next_attempt_at = EXCLUDED.next_attempt_at
          WHERE email_outbox.locked_until IS NULL OR email_outbox.locked_until < :now
          """,
      nativeQuery = true)
  void enqueue(
      @Param("kind") String kind,
      @Param("userId") long userId,
      @Param("now") Instant now,
      @Param("expiresAt") Instant expiresAt);

  /**
   * Reivindica um lote de linhas elegíveis, incrementando {@code attempts} e gravando {@code
   * locked_until}. Deve rodar dentro de transação curta e finalizar antes de qualquer I/O SMTP.
   */
  @Query(
      value =
          """
          UPDATE email_outbox
          SET locked_until = :lease,
              attempts = attempts + 1
          WHERE id IN (
              SELECT id FROM email_outbox
              WHERE next_attempt_at <= :now
                AND (locked_until IS NULL OR locked_until < :now)
              ORDER BY next_attempt_at, id
              LIMIT :batchSize
              FOR UPDATE SKIP LOCKED
          )
          RETURNING *
          """,
      nativeQuery = true)
  List<EmailOutbox> claimBatch(
      @Param("now") Instant now, @Param("lease") Instant lease, @Param("batchSize") int batchSize);

  /**
   * Reagenda uma linha após falha transitória, liberando o arrendamento somente se ainda pertencer
   * ao worker atual ({@code locked_until = :expectedLease}).
   */
  @Modifying
  @Query(
      value =
          """
          UPDATE email_outbox
          SET next_attempt_at = :nextAttemptAt,
              locked_until = NULL,
              last_failure = :lastFailure
          WHERE id = :id
            AND locked_until = :expectedLease
          """,
      nativeQuery = true)
  int reschedule(
      @Param("id") long id,
      @Param("expectedLease") Instant expectedLease,
      @Param("nextAttemptAt") Instant nextAttemptAt,
      @Param("lastFailure") String lastFailure);

  /** Remove linhas vencidas que não estão em processamento ativo. */
  @Modifying
  @Query(
      value =
          """
          DELETE FROM email_outbox
          WHERE expires_at <= :now
            AND (locked_until IS NULL OR locked_until < :now)
          """,
      nativeQuery = true)
  int deleteExpired(@Param("now") Instant now);
}
