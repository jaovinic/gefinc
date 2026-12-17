package com.jvtech.gefinc.transaction;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.List;

/**
 * Matemática pura de divisão proporcional de lançamentos entre múltiplas categorias. Espelha
 * exatamente o módulo TypeScript {@code splits.ts}: aritmética inteira em centavos, piso mínimo de
 * R$ 0,01 por fatia e ajuste determinístico de resíduo na primeira fatia.
 */
public final class TransactionSplitCalculator {

  private TransactionSplitCalculator() {}

  public record SliceCategory(long categoryId, BigDecimal amount) {}

  public static List<BigDecimal> allocateProportionally(
      List<BigDecimal> weights, BigDecimal targetAmount) {
    if (weights == null || weights.size() < 2) {
      throw new IllegalArgumentException("Informe pelo menos 2 fatias para a divisão.");
    }
    if (targetAmount == null) {
      throw new IllegalArgumentException("Valor alvo inválido.");
    }
    int n = weights.size();
    BigInteger targetCents = toCents(targetAmount);
    if (targetCents.compareTo(BigInteger.valueOf(n)) < 0) {
      throw new IllegalArgumentException(
          "O valor da parcela é menor que o mínimo de R$ 0,01 por fatia.");
    }

    BigInteger[] weightCents = new BigInteger[n];
    BigInteger totalWeight = BigInteger.ZERO;
    for (int i = 0; i < n; i++) {
      BigDecimal w = weights.get(i);
      if (w == null) {
        throw new IllegalArgumentException("Valor de fatia inválido.");
      }
      BigInteger c = toCents(w);
      if (c.compareTo(BigInteger.ONE) < 0) {
        throw new IllegalArgumentException("Cada fatia deve ter valor mínimo de R$ 0,01.");
      }
      weightCents[i] = c;
      totalWeight = totalWeight.add(c);
    }

    BigInteger[] allocated = new BigInteger[n];
    BigInteger sum = BigInteger.ZERO;
    for (int i = 0; i < n; i++) {
      BigInteger share = targetCents.multiply(weightCents[i]).divide(totalWeight);
      if (share.compareTo(BigInteger.ONE) < 0) {
        share = BigInteger.ONE;
      }
      allocated[i] = share;
      sum = sum.add(share);
    }

    BigInteger diff = targetCents.subtract(sum);
    if (diff.signum() > 0) {
      allocated[0] = allocated[0].add(diff);
    } else if (diff.signum() < 0) {
      BigInteger deficit = diff.negate();
      for (int i = 0; i < n && deficit.signum() > 0; i++) {
        BigInteger available = allocated[i].subtract(BigInteger.ONE);
        if (available.signum() > 0) {
          BigInteger take = available.min(deficit);
          allocated[i] = allocated[i].subtract(take);
          deficit = deficit.subtract(take);
        }
      }
    }

    List<BigDecimal> result = new ArrayList<>(n);
    for (BigInteger c : allocated) {
      result.add(fromCents(c));
    }
    return result;
  }

  public static List<List<BigDecimal>> distributeAcrossInstallments(
      List<BigDecimal> totalSplitAmounts, List<BigDecimal> installmentAmounts) {
    if (installmentAmounts == null || installmentAmounts.isEmpty()) {
      throw new IllegalArgumentException("Informe ao menos uma parcela.");
    }
    List<List<BigDecimal>> result = new ArrayList<>(installmentAmounts.size());
    for (BigDecimal installmentAmount : installmentAmounts) {
      result.add(allocateProportionally(totalSplitAmounts, installmentAmount));
    }
    return result;
  }

  public static long primaryCategoryId(List<SliceCategory> slices) {
    if (slices == null || slices.isEmpty()) {
      throw new IllegalArgumentException("Informe ao menos uma fatia.");
    }
    SliceCategory winner = slices.get(0);
    for (int i = 1; i < slices.size(); i++) {
      SliceCategory current = slices.get(i);
      if (current.amount().compareTo(winner.amount()) > 0) {
        winner = current;
      }
    }
    return winner.categoryId();
  }

  private static BigInteger toCents(BigDecimal value) {
    return value.movePointRight(2).toBigIntegerExact();
  }

  private static BigDecimal fromCents(BigInteger cents) {
    return new BigDecimal(cents, 2);
  }
}
