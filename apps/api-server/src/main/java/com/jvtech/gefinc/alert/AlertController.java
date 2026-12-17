package com.jvtech.gefinc.alert;

import com.jvtech.gefinc.alert.AlertDtos.AlertPreferenceInput;
import com.jvtech.gefinc.alert.AlertDtos.AlertPreferenceView;
import com.jvtech.gefinc.alert.AlertDtos.FinancialAlertListView;
import com.jvtech.gefinc.alert.AlertDtos.FinancialAlertView;
import com.jvtech.gefinc.common.security.CurrentUser;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/alerts")
public class AlertController {

  private final AlertService service;

  public AlertController(AlertService service) {
    this.service = service;
  }

  @GetMapping
  public FinancialAlertListView list(
      @RequestParam(defaultValue = "true") boolean includeRead,
      @RequestParam(defaultValue = "false") boolean includeDismissed) {
    return service.list(CurrentUser.id(), includeRead, includeDismissed);
  }

  @PostMapping("/{id}/read")
  public FinancialAlertView markRead(@PathVariable long id) {
    return service.markRead(CurrentUser.id(), id);
  }

  @PostMapping("/{id}/dismiss")
  public FinancialAlertView dismiss(@PathVariable long id) {
    return service.dismiss(CurrentUser.id(), id);
  }

  @GetMapping("/preferences")
  public AlertPreferenceView getPreferences() {
    return service.getPreferences(CurrentUser.id());
  }

  @PutMapping("/preferences")
  public AlertPreferenceView updatePreferences(@Valid @RequestBody AlertPreferenceInput input) {
    return service.updatePreferences(CurrentUser.id(), input);
  }
}
