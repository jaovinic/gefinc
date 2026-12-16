package com.jvtech.gefinc.transaction;

import static org.assertj.core.api.Assertions.assertThat;

import com.jvtech.gefinc.support.MigrationTestBase;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.Test;

/** V30 sobre uma base com lançamentos já gravados: dados preservados e novas restrições. */
class FixedFrequencyMigrationV30IT extends MigrationTestBase {

  private static final String GROUP =
      "insert into transaction_groups (id, user_id, description, recurrence_type, total_amount,"
          + " account_id, category_id, purchase_date, first_due_date";
  private static final String TX =
      "insert into transactions (group_id, user_id, account_id, category_id, installment_number,"
          + " reference_month, month_slot, amount, due_date, status) values ";

  private void migrate() throws SQLException {
    flyway("29").migrate();
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      s.execute(
          "insert into users (id, email, password_hash) overriding system value values (1,"
              + " 'u1@example.com', 'x')");
      s.execute(
          "insert into accounts (id, user_id, name, type, holder_type) overriding system value"
              + " values (10, 1, 'Banco', 'CHECKING', 'PF')");
      s.execute(
          "insert into categories (id, user_id, name, type, color_hex) overriding system value"
              + " values (20, 1, 'Casa', 'EXPENSE', '#112233')");
      s.execute(
          GROUP
              + ") overriding system value values (100, 1, 'Internet', 'FIXED', 99.90, 10, 20,"
              + " '2026-11-05', '2026-11-05')");
      s.execute(
          "insert into transactions (group_id, user_id, account_id, category_id,"
              + " installment_number, reference_month, amount, due_date, status, payment_date)"
              + " values (100, 1, 10, 20, 1, '2026-11-01', 99.90, '2026-11-05', 'PAID',"
              + " '2026-11-05'), (100, 1, 10, 20, 2, '2026-12-01', 99.90, '2026-12-05', 'PENDING',"
              + " null)");
    }
    flyway("30").migrate();
  }

  @Test
  void preservaOsDadosEPreencheOMes() throws SQLException {
    migrate();
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      assertThat(text(s, "select recurrence_frequency from transaction_groups where id = 100"))
          .isEqualTo("MONTHLY");
      assertThat(text(s, "select generation_closed::text from transaction_groups where id = 100"))
          .isEqualTo("false");
      assertThat(scalar(s, "select count(*) from transactions where group_id = 100")).isEqualTo(2);
      assertThat(scalar(s, "select count(*) from transactions where month_slot = reference_month"))
          .isEqualTo(2);
      assertThat(
              scalar(
                  s, "select count(*) from pg_constraint where conname = 'uq_tx_group_reference'"))
          .isZero();
      assertThat(indexExists(s, "uq_tx_group_month_slot")).isTrue();
    }
  }

  @Test
  void restringeFrequenciaEMes() throws SQLException {
    migrate();
    try (Connection c = connection()) {
      String values =
          ", recurrence_frequency) overriding system value values (101, 1, 'x', '%s', 1, 10, 20,"
              + " '2026-11-05', '2026-11-05', '%s')";
      assertRejected(c, GROUP + values.formatted("FIXED", "DAILY"), "23514");
      assertRejected(c, GROUP + values.formatted("VARIABLE", "WEEKLY"), "23514");
      // Um por mês quando há mês reservado; o índice é adiável e vale no commit.
      assertRejected(
          c,
          TX + "(100, 1, 10, 20, 3, '2026-12-01', '2026-12-01', 1, '2026-12-20', 'PENDING')",
          "23505");
      assertRejected(
          c,
          TX + "(100, 1, 10, 20, 3, '2027-01-01', '2027-02-01', 1, '2027-01-05', 'PENDING')",
          "23514");
      assertRejected(
          c, TX + "(100, 1, 10, 20, 2, '2027-01-01', null, 1, '2027-01-05', 'PENDING')", "23505");
      try (Statement s = c.createStatement()) {
        // Sem mês reservado (semanal e quinzenal), o mesmo mês se repete.
        s.execute(
            TX
                + "(100, 1, 10, 20, 3, '2026-12-01', null, 1, '2026-12-12', 'PENDING'), (100, 1,"
                + " 10, 20, 4, '2026-12-01', null, 1, '2026-12-19', 'PENDING')");
        assertThat(
                scalar(s, "select count(*) from transactions where reference_month = '2026-12-01'"))
            .isEqualTo(3);
      }
    }
  }
}
