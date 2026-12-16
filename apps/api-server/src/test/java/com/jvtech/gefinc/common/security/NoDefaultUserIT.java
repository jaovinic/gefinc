package com.jvtech.gefinc.common.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.httpBasic;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.support.IntegrationTestBase;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.security.core.userdetails.UserDetailsService;

/** A autenticação é só por JWT: não existe usuário padrão do Spring nem HTTP Basic. */
class NoDefaultUserIT extends IntegrationTestBase {

  @Autowired private ApplicationContext context;

  @Test
  void naoRegistraUsuarioPadraoDoSpring() {
    assertThat(context.getBeansOfType(UserDetailsService.class)).isEmpty();
  }

  @Test
  void httpBasicNaoAutenticaNemEDesafiado() throws Exception {
    for (String rota : new String[] {"/accounts", "/actuator/info", "/admin/parameters"}) {
      mockMvc
          .perform(get(rota).with(httpBasic("user", "qualquer-senha")))
          .andExpect(status().isUnauthorized())
          .andExpect(header().doesNotExist("WWW-Authenticate"));
    }
  }
}
