package com.jvtech.gefinc.goal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/** Meta, conta e movimentação de outro usuário respondem como inexistentes (Princípio III). */
class GoalIsolationIT extends IntegrationTestBase {

  private GoalSupport goals;
  private TestUser ana;
  private TestUser bruno;
  private long anaAccount;
  private long brunoAccount;
  private long anaGoal;
  private long brunoGoal;
  private long anaContribution;

  @BeforeEach
  void init() throws Exception {
    goals = new GoalSupport(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana@example.com");
    bruno = users.registerAndLogin("bruno@example.com");
    anaAccount = goals.checking(ana, "Itaú", "1000.00");
    brunoAccount = goals.checking(bruno, "Bradesco", "1000.00");
    anaGoal = goals.goalId(ana, "Meta da Ana", "5000.00", null);
    brunoGoal = goals.goalId(bruno, "Meta do Bruno", "5000.00", null);
    anaContribution = goals.contributeOk(ana, anaGoal, anaAccount, "100.00").get("id").asLong();
  }

  @Test
  void brunoNaoMexeNaMetaDaAna() throws Exception {
    goals.contribute(bruno, anaGoal, brunoAccount, "10.00").andExpect(status().isNotFound());
    goals.contribute(bruno, anaGoal, brunoAccount, "-10.00").andExpect(status().isNotFound());
    goals.removeContribution(bruno, anaGoal, anaContribution).andExpect(status().isNotFound());
    goals
        .api
        .call(bruno, HttpMethod.GET, "/goals/" + anaGoal + "/contributions", null)
        .andExpect(status().isNotFound());
    goals
        .api
        .call(bruno, HttpMethod.DELETE, "/goals/" + anaGoal, null)
        .andExpect(status().isNotFound());
  }

  @Test
  void brunoNaoUsaAContaDaAnaEMovimentacaoDeOutraMetaNaoEAcessivel() throws Exception {
    goals.contribute(bruno, brunoGoal, anaAccount, "10.00").andExpect(status().isNotFound());
    goals.contribute(bruno, brunoGoal, anaAccount, "-10.00").andExpect(status().isNotFound());
    // A movimentação da Ana não é alcançável nem pela meta do Bruno.
    goals.removeContribution(bruno, brunoGoal, anaContribution).andExpect(status().isNotFound());
    goals.removeContribution(ana, brunoGoal, anaContribution).andExpect(status().isNotFound());
    goals.removeContribution(ana, anaGoal, anaContribution + 1000).andExpect(status().isNotFound());

    assertThat(goals.balance(ana, anaAccount)).isEqualTo("900.00");
    assertThat(goals.balance(bruno, brunoAccount)).isEqualTo("1000.00");
    assertThat(goals.current(ana, anaGoal)).isEqualTo("100.00");
    assertThat(goals.contributions(ana, anaGoal)).hasSize(1);
  }

  @Test
  void contaEUsoDeContaDeOutroUsuarioNaoAparecemNoUsage() throws Exception {
    goals
        .api
        .call(bruno, HttpMethod.GET, "/accounts/" + anaAccount + "/usage", null)
        .andExpect(status().isNotFound());
    goals
        .api
        .call(bruno, HttpMethod.DELETE, "/accounts/" + anaAccount, null)
        .andExpect(status().isNotFound());
    assertThat(goals.api.get(bruno, "/goals").get("items")).hasSize(1);
    goals
        .api
        .call(bruno, HttpMethod.PATCH, "/goals/" + anaGoal, Map.of("version", 0, "name", "Hack"))
        .andExpect(status().isNotFound());
  }
}
