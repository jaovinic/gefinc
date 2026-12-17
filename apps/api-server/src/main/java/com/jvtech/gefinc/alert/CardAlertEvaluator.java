package com.jvtech.gefinc.alert;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.alert.AlertDtos.AlertCandidate;
import com.jvtech.gefinc.invoice.CardLimitCalculator;
import com.jvtech.gefinc.invoice.CardLimitCalculator.LimitSnapshot;
import com.jvtech.gefinc.transaction.DueDateCalculator;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.NumberFormat;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * Avalia alertas de cartões de crédito ativos: fechamento próximo ({@code CARD_CLOSING_SOON}) e
 * limite disponível abaixo de 20% ({@code CARD_LOW_LIMIT}).
 */
@Component
public class CardAlertEvaluator {

  private static final Locale PT_BR = Locale.forLanguageTag("pt-BR");
  private static final DateTimeFormatter DATE_BR = DateTimeFormatter.ofPattern("dd/MM");
  private static final BigDecimal HUNDRED = new BigDecimal("100");
  private static final BigDecimal LOW_LIMIT_PERCENT = new BigDecimal("20");

  private final AccountRepository accounts;
  private final CardLimitCalculator cardLimitCalculator;

  public CardAlertEvaluator(AccountRepository accounts, CardLimitCalculator cardLimitCalculator) {
    this.accounts = accounts;
    this.cardLimitCalculator = cardLimitCalculator;
  }

  public List<AlertCandidate> evaluate(long userId, LocalDate today, AlertPreference prefs) {
    if (!prefs.isCardClosingAlertsEnabled() && !prefs.isLowLimitAlertsEnabled()) {
      return List.of();
    }
    List<Account> cards =
        accounts.findActiveOfUser(userId).stream().filter(Account::isCreditCard).toList();
    if (cards.isEmpty()) {
      return List.of();
    }

    List<AlertCandidate> candidates = new ArrayList<>();
    YearMonth currentMonth = YearMonth.from(today);

    if (prefs.isCardClosingAlertsEnabled()) {
      int windowDays = prefs.getCardClosingDaysBefore();
      for (Account card : cards) {
        if (card.getClosingDay() == null) {
          continue;
        }
        LocalDate nextClosing = nextClosingDate(today, card.getClosingDay());
        long daysUntil = ChronoUnit.DAYS.between(today, nextClosing);
        if (daysUntil >= 0 && daysUntil <= windowDays) {
          YearMonth invoiceMonth =
              card.getDueDay() != null
                  ? YearMonth.from(
                      DueDateCalculator.invoiceDueDate(
                          nextClosing, card.getClosingDay(), card.getDueDay()))
                  : YearMonth.from(nextClosing);
          AlertSeverity severity = daysUntil <= 1 ? AlertSeverity.WARNING : AlertSeverity.INFO;
          String whenText =
              daysUntil == 0
                  ? "hoje (" + nextClosing.format(DATE_BR) + ")"
                  : daysUntil == 1
                      ? "amanhã (" + nextClosing.format(DATE_BR) + ")"
                      : "em " + daysUntil + " dias (" + nextClosing.format(DATE_BR) + ")";
          candidates.add(
              new AlertCandidate(
                  AlertType.CARD_CLOSING_SOON,
                  severity,
                  "Fatura próxima do fechamento: " + card.getName(),
                  "A fatura do cartão " + card.getName() + " fecha " + whenText + ".",
                  "CARD_CLOSING_SOON:" + card.getId() + ":" + nextClosing,
                  AlertResourceType.CARD_INVOICE,
                  card.getId(),
                  invoiceMonth));
        }
      }
    }

    if (prefs.isLowLimitAlertsEnabled()) {
      List<Account> cardsWithLimit =
          cards.stream()
              .filter(c -> c.getCreditLimit() != null && c.getCreditLimit().signum() > 0)
              .toList();
      if (!cardsWithLimit.isEmpty()) {
        List<Long> cardIds = cardsWithLimit.stream().map(Account::getId).toList();
        Map<Long, BigDecimal> usedByCard = cardLimitCalculator.usedLimits(userId, cardIds);
        for (Account card : cardsWithLimit) {
          LimitSnapshot snap = CardLimitCalculator.snapshot(card, usedByCard.get(card.getId()));
          if (snap.availableLimit() == null || snap.creditLimit() == null) {
            continue;
          }
          if (snap.availableLimit()
                  .multiply(HUNDRED)
                  .compareTo(snap.creditLimit().multiply(LOW_LIMIT_PERCENT))
              < 0) {
            AlertSeverity severity =
                snap.availableLimit().signum() <= 0
                    ? AlertSeverity.CRITICAL
                    : AlertSeverity.WARNING;
            double availablePct =
                snap.availableLimit()
                    .max(BigDecimal.ZERO)
                    .multiply(HUNDRED)
                    .divide(snap.creditLimit(), 1, RoundingMode.HALF_UP)
                    .doubleValue();
            candidates.add(
                new AlertCandidate(
                    AlertType.CARD_LOW_LIMIT,
                    severity,
                    "Limite baixo no cartão: " + card.getName(),
                    String.format(
                        PT_BR,
                        "Restam %s (%.1f%%) de %s de limite no cartão %s.",
                        formatBrl(snap.availableLimit()),
                        availablePct,
                        formatBrl(snap.creditLimit()),
                        card.getName()),
                    "CARD_LOW_LIMIT:" + card.getId() + ":" + currentMonth,
                    AlertResourceType.ACCOUNT,
                    card.getId(),
                    currentMonth));
          }
        }
      }
    }

    return candidates;
  }

  /** Próxima data de fechamento (>= today) aplicando clamp para meses curtos. */
  static LocalDate nextClosingDate(LocalDate today, int closingDay) {
    YearMonth current = YearMonth.from(today);
    LocalDate thisMonthClosing = current.atDay(Math.min(closingDay, current.lengthOfMonth()));
    if (!thisMonthClosing.isBefore(today)) {
      return thisMonthClosing;
    }
    YearMonth next = current.plusMonths(1);
    return next.atDay(Math.min(closingDay, next.lengthOfMonth()));
  }

  private static String formatBrl(BigDecimal value) {
    return NumberFormat.getCurrencyInstance(PT_BR).format(value);
  }
}
