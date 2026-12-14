package com.jvtech.gefinc.account;

import static org.assertj.core.api.Assertions.assertThat;

import com.jvtech.gefinc.support.MigrationTestBase;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.Test;

/** V25: dinheiro e crediário existentes viram pessoa física e só o cartão fica sem titular. */
class AccountMigrationV25IT extends MigrationTestBase {

  private static final String CHECK_VIOLATION = "23514";

  @Test
  void atribuiPessoaFisicaPreservaOsTitularesEAplicaANovaRestricao() throws Exception {
    flyway("24").migrate();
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
              + ", 'Cora', 'CHECKING', 'PJ')");
      s.executeUpdate(
          "insert into accounts (user_id, name, type) values ("
              + userId
              + ", 'Carteira', 'CASH'), ("
              + userId
              + ", 'Loja X', 'STORE_CREDIT')");
      s.executeUpdate(
          "insert into accounts (user_id, name, type, closing_day, due_day) values ("
              + userId
              + ", 'Nubank', 'CREDIT_CARD', 10, 17)");
    }

    flyway("25").migrate();

    try (Connection c = connection();
        Statement s = c.createStatement()) {
      assertThat(holder(s, "Itaú")).isEqualTo("PF");
      assertThat(holder(s, "Cora")).isEqualTo("PJ");
      assertThat(holder(s, "Carteira")).isEqualTo("PF");
      assertThat(holder(s, "Loja X")).isEqualTo("PF");
      assertThat(holder(s, "Nubank")).isNull();
      // A migração é de dados: não conta como edição do usuário.
      assertThat(scalar(s, "select max(version) from accounts")).isZero();

      s.executeUpdate(
          "update accounts set holder_type = 'PJ' where name in ('Carteira', 'Loja X')");

      assertRejected(
          c, "update accounts set holder_type = 'PF' where name = 'Nubank'", CHECK_VIOLATION);
      for (String type : new String[] {"CHECKING", "CASH", "STORE_CREDIT"}) {
        assertRejected(
            c,
            "insert into accounts (user_id, name, type) values ("
                + userId
                + ", 'Sem titular "
                + type
                + "', '"
                + type
                + "')",
            CHECK_VIOLATION);
      }
    }
  }

  private static String holder(Statement s, String name) throws SQLException {
    return text(s, "select holder_type from accounts where name = '" + name + "'");
  }
}
