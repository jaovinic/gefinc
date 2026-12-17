package com.jvtech.gefinc.alert;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Toda consulta é filtrada pelo usuário dono (Princípio III). */
public interface FinancialAlertRepository extends JpaRepository<FinancialAlert, Long> {

  Optional<FinancialAlert> findByIdAndUserId(long id, long userId);

  long countByUserIdAndReadAtIsNullAndDismissedAtIsNull(long userId);

  @Query(
      "select a from FinancialAlert a where a.userId = :userId"
          + " and (:includeRead = true or a.readAt is null)"
          + " and (:includeDismissed = true or a.dismissedAt is null)"
          + " order by a.createdAt desc, a.id desc")
  List<FinancialAlert> findForUser(
      @Param("userId") long userId,
      @Param("includeRead") boolean includeRead,
      @Param("includeDismissed") boolean includeDismissed);

  /**
   * Insere o alerta apenas se a chave de referência ainda não existir para o usuário. Idempotente
   * sob concorrência e preserva leitura/dispensa anteriores.
   */
  @Modifying
  @Query(
      value =
          """
          INSERT INTO financial_alerts (
            user_id, type, severity, title, message, reference_key,
            resource_type, resource_id, reference_month, created_at
          ) VALUES (
            :userId, :type, :severity, :title, :message, :referenceKey,
            :resourceType, :resourceId, :referenceMonth, :createdAt
          )
          ON CONFLICT (user_id, reference_key) DO NOTHING
          """,
      nativeQuery = true)
  int insertIfAbsent(
      @Param("userId") long userId,
      @Param("type") String type,
      @Param("severity") String severity,
      @Param("title") String title,
      @Param("message") String message,
      @Param("referenceKey") String referenceKey,
      @Param("resourceType") String resourceType,
      @Param("resourceId") Long resourceId,
      @Param("referenceMonth") LocalDate referenceMonth,
      @Param("createdAt") Instant createdAt);
}
