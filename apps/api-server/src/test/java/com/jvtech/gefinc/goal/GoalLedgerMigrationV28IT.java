package com.jvtech.gefinc.goal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jvtech.gefinc.support.MigrationTestBase;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.Test;

/**
 * V28: a razão das metas. Linhas anteriores (só dados de teste ou desenvolvimento) viram anotação
 * sem efeito em saldo; nenhum saldo, total de meta ou transferência muda (Princípio V).
 */
class GoalLedgerMigrationV28IT extends MigrationTestBase {

  private static final String CHECK_VIOLATION = "23514";
  private static final String FK_VIOLATION = "23503";

  private static String contribution(
      long goal, long user, String amount, String funding, String accountId, String origin) {
    return "insert into goal_contributions (goal_id, user_id, amount, contribution_date, funding,"
        + " account_id, origin) values ("
        + goal
        + ", "
        + user
        + ", "
        + amount
        + ", '2026-11-10', '"
        + funding
        + "', "
        + accountId
        + ", '"
        + origin
        + "')";
  }

  @Test
  void linhasAnterioresViramAnotacaoSemEfeitoENadaMudaDeSaldoMetaOuTransferencia()
      throws Exception {
    flyway("27").migrate();
    long ana;
    long bia;
    long itau;
    long carteira;
    long reserva;
    long alheia;
    long goal;
    long t1;
    long t2;
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      ana =
          scalar(
              s, "insert into users (email, password_hash) values ('ana@x.com', 'x') returning id");
      bia =
          scalar(
              s, "insert into users (email, password_hash) values ('bia@x.com', 'x') returning id");
      itau =
          scalar(
              s,
              "insert into accounts (user_id, name, type, holder_type, opening_balance) values ("
                  + ana
                  + ", 'Itaú', 'CHECKING', 'PF', 1000.00) returning id");
      carteira =
          scalar(
              s,
              "insert into accounts (user_id, name, type, holder_type) values ("
                  + ana
                  + ", 'Carteira', 'CASH', 'PF') returning id");
      reserva =
          scalar(
              s,
              "insert into accounts (user_id, name, type, holder_type) values ("
                  + ana
                  + ", 'Reserva', 'CHECKING', 'PF') returning id");
      alheia =
          scalar(
              s,
              "insert into accounts (user_id, name, type, holder_type) values ("
                  + bia
                  + ", 'Bradesco', 'CHECKING', 'PF') returning id");
      t1 =
          scalar(
              s,
              "insert into account_transfers (user_id, from_account_id, to_account_id, amount,"
                  + " transfer_date) values ("
                  + ana
                  + ", "
                  + itau
                  + ", "
                  + reserva
                  + ", 100.00, '2026-11-01') returning id");
      t2 =
          scalar(
              s,
              "insert into account_transfers (user_id, from_account_id, to_account_id, amount,"
                  + " transfer_date) values ("
                  + ana
                  + ", "
                  + itau
                  + ", "
                  + reserva
                  + ", 50.00, '2099-12-31') returning id");
      goal =
          scalar(
              s,
              "insert into financial_goals (user_id, name, target_amount, linked_account_id)"
                  + " values ("
                  + ana
                  + ", 'Viagem', 1000.00, "
                  + reserva
                  + ") returning id");
      s.executeUpdate(
          "insert into goal_contributions (goal_id, user_id, amount, contribution_date,"
              + " transfer_id) values ("
              + goal
              + ", "
              + ana
              + ", 100.00, '2026-11-01', "
              + t1
              + "), ("
              + goal
              + ", "
              + ana
              + ", -30.00, '2026-11-02', null), ("
              + goal
              + ", "
              + ana
              + ", 20.00, '2026-11-03', null), ("
              + goal
              + ", "
              + ana
              + ", 50.00, '2026-11-04', "
              + t2
              + ")");
    }

    long goalTotalBefore;
    String transfersBefore;
    String accountsBefore;
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      goalTotalBefore = scalar(s, "select sum(amount) * 100 from goal_contributions");
      transfersBefore =
          text(
              s,
              "select string_agg(id || ':' || from_account_id || ':' || to_account_id || ':'"
                  + " || amount || ':' || transfer_date, ',' order by id) from account_transfers");
      accountsBefore =
          text(
              s,
              "select string_agg(id || ':' || opening_balance || ':' || type, ',' order by id)"
                  + " from accounts");
    }

    flyway("latest").migrate();

    try (Connection c = connection();
        Statement s = c.createStatement()) {
      assertThat(scalar(s, "select count(*) from goal_contributions")).isEqualTo(4);
      assertThat(
              scalar(
                  s,
                  "select count(*) from goal_contributions where funding = 'EXTERNAL'"
                      + " and origin = 'LEGACY' and account_id is null"))
          .isEqualTo(4);
      assertThat(scalar(s, "select sum(amount) * 100 from goal_contributions"))
          .isEqualTo(goalTotalBefore);
      assertThat(
              text(
                  s,
                  "select string_agg(coalesce(transfer_id::text, 'null'), ',' order by id)"
                      + " from goal_contributions"))
          .isEqualTo(t1 + ",null,null," + t2);
      assertThat(scalar(s, "select count(*) from financial_goals where deleted_at is null"))
          .isEqualTo(1);
      assertThat(
              text(
                  s,
                  "select string_agg(id || ':' || from_account_id || ':' || to_account_id || ':'"
                      + " || amount || ':' || transfer_date, ',' order by id)"
                      + " from account_transfers"))
          .isEqualTo(transfersBefore);
      assertThat(
              text(
                  s,
                  "select string_agg(id || ':' || opening_balance || ':' || type, ',' order by id)"
                      + " from accounts"))
          .isEqualTo(accountsBefore);
      assertThat(scalar(s, "select linked_account_id from financial_goals")).isEqualTo(reserva);

      // Estruturas novas.
      assertThat(
              scalar(
                  s,
                  "select count(*) from pg_constraint where conname in ('ck_gc_funding',"
                      + " 'ck_gc_origin', 'ck_gc_funding_account', 'ck_gc_origin_funding',"
                      + " 'fk_gc_account')"))
          .isEqualTo(5);
      assertThat(indexExists(s, "ix_gc_user_account_date")).isTrue();

      // Excluir uma das transferências e a conta antes vinculada continua funcionando (SET NULL).
      s.executeUpdate("delete from account_transfers where id = " + t1);
      assertThat(scalar(s, "select count(*) from goal_contributions where transfer_id is null"))
          .isEqualTo(3);
      s.executeUpdate("delete from account_transfers where id = " + t2);
      s.executeUpdate("delete from accounts where id = " + reserva);
      assertThat(scalar(s, "select count(*) from financial_goals where linked_account_id is null"))
          .isEqualTo(1);
      assertThat(scalar(s, "select count(*) from goal_contributions")).isEqualTo(4);

      // Regras do banco: financiamento, conta e origem andam juntos.
      assertRejected(
          c, contribution(goal, ana, "10.00", "ACCOUNT", "null", "MANUAL"), CHECK_VIOLATION);
      assertRejected(
          c, contribution(goal, ana, "10.00", "EXTERNAL", "" + itau, "INITIAL"), CHECK_VIOLATION);
      assertRejected(
          c, contribution(goal, ana, "10.00", "EXTERNAL", "null", "MANUAL"), CHECK_VIOLATION);
      assertRejected(
          c, contribution(goal, ana, "10.00", "EXTERNAL", "null", "AUTOMATIC"), CHECK_VIOLATION);
      assertRejected(
          c, contribution(goal, ana, "10.00", "ACCOUNT", "" + itau, "INITIAL"), CHECK_VIOLATION);
      assertRejected(
          c, contribution(goal, ana, "10.00", "ACCOUNT", "" + itau, "LEGACY"), CHECK_VIOLATION);
      assertRejected(
          c, contribution(goal, ana, "-10.00", "ACCOUNT", "" + itau, "AUTOMATIC"), CHECK_VIOLATION);
      assertRejected(
          c, contribution(goal, ana, "10.00", "OUTRO", "null", "LEGACY"), CHECK_VIOLATION);
      assertRejected(
          c, contribution(goal, ana, "10.00", "ACCOUNT", "" + itau, "OUTRA"), CHECK_VIOLATION);
      assertRejected(
          c, contribution(goal, ana, "0.00", "ACCOUNT", "" + itau, "MANUAL"), CHECK_VIOLATION);
      // Conta de outro usuário.
      assertRejected(
          c, contribution(goal, ana, "10.00", "ACCOUNT", "" + alheia, "MANUAL"), FK_VIOLATION);

      // Linhas válidas.
      s.executeUpdate(contribution(goal, ana, "10.00", "ACCOUNT", "" + itau, "MANUAL"));
      s.executeUpdate(contribution(goal, ana, "-5.00", "ACCOUNT", "" + carteira, "MANUAL"));
      s.executeUpdate(contribution(goal, ana, "10.00", "ACCOUNT", "" + itau, "AUTOMATIC"));
      s.executeUpdate(contribution(goal, ana, "10.00", "EXTERNAL", "null", "INITIAL"));

      // Conta com movimentação de meta não é excluída em cascata.
      assertRejected(c, "delete from accounts where id = " + itau, FK_VIOLATION);

      // Excluir o usuário leva a razão junto, mesmo com as FKs sem cascata para a conta.
      s.executeUpdate("delete from users where id = " + ana);
      assertThat(scalar(s, "select count(*) from goal_contributions")).isZero();
      assertThat(scalar(s, "select count(*) from financial_goals")).isZero();
    }
  }

  @Test
  void bancoSemLinhasAnterioresMigraSemErro() throws Exception {
    flyway("27").migrate();
    flyway("latest").migrate();
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      assertThat(scalar(s, "select count(*) from goal_contributions")).isZero();
      assertThat(columnNullable(s, "goal_contributions", "funding")).isEqualTo("NO");
      assertThat(columnNullable(s, "goal_contributions", "origin")).isEqualTo("NO");
      assertThat(columnNullable(s, "goal_contributions", "account_id")).isEqualTo("YES");
      assertThat(columnNullable(s, "financial_goals", "deleted_at")).isEqualTo("YES");
    }
  }

  private static String columnNullable(Statement s, String table, String column)
      throws SQLException {
    return text(
        s,
        "select is_nullable from information_schema.columns where table_name = '"
            + table
            + "' and column_name = '"
            + column
            + "'");
  }
}
