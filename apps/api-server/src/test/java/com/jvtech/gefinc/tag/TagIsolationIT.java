package com.jvtech.gefinc.tag;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/** Garante isolamento estrito de tags entre usuários (Princípio III). */
class TagIsolationIT extends IntegrationTestBase {

  private TestUsers testUsers;
  private TestApi api;
  private TestUser alice;
  private TestUser bob;

  @BeforeEach
  void setUp() throws Exception {
    testUsers = new TestUsers(mockMvc, objectMapper);
    api = new TestApi(mockMvc, objectMapper);
    alice = testUsers.registerAndLogin("alice-tags@teste.com");
    bob = testUsers.registerAndLogin("bob-tags@teste.com");
  }

  @Test
  void usuarioNaoVeNemUsaNemAlteraTagDeOutroUsuario() throws Exception {
    long aliceTagId =
        api.json(
                api.call(
                        alice,
                        HttpMethod.POST,
                        "/tags",
                        Map.of("name", "Privada", "colorHex", "#EF4444"))
                    .andExpect(status().isCreated()))
            .get("id")
            .asLong();

    // Bob não vê a tag de Alice
    assertThat(api.get(bob, "/tags")).isEmpty();

    // Bob pode criar uma tag com o mesmo nome sem conflito
    api.call(bob, HttpMethod.POST, "/tags", Map.of("name", "Privada", "colorHex", "#3B82F6"))
        .andExpect(status().isCreated());

    // Bob não pode editar nem excluir a tag de Alice -> 404
    api.call(bob, HttpMethod.PATCH, "/tags/" + aliceTagId, Map.of("name", "Hack"))
        .andExpect(status().isNotFound());
    api.call(bob, HttpMethod.DELETE, "/tags/" + aliceTagId, null).andExpect(status().isNotFound());

    // Bob não pode associar a tag de Alice ao seu lançamento -> 404
    long bobAccount = api.checking(bob, "Conta Bob");
    long bobCat = api.category(bob, "Alimentação");
    Map<String, Object> body =
        api.variableBody("Almoço", "50.00", bobAccount, bobCat, "2026-11-10", "2026-11-10");
    body.put("tagIds", List.of(aliceTagId));
    api.call(bob, HttpMethod.POST, "/transaction-groups", body).andExpect(status().isNotFound());

    // Resumo de Bob filtrado pela tag de Alice retorna zerado
    JsonNode summary = api.get(bob, "/tags/summary?tagIds=" + aliceTagId);
    assertThat(summary.get("transactionCount").asLong()).isZero();
    assertThat(summary.get("items")).isEmpty();
  }
}
