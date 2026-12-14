package com.jvtech.gefinc.account;

import java.util.Map;

/**
 * Resolve o titular efetivo ({@link HolderType}) de uma conta: cartão de crédito herda o titular da
 * conta bancária vinculada e, sem vínculo (cartão anterior a ele), é pessoa física; os demais tipos
 * usam o próprio {@code holderType}. Assim toda conta cai em exatamente um titular, e a soma de PF
 * e PJ é igual à visão sem filtro.
 */
public final class AccountHolderResolver {

  private AccountHolderResolver() {}

  public static HolderType resolve(Account account, Map<Long, Account> accountsById) {
    if (account == null) {
      return null;
    }
    if (!account.isCreditCard()) {
      return account.getHolderType();
    }
    Account bank =
        account.getBankAccountId() == null ? null : accountsById.get(account.getBankAccountId());
    return cardHolder(bank);
  }

  /**
   * Titular do cartão a partir da conta bancária vinculada ({@code null} quando não há vínculo).
   */
  static HolderType cardHolder(Account bank) {
    return bank != null ? bank.getHolderType() : HolderType.PF;
  }

  public static boolean matches(
      Account account, HolderType filter, Map<Long, Account> accountsById) {
    return filter == null || resolve(account, accountsById) == filter;
  }
}
