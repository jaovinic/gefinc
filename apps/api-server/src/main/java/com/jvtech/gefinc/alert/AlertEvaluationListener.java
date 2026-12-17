package com.jvtech.gefinc.alert;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * Reavalia alertas após o commit de mutações financeiras relevantes em uma nova transação isolada.
 * Qualquer falha é registrada sem dados sensíveis e nunca reverte a mutação principal.
 */
@Component
public class AlertEvaluationListener {

  private static final Logger log = LoggerFactory.getLogger(AlertEvaluationListener.class);

  private final AlertEvaluationService evaluationService;

  public AlertEvaluationListener(AlertEvaluationService evaluationService) {
    this.evaluationService = evaluationService;
  }

  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  @Transactional(propagation = Propagation.REQUIRES_NEW)
  public void onFinancialDataChanged(FinancialDataChangedEvent event) {
    try {
      evaluationService.evaluateForUser(event.userId());
    } catch (Exception e) {
      log.warn(
          "Falha ao avaliar alertas após mutação financeira (userId={}, erro={})",
          event.userId(),
          e.getClass().getSimpleName());
    }
  }
}
