package com.jvtech.gefinc.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.PostgreSQLContainer;

/**
 * Migração V23 sobre dados anteriores: todas as contas existentes recebem {@code include_in_balance
 * = true} e a restrição do banco recusa {@code false} em cartões e crediários.
 */
class AccountMigrationV23IT {

  private static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16");

  @BeforeAll
  static void start() {
    POSTGRES.start();
  }

  @AfterAll
  static void stop() {
    POSTGRES.stop();
  }

  @BeforeEach
  void resetSchema() throws SQLException {
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      s.execute("drop schema public cascade");
      s.execute("create schema public");
    }
  }

  private Flyway flyway(String target) {
    return Flyway.configure()
        .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
        .target(target)
        .load();
  }

  private Connection connection() throws SQLException {
    return DriverManager.getConnection(
        POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
  }

  @Test
  void migraContasExistentesComoIncluidasEAplicaRestricaoPorTipo() throws Exception {
    flyway("22").migrate();
    long userId;
    try (Connection c = connection();
        Statement s = c.createStatement()) {
      s.executeUpdate("insert into users (email, password_hash) values ('ana@example.com', 'x')");
      try (ResultSet rs = s.executeQuery("select id from users")) {
        rs.next();
        userId = rs.getLong(1);
      }
      s.executeUpdate(
          "insert into accounts (user_id, name, type, holder_type) values ("
              + userId
              + ", 'Itaú', 'CHECKING', 'PF')");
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

    flyway("latest").migrate();

    try (Connection c = connection();
        Statement s = c.createStatement()) {
      try (ResultSet rs =
          s.executeQuery("select name, include_in_balance from accounts order by name")) {
        int count = 0;
        while (rs.next()) {
          assertThat(rs.getBoolean("include_in_balance")).isTrue();
          count++;
        }
        assertThat(count).isEqualTo(4);
      }

      // CHECKING e CASH aceitam include_in_balance = false
      assertThat(
              s.executeUpdate(
                  "update accounts set include_in_balance = false where name in ('Itaú',"
                      + " 'Carteira')"))
          .isEqualTo(2);

      // CREDIT_CARD e STORE_CREDIT recusam include_in_balance = false
      assertThatThrownBy(
              () ->
                  s.executeUpdate(
                      "update accounts set include_in_balance = false where name = 'Nubank'"))
          .isInstanceOf(SQLException.class);
      assertThatThrownBy(
              () ->
                  s.executeUpdate(
                      "update accounts set include_in_balance = false where name = 'Loja X'"))
          .isInstanceOf(SQLException.class);
      assertThatThrownBy(
              () ->
                  s.executeUpdate(
                      "insert into accounts (user_id, name, type, holder_type, include_in_balance)"
                          + " values ("
                          + userId
                          + ", 'Outro crediário', 'STORE_CREDIT', 'PF', false)"))
          .isInstanceOf(SQLException.class);
    }
  }
}
