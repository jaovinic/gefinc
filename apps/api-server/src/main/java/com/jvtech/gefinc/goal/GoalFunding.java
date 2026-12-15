package com.jvtech.gefinc.goal;

/** De onde veio (ou para onde voltou) o valor de uma movimentação de meta. */
public enum GoalFunding {
  /** Saiu de uma conta (aporte) ou entrou em uma conta (resgate): mexe no saldo dela. */
  ACCOUNT,
  /** Nunca saiu de conta alguma (saldo inicial ou anotação anterior): sem efeito em saldo. */
  EXTERNAL
}
