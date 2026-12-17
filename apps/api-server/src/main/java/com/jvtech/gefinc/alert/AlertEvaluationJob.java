package com.jvtech.gefinc.alert;

import com.jvtech.gefinc.user.UserRepository;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Rotina diária de avaliação de alertas para todos os usuários ativos (06:00 São Paulo). */
@Component
public class AlertEvaluationJob {

  private static final Logger log = LoggerFactory.getLogger(AlertEvaluationJob.class);

  private final UserRepository users;
  private final AlertEvaluationService evaluationService;

  public AlertEvaluationJob(UserRepository users, AlertEvaluationService evaluationService) {
    this.users = users;
    this.evaluationService = evaluationService;
  }

  @Scheduled(cron = "${app.alerts.evaluation-cron:0 0 6 * * *}", zone = "America/Sao_Paulo")
  public int run() {
    List<Long> userIds = users.findActiveUserIds();
    int totalInserted = 0;
    for (Long userId : userIds) {
      try {
        totalInserted += evaluationService.evaluateForUser(userId);
      } catch (Exception e) {
        log.warn(
            "Falha ao avaliar alertas na rotina agendada (userId={}, erro={})",
            userId,
            e.getClass().getSimpleName());
      }
    }
    return totalInserted;
  }
}
