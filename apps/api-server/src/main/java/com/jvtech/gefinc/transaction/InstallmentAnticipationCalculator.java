package com.jvtech.gefinc.transaction;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.List;

/**
 * Distribuição proporcional de desconto em antecipação de parcelas. Mesma regra exata do módulo
 * TypeScript {@code installments.ts} ({@code calculateAnticipation}): aritmética inteira em
 * centavos, resíduo determinístico na primeira parcela com piso de R$ 0,01 por parcela e soma final
 * exatamente igual a {@code totalOriginal - desconto}.
 */
public final class InstallmentAnticipationCalculator {

  private InstallmentAnticipationCalculator() {}

  public static List<BigDecimal> applyDiscount(
      List<BigDecimal> originalAmounts, BigDecimal discountAmount) {
    if (originalAmounts == null || originalAmounts.isEmpty()) {
      throw new IllegalArgumentException("Informe ao menos uma parcela para antecipar.");
    }
    int n = originalAmounts.size();
    BigInteger[] orig = new BigInteger[n];
    BigInteger totalOrig = BigInteger.ZERO;
    for (int i = 0; i < n; i++) {
      BigDecimal amount = originalAmounts.get(i);
      if (amount == null) {
        throw new IllegalArgumentException("Valor de parcela inválido.");
      }
      BigInteger cents = toCents(amount);
      if (cents.compareTo(BigInteger.ONE) < 0) {
        throw new IllegalArgumentException("Cada parcela deve ter valor mínimo de R$ 0,01.");
      }
      orig[i] = cents;
      totalOrig = totalOrig.add(cents);
    }

    BigInteger discount = discountAmount == null ? BigInteger.ZERO : toCents(discountAmount);
    if (discount.signum() < 0) {
      throw new IllegalArgumentException("O desconto não pode ser negativo.");
    }
    BigInteger maxDiscount = totalOrig.subtract(BigInteger.valueOf(n));
    if (discount.compareTo(maxDiscount) > 0) {
      throw new IllegalArgumentException(
          "O desconto ultrapassa o limite permitido (mínimo de R$ 0,01 por parcela).");
    }

    if (discount.signum() == 0) {
      List<BigDecimal> unchanged = new ArrayList<>(n);
      for (BigInteger cents : orig) {
        unchanged.add(fromCents(cents));
      }
      return unchanged;
    }

    BigInteger[] newCents = new BigInteger[n];
    BigInteger distributed = BigInteger.ZERO;
    for (int i = 0; i < n; i++) {
      BigInteger share = discount.multiply(orig[i]).divide(totalOrig);
      newCents[i] = orig[i].subtract(share);
      distributed = distributed.add(share);
    }

    BigInteger remainder = discount.subtract(distributed);
    if (remainder.signum() > 0) {
      newCents[0] = newCents[0].subtract(remainder);
      if (newCents[0].compareTo(BigInteger.ONE) < 0) {
        BigInteger deficit = BigInteger.ONE.subtract(newCents[0]);
        newCents[0] = BigInteger.ONE;
        for (int i = 1; i < n && deficit.signum() > 0; i++) {
          BigInteger available = newCents[i].subtract(BigInteger.ONE);
          if (available.signum() > 0) {
            BigInteger take = available.min(deficit);
            newCents[i] = newCents[i].subtract(take);
            deficit = deficit.subtract(take);
          }
        }
      }
    }

    List<BigDecimal> result = new ArrayList<>(n);
    for (BigInteger cents : newCents) {
      result.add(fromCents(cents));
    }
    return result;
  }

  private static BigInteger toCents(BigDecimal value) {
    return value.movePointRight(2).toBigIntegerExact();
  }

  private static BigDecimal fromCents(BigInteger cents) {
    return new BigDecimal(cents, 2);
  }
}
