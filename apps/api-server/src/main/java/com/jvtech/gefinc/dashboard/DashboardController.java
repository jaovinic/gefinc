package com.jvtech.gefinc.dashboard;

import com.jvtech.gefinc.account.HolderType;
import com.jvtech.gefinc.common.security.CurrentUser;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class DashboardController {

  private final DashboardService service;
  private final DueSummaryService dueSummary;
  private final BalanceService balances;

  public DashboardController(
      DashboardService service, DueSummaryService dueSummary, BalanceService balances) {
    this.service = service;
    this.dueSummary = dueSummary;
    this.balances = balances;
  }

  @GetMapping("/balances")
  public BalanceService.Balances balances(@RequestParam(required = false) HolderType holderType) {
    return balances.balances(CurrentUser.id(), holderType);
  }

  @GetMapping("/dashboard")
  public DashboardService.Dashboard dashboard(
      @RequestParam YearMonth month, @RequestParam(required = false) HolderType holderType) {
    return service.dashboard(CurrentUser.id(), month, holderType);
  }

  @GetMapping("/dashboard/history")
  public List<DashboardService.HistoryPoint> history(
      @RequestParam(defaultValue = "6") int months,
      @RequestParam(required = false) YearMonth until,
      @RequestParam(required = false) HolderType holderType) {
    return service.history(CurrentUser.id(), months, until, holderType);
  }

  @GetMapping("/due-summary")
  public DueSummaryService.DueSummary dueSummary(
      @RequestParam LocalDate from, @RequestParam LocalDate to) {
    return dueSummary.summary(CurrentUser.id(), from, to);
  }
}
