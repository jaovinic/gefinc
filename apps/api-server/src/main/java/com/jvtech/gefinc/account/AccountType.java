package com.jvtech.gefinc.account;

public enum AccountType {
  CHECKING,
  CASH,
  CREDIT_CARD,
  STORE_CREDIT;

  public boolean holdsBalance() {
    return this == CHECKING || this == CASH;
  }
}
