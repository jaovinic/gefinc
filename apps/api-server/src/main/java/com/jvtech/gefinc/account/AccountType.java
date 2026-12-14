package com.jvtech.gefinc.account;

public enum AccountType {
  CHECKING,
  CASH,
  CREDIT_CARD,
  STORE_CREDIT;

  /** Todos têm titular próprio, menos o cartão, que herda o da conta bancária vinculada. */
  public boolean hasOwnHolder() {
    return this != CREDIT_CARD;
  }

  public boolean holdsBalance() {
    return this == CHECKING || this == CASH;
  }
}
