package com.jvtech.gefinc.report;

import com.jvtech.gefinc.common.ratelimit.PerKeyRateLimiter;
import java.time.Clock;
import java.time.Duration;
import java.util.concurrent.Semaphore;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Freios contra o uso de CPU e memória pelas exportações (instância única da API). */
@Configuration
class ReportRateLimitConfig {

  /** Arquivos CSV por usuário em um minuto. */
  @Bean
  PerKeyRateLimiter reportCsvLimiter(Clock clock) {
    return new PerKeyRateLimiter(clock, 20, Duration.ofMinutes(1));
  }

  /** Relatórios em PDF por usuário em um minuto. */
  @Bean
  PerKeyRateLimiter reportPdfLimiter(Clock clock) {
    return new PerKeyRateLimiter(clock, 5, Duration.ofMinutes(1));
  }

  /**
   * CSVs sendo gerados ao mesmo tempo em todo o servidor: cada um monta até 20.000 linhas em
   * memória.
   */
  @Bean
  Semaphore reportCsvSlots() {
    return new Semaphore(3);
  }

  /** PDFs sendo gerados ao mesmo tempo em todo o servidor. */
  @Bean
  Semaphore reportPdfSlots() {
    return new Semaphore(2);
  }
}
