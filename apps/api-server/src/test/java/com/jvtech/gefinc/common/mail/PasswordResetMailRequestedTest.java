package com.jvtech.gefinc.common.mail;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class PasswordResetMailRequestedTest {

  @Test
  void eventoLeveNaoCarregaDadosPessoaisNemSegredos() {
    PasswordResetMailRequested event = new PasswordResetMailRequested();

    assertThat(event.toString()).isEqualTo("PasswordResetMailRequested[]");
    assertThat(PasswordResetMailRequested.class.getRecordComponents()).isEmpty();
  }
}
