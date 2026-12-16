package com.jvtech.gefinc.goal;

import com.jvtech.gefinc.common.security.CurrentUser;
import com.jvtech.gefinc.goal.GoalDtos.GoalAutoContributionInput;
import com.jvtech.gefinc.goal.GoalDtos.GoalContributionInput;
import com.jvtech.gefinc.goal.GoalDtos.GoalContributionResponse;
import com.jvtech.gefinc.goal.GoalDtos.GoalInput;
import com.jvtech.gefinc.goal.GoalDtos.GoalPatch;
import com.jvtech.gefinc.goal.GoalDtos.GoalResponse;
import com.jvtech.gefinc.goal.GoalDtos.GoalSkippedDismissInput;
import com.jvtech.gefinc.goal.GoalDtos.GoalsSummaryResponse;
import jakarta.validation.Valid;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/goals")
public class GoalController {

  private final GoalService service;

  public GoalController(GoalService service) {
    this.service = service;
  }

  @GetMapping
  public GoalsSummaryResponse list(@RequestParam(required = false) GoalStatus status) {
    return service.list(CurrentUser.id(), status);
  }

  @PostMapping
  @ResponseStatus(HttpStatus.CREATED)
  public GoalResponse create(@Valid @RequestBody GoalInput body) {
    return service.create(CurrentUser.id(), body);
  }

  @PatchMapping("/{goalId}")
  public GoalResponse patch(
      @PathVariable("goalId") long goalId, @Valid @RequestBody GoalPatch body) {
    return service.patch(CurrentUser.id(), goalId, body);
  }

  @DeleteMapping("/{goalId}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void delete(@PathVariable("goalId") long goalId) {
    service.delete(CurrentUser.id(), goalId);
  }

  @PutMapping("/{goalId}/auto-contribution")
  public GoalResponse saveAutoContribution(
      @PathVariable("goalId") long goalId, @Valid @RequestBody GoalAutoContributionInput body) {
    return service.saveAutoContribution(CurrentUser.id(), goalId, body);
  }

  @DeleteMapping("/{goalId}/auto-contribution")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void removeAutoContribution(@PathVariable("goalId") long goalId) {
    service.removeAutoContribution(CurrentUser.id(), goalId);
  }

  @PostMapping("/{goalId}/skipped-contributions/dismiss")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void dismissSkippedContributions(
      @PathVariable("goalId") long goalId, @RequestBody GoalSkippedDismissInput body) {
    service.dismissSkippedContributions(CurrentUser.id(), goalId, body.through());
  }

  @GetMapping("/{goalId}/contributions")
  public List<GoalContributionResponse> listContributions(@PathVariable("goalId") long goalId) {
    return service.listContributions(CurrentUser.id(), goalId);
  }

  @PostMapping("/{goalId}/contributions")
  @ResponseStatus(HttpStatus.CREATED)
  public GoalContributionResponse addContribution(
      @PathVariable("goalId") long goalId, @Valid @RequestBody GoalContributionInput body) {
    return service.addContribution(CurrentUser.id(), goalId, body);
  }

  @DeleteMapping("/{goalId}/contributions/{contributionId}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void removeContribution(
      @PathVariable("goalId") long goalId, @PathVariable("contributionId") long contributionId) {
    service.removeContribution(CurrentUser.id(), goalId, contributionId);
  }
}
