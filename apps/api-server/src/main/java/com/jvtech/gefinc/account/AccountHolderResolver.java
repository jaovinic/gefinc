package com.jvtech.gefinc.account;

import java.util.Map;

/**
 * Resolve o titular efetivo ({@link HolderType}) de uma conta: usa o próprio {@code holderType}
 * quando definido e, para cartões de crédito sem titular próprio, herda o titular da conta bancária
 * vinculada ({@code bankAccountId}).
 */
public final class AccountHolderResolver {

  private AccountHolderResolver() {}

  public static HolderType resolve(Account account, Map<Long, Account> accountsById) {
    if (account == null) {
      return null;
    }
    if (account.getHolderType() != null) {
      return account.getHolderType();
    }
    if (account.isCreditCard() && account.getBankAccountId() != null) {
      Account bank = accountsById.get(account.getBankAccountId());
      return bank != null ? bank.getHolderType() : null;
    }
    return null;
  }

  public static boolean matches(
      Account account, HolderType filter, Map<Long, Account> accountsById) {
    return filter == null || resolve(account, accountsById) == filter;
  }
}
