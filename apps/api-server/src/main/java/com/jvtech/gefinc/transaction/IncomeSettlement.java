package com.jvtech.gefinc.transaction;

import com.jvtech.gefinc.account.AccountRepository;
import java.time.Clock;
import java.time.LocalDate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Liquidação de receitas: receita fora de cartão com vencimento hoje ou anterior entra na conta
 * (recebida, com a data de vencimento como data de recebimento). Roda de forma preguiçosa, antes de
 * toda leitura ou alteração de lançamentos, e é idempotente.
 *
 * <p>Concorrência: trava as contas antes das linhas, na mesma ordem das edições. Na ordem inversa,
 * duas requisições na virada do dia podiam se bloquear mutuamente.
 */
@Component
public class IncomeSettlement {

  private final TransactionRepository transactions;
  private final AccountRepository accounts;
  private final Clock clock;

  IncomeSettlement(TransactionRepository transactions, AccountRepository accounts, Clock clock) {
    this.transactions = transactions;
    this.accounts = accounts;
    this.clock = clock;
  }

  /**
   * Liquida as receitas pendentes vencidas do usuário.
   *
   * @return quantas receitas passaram a recebidas
   */
  @Transactional
  public int settleDue(long userId) {
    LocalDate today = LocalDate.now(clock);
    if (accounts.lockAllIfIncomeDue(userId, today).isEmpty()) {
      return 0;
    }
    return transactions.settleDueIncome(userId, today);
  }
}
