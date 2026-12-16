package com.jvtech.gefinc.goal;

import java.time.Clock;
import java.time.LocalDate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Executa os aportes automáticos do dia, de hora em hora (às :05, a última às 23:05). Cada meta
 * roda numa transação própria, e a falha de uma não interrompe as outras. Os logs levam só
 * identificadores e o tipo do erro.
 */
@Component
public class GoalAutoContributionJob {

  private static final Logger log = LoggerFactory.getLogger(GoalAutoContributionJob.class);

  private final GoalScheduleRepository schedules;
  private final GoalAutoContributionService service;
  private final Clock clock;

  GoalAutoContributionJob(
      GoalScheduleRepository schedules, GoalAutoContributionService service, Clock clock) {
    this.schedules = schedules;
    this.service = service;
    this.clock = clock;
  }

  @Scheduled(cron = "${app.goals.auto-contribution-cron:0 5 * * * *}", zone = "America/Sao_Paulo")
  public void run() {
    int executed = runDue();
    if (executed > 0) {
      log.info("Aportes automáticos executados: {}", executed);
    }
  }

  /** Tenta as ocorrências de hoje e devolve quantas viraram aporte. */
  public int runDue() {
    int executed = 0;
    for (GoalScheduleCandidate candidate : schedules.findCandidates(LocalDate.now(clock))) {
      try {
        if (service.executeDue(candidate.userId(), candidate.goalId())) {
          executed++;
        }
      } catch (RuntimeException e) {
        log.warn(
            "Falha no aporte automático: userId={} goalId={} erro={}",
            candidate.userId(),
            candidate.goalId(),
            e.getClass().getName());
      }
    }
    return executed;
  }
}
