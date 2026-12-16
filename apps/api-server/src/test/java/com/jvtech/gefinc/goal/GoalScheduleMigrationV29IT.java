package com.jvtech.gefinc.goal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jvtech.gefinc.support.MigrationTestBase;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.Test;

/** V29 sobre uma base com metas já gravadas: restrições, {@code SET NULL}, PK e cascatas. */
class GoalScheduleMigrationV29IT extends MigrationTestBase {

  private static final String SCHEDULE =
      "insert into goal_schedules (goal_id, user_id, account_id, amount, frequency, start_date) ";
  private static final String RUN =
      "insert into goal_schedule_runs (goal_id, user_id, occurrence_date, result,"
          + " contribution_id, updated_at) ";

  private void migrate() throws SQLException {
    flyway("28").migrate();
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      for (int user = 1; user <= 2; user++) {
        s.execute(
            "insert into users (id, email, password_hash) overriding system value values ("
                + user
                + ", 'u"
                + user
                + "@example.com', 'x')");
        s.execute(
            "insert into accounts (id, user_id, name, type, holder_type) overriding system value"
                + " values ("
                + user
                + "0, "
                + user
                + ", 'Banco', 'CHECKING', 'PF')");
        s.execute(
            "insert into financial_goals (id, user_id, name, target_amount) overriding system"
                + " value values ("
                + user
                + "00, "
                + user
                + ", 'Meta', 1000)");
      }
      s.execute(
          "insert into financial_goals (id, user_id, name, target_amount) overriding system value"
              + " values (101, 1, 'Outra', 1000)");
      s.execute(
          "insert into goal_contributions (id, goal_id, user_id, amount, contribution_date,"
              + " funding, origin) overriding system value values (1000, 100, 1, 50,"
              + " '2026-11-10', 'EXTERNAL', 'INITIAL')");
    }
    flyway("29").migrate();
  }

  @Test
  void restricoesDaAgendaEDasExecucoes() throws SQLException {
    migrate();
    try (Connection c = connection()) {
      assertRejected(c, SCHEDULE + "values (100, 1, 10, 0, 'DAILY', '2026-11-10')", "23514");
      assertRejected(c, SCHEDULE + "values (100, 1, 10, -1, 'DAILY', '2026-11-10')", "23514");
      assertRejected(c, SCHEDULE + "values (100, 1, 10, 5, 'YEARLY', '2026-11-10')", "23514");
      // Conta e meta de outro usuário: as FKs são compostas.
      assertRejected(c, SCHEDULE + "values (100, 1, 20, 5, 'DAILY', '2026-11-10')", "23503");
      assertRejected(c, SCHEDULE + "values (200, 1, 10, 5, 'DAILY', '2026-11-10')", "23503");
      try (Statement s = c.createStatement()) {
        s.execute(SCHEDULE + "values (100, 1, 10, 5, 'DAILY', '2026-11-10')");
        assertThat(scalar(s, "select version from goal_schedules where goal_id = 100")).isZero();
        assertThat(text(s, "select active::text from goal_schedules where goal_id = 100"))
            .isEqualTo("true");
      }
      // Um automático por meta.
      assertRejected(c, SCHEDULE + "values (100, 1, 10, 5, 'WEEKLY', '2026-11-10')", "23505");

      assertRejected(c, RUN + "values (100, 1, '2026-11-10', 'SKIPPED', null, now())", "23514");
      assertRejected(c, RUN + "values (200, 1, '2026-11-10', 'EXECUTED', null, now())", "23503");
      try (Statement s = c.createStatement()) {
        s.execute(RUN + "values (100, 1, '2026-11-10', 'EXECUTED', 1000, now())");
      }
      assertRejected(
          c, RUN + "values (100, 1, '2026-11-10', 'INSUFFICIENT_BALANCE', null, now())", "23505");
      // Movimentação de outro usuário.
      assertRejected(c, RUN + "values (200, 2, '2026-11-10', 'EXECUTED', 1000, now())", "23503");
    }
  }

  @Test
  void excluirContaOuMovimentacaoSoAnulaAReferencia() throws SQLException {
    migrate();
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      s.execute(SCHEDULE + "values (100, 1, 10, 5, 'DAILY', '2026-11-10')");
      s.execute(RUN + "values (100, 1, '2026-11-10', 'EXECUTED', 1000, now())");

      s.execute("delete from accounts where id = 10");
      s.execute("delete from goal_contributions where id = 1000");

      assertThat(scalar(s, "select count(*) from goal_schedules where account_id is null"))
          .isEqualTo(1);
      assertThat(scalar(s, "select user_id from goal_schedules")).isEqualTo(1);
      assertThat(scalar(s, "select count(*) from goal_schedule_runs where contribution_id is null"))
          .isEqualTo(1);
      assertThat(scalar(s, "select user_id from goal_schedule_runs")).isEqualTo(1);
    }
  }

  @Test
  void excluirAMetaOuOUsuarioLevaAgendaEExecucoes() throws SQLException {
    migrate();
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      s.execute(SCHEDULE + "values (100, 1, 10, 5, 'DAILY', '2026-11-10')");
      s.execute(SCHEDULE + "values (101, 1, 10, 5, 'DAILY', '2026-11-10')");
      s.execute(SCHEDULE + "values (200, 2, 20, 5, 'DAILY', '2026-11-10')");
      s.execute(RUN + "values (100, 1, '2026-11-10', 'EXECUTED', 1000, now())");
      s.execute(RUN + "values (101, 1, '2026-11-10', 'INSUFFICIENT_BALANCE', null, now())");
      s.execute(RUN + "values (200, 2, '2026-11-10', 'INSUFFICIENT_BALANCE', null, now())");

      s.execute("delete from financial_goals where id = 101");
      assertThat(scalar(s, "select count(*) from goal_schedules")).isEqualTo(2);
      assertThat(scalar(s, "select count(*) from goal_schedule_runs")).isEqualTo(2);

      s.execute("delete from users where id = 1");
      assertThat(scalar(s, "select count(*) from goal_schedules")).isEqualTo(1);
      assertThat(scalar(s, "select count(*) from goal_schedule_runs")).isEqualTo(1);
    }
  }

  @Test
  void execucaoNasceSemDescarte() throws SQLException {
    migrate();
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      s.execute(RUN + "values (100, 1, '2026-11-10', 'INSUFFICIENT_BALANCE', null, now())");
      assertThat(scalar(s, "select count(*) from goal_schedule_runs where dismissed_at is null"))
          .isEqualTo(1);
      assertThat(
              text(
                  s,
                  "select data_type from information_schema.columns where table_name ="
                      + " 'goal_schedule_runs' and column_name = 'dismissed_at'"))
          .isEqualTo("timestamp with time zone");
    }
  }

  @Test
  void criaOsIndicesDoJobEPorDono() throws SQLException {
    migrate();
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      assertThat(indexExists(s, "ix_gs_due")).isTrue();
      assertThat(indexExists(s, "ix_gs_user_account")).isTrue();
      assertThat(indexExists(s, "ix_gsr_user_goal_date")).isTrue();
      assertThat(indexExists(s, "ix_gsr_user_contribution")).isTrue();
      assertThat(indexExists(s, "uq_gc_id_user")).isTrue();
    }
  }
}
