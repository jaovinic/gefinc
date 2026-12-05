package com.jvtech.gefinc.auth;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static com.jvtech.gefinc.support.ContractAssertions.responseMatchesContract;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;

class RegistrationIT extends IntegrationTestBase {

  private String json(Map<String, ?> body) throws Exception {
    return objectMapper.writeValueAsString(body);
  }

  @Test
  void cadastraUsuarioComNomeAparandoEspacosEExibeNoPerfil() throws Exception {
    mockMvc
        .perform(
            post("/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json(
                        Map.of(
                            "email", "ana@example.com",
                            "password", TestUsers.PASSWORD,
                            "name", "  Ana Souza  "))))
        .andExpect(status().isCreated())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.email").value("ana@example.com"))
        .andExpect(jsonPath("$.name").value("Ana Souza"));

    String token =
        new TestUsers(mockMvc, objectMapper)
            .login("ana@example.com", TestUsers.PASSWORD)
            .get("accessToken")
            .asText();

    mockMvc
        .perform(get("/auth/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.name").value("Ana Souza"));
  }

  @Test
  void aceitaCadastroSemNomeOuComNomeNuloOuEmBranco() throws Exception {
    mockMvc
        .perform(
            post("/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json(Map.of("email", "sem-nome@example.com", "password", TestUsers.PASSWORD))))
        .andExpect(status().isCreated())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.name").doesNotExist());

    Map<String, Object> withNull = new HashMap<>();
    withNull.put("email", "nulo@example.com");
    withNull.put("password", TestUsers.PASSWORD);
    withNull.put("name", null);
    mockMvc
        .perform(
            post("/auth/register").contentType(MediaType.APPLICATION_JSON).content(json(withNull)))
        .andExpect(status().isCreated())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.name").doesNotExist());

    mockMvc
        .perform(
            post("/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json(
                        Map.of(
                            "email", "espacos@example.com",
                            "password", TestUsers.PASSWORD,
                            "name", "   "))))
        .andExpect(status().isCreated())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.name").doesNotExist());
  }

  @Test
  void recusaNomeComMaisDe80Caracteres() throws Exception {
    mockMvc
        .perform(
            post("/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json(
                        Map.of(
                            "email",
                            "longo@example.com",
                            "password",
                            TestUsers.PASSWORD,
                            "name",
                            "a".repeat(81)))))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(responseMatchesContract())
        .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
        .andExpect(jsonPath("$.errors[?(@.field=='name')]").exists());
  }

  @Test
  void recusaNomeComCaractereNul() throws Exception {
    mockMvc
        .perform(
            post("/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json(
                        Map.of(
                            "email", "nul@example.com",
                            "password", TestUsers.PASSWORD,
                            "name", "Ana\u0000Souza"))))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
        .andExpect(jsonPath("$.errors[?(@.field=='name')]").exists());
  }
}
