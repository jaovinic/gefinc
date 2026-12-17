package com.jvtech.gefinc.alert;

import static org.assertj.core.api.Assertions.assertThat;

import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

class AlertEvaluationJobIT extends IntegrationTestBase {

  @Autowired private AlertEvaluationJob job;
  @Autowired private FinancialAlertRepository alertRepository;

  @Test
  void rotinaAvaliaUsuariosAtivosEIgnoraSuspensosOuEmExclusao() throws Exception {
    clock.set(Instant.parse("2026-11-10T09:00:00Z"));
    TestApi api = new TestApi(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);

    TestUser ativo = users.registerAndLogin("ativo-job@example.com");
    TestUser suspenso = users.registerAndLogin("suspenso-job@example.com");

    // Ambos têm cartão fechando em 12/11 (2 dias <= 3)
    long bankAtivo = api.checking(ativo, "Banco Ativo");
    long bankSuspenso = api.checking(suspenso, "Banco Suspenso");

    Map<String, Object> cardAtivo = new HashMap<>();
    cardAtivo.put("name", "Cartão Job");
    cardAtivo.put("type", "CREDIT_CARD");
    cardAtivo.put("closingDay", 12);
    cardAtivo.put("dueDay", 20);
    cardAtivo.put("bankAccountId", bankAtivo);
    cardAtivo.put("creditLimit", "1000.00");
    api.postAccount(ativo, cardAtivo);

    Map<String, Object> cardSuspenso = new HashMap<>(cardAtivo);
    cardSuspenso.put("bankAccountId", bankSuspenso);
    api.postAccount(suspenso, cardSuspenso);

    // Suspende o segundo usuário diretamente no banco
    jdbc.update("UPDATE users SET suspended_at = NOW() WHERE id = ?", suspenso.id());

    // Limpa alertas prévios gerados durante o setup
    alertRepository.deleteAll();

    int inserted = job.run();

    assertThat(inserted).isGreaterThanOrEqualTo(1);
    assertThat(alertRepository.findForUser(ativo.id(), true, true))
        .anyMatch(a -> a.getType() == AlertType.CARD_CLOSING_SOON);
    assertThat(alertRepository.findForUser(suspenso.id(), true, true)).isEmpty();
  }
}
