package com.jvtech.gefinc.budget;

import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.security.CurrentUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.time.YearMonth;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/budgets")
public class BudgetController {

  public record BudgetInput(
      @NotNull(message = "Informe o limite mensal.")
          @DecimalMin(value = "0.01", message = "Informe um limite maior que zero.")
          @Digits(integer = 17, fraction = 2, message = "Valor inválido.")
          BigDecimal limitAmount,
      YearMonth referenceMonth) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "BudgetInput[REDACTED]";
    }
  }

  /** Mesma faixa das datas de metas e transferências. */
  private static final int MIN_YEAR = 1900;

  private static final int MAX_YEAR = 2200;
  private static final String MONTH_RANGE_MESSAGE = "O mês deve estar entre os anos 1900 e 2200.";

  private final BudgetService service;

  public BudgetController(BudgetService service) {
    this.service = service;
  }

  @GetMapping
  public BudgetService.BudgetsSummary list(@RequestParam YearMonth month) {
    requireSupportedMonth(month, "month");
    return service.summary(CurrentUser.id(), month);
  }

  @PutMapping("/{categoryId}")
  public BudgetService.CategoryBudgetItem upsert(
      @PathVariable("categoryId") long categoryId,
      @RequestParam(required = false) YearMonth month,
      @Valid @RequestBody BudgetInput body) {
    requireSupportedMonth(month, "month");
    requireSupportedMonth(body.referenceMonth(), "referenceMonth");
    return service.upsert(
        CurrentUser.id(), categoryId, body.limitAmount(), body.referenceMonth(), month);
  }

  @DeleteMapping("/{categoryId}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void delete(
      @PathVariable("categoryId") long categoryId,
      @RequestParam(required = false) YearMonth month) {
    requireSupportedMonth(month, "month");
    service.delete(CurrentUser.id(), categoryId, month);
  }

  private static void requireSupportedMonth(YearMonth month, String field) {
    if (month != null && (month.getYear() < MIN_YEAR || month.getYear() > MAX_YEAR)) {
      throw ApiException.validation(MONTH_RANGE_MESSAGE).withFieldError(field, MONTH_RANGE_MESSAGE);
    }
  }
}
