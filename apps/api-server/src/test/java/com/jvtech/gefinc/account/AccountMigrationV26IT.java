package com.jvtech.gefinc.account;

import static org.assertj.core.api.Assertions.assertThat;

import com.jvtech.gefinc.support.MigrationTestBase;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.Test;

/** V26: limite de crédito opcional para cartões de crédito, positivo quando informado. */
class AccountMigrationV26IT extends MigrationTestBase {

  private static final String CHECK_VIOLATION = "23514";

  @Test
  void adicionaLimiteNuloAceitaEmCartaoERecusaNosDemaisTiposOuNaoPositivo() throws Exception {
    flyway("25").migrate();
    long userId;
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      s.executeUpdate("insert into users (email, password_hash) values ('ana@example.com', 'x')");
      userId = scalar(s, "select id from users");
      s.executeUpdate(
          "insert into accounts (user_id, name, type, holder_type) values ("
              + userId
              + ", 'Itaú', 'CHECKING', 'PF'), ("
              + userId
              + ", 'Carteira', 'CASH', 'PF'), ("
              + userId
              + ", 'Loja X', 'STORE_CREDIT', 'PF')");
      s.executeUpdate(
          "insert into accounts (user_id, name, type, closing_day, due_day) values ("
              + userId
              + ", 'Nubank', 'CREDIT_CARD', 10, 17)");
    }

    flyway("latest").migrate();

    try (Connection c = connection();
        Statement s = c.createStatement()) {
      assertThat(creditLimit(s, "Itaú")).isNull();
      assertThat(creditLimit(s, "Carteira")).isNull();
      assertThat(creditLimit(s, "Loja X")).isNull();
      assertThat(creditLimit(s, "Nubank")).isNull();

      // Cartão aceita valor positivo e volta para nulo.
      s.executeUpdate("update accounts set credit_limit = 5000.00 where name = 'Nubank'");
      assertThat(creditLimit(s, "Nubank")).isEqualTo("5000.00");
      s.executeUpdate("update accounts set credit_limit = null where name = 'Nubank'");
      assertThat(creditLimit(s, "Nubank")).isNull();

      // Cartão recusa zero e negativo.
      assertRejected(
          c, "update accounts set credit_limit = 0.00 where name = 'Nubank'", CHECK_VIOLATION);
      assertRejected(
          c, "update accounts set credit_limit = -100.00 where name = 'Nubank'", CHECK_VIOLATION);

      // Outros tipos recusam qualquer valor não nulo.
      for (String name : new String[] {"Itaú", "Carteira", "Loja X"}) {
        assertRejected(
            c,
            "update accounts set credit_limit = 1000.00 where name = '" + name + "'",
            CHECK_VIOLATION);
      }
    }
  }

  private static String creditLimit(Statement s, String name) throws SQLException {
    return text(s, "select credit_limit::text from accounts where name = '" + name + "'");
  }
}
