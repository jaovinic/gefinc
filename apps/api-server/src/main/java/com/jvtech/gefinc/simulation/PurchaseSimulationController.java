package com.jvtech.gefinc.simulation;

import com.jvtech.gefinc.common.security.CurrentUser;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.PurchaseSimulationInput;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.PurchaseSimulationResult;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/simulations")
public class PurchaseSimulationController {

  private final PurchaseSimulationService service;

  public PurchaseSimulationController(PurchaseSimulationService service) {
    this.service = service;
  }

  @PostMapping("/purchase")
  public PurchaseSimulationResult simulatePurchase(
      @Valid @RequestBody PurchaseSimulationInput input) {
    return service.simulate(CurrentUser.id(), input);
  }
}
