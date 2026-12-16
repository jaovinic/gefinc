package com.jvtech.gefinc.tag;

import com.jvtech.gefinc.account.HolderType;
import com.jvtech.gefinc.common.security.CurrentUser;
import com.jvtech.gefinc.tag.TagDtos.TagInput;
import com.jvtech.gefinc.tag.TagDtos.TagPatch;
import com.jvtech.gefinc.tag.TagDtos.TagResponse;
import com.jvtech.gefinc.tag.TagDtos.TagSummary;
import jakarta.validation.Valid;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/tags")
public class TagController {

  private final TagService service;

  public TagController(TagService service) {
    this.service = service;
  }

  @GetMapping
  public List<TagResponse> list() {
    return service.list(CurrentUser.id());
  }

  @PostMapping
  @ResponseStatus(HttpStatus.CREATED)
  public TagResponse create(@Valid @RequestBody TagInput body) {
    return service.create(CurrentUser.id(), body);
  }

  @PatchMapping("/{id}")
  public TagResponse patch(@PathVariable("id") long id, @Valid @RequestBody TagPatch body) {
    return service.patch(CurrentUser.id(), id, body);
  }

  @DeleteMapping("/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void delete(@PathVariable("id") long id) {
    service.delete(CurrentUser.id(), id);
  }

  @GetMapping("/summary")
  public TagSummary summary(
      @RequestParam(required = false) YearMonth month,
      @RequestParam(required = false) LocalDate dateFrom,
      @RequestParam(required = false) LocalDate dateTo,
      @RequestParam(required = false) List<Long> tagIds,
      @RequestParam(required = false) HolderType holderType) {
    return service.summary(CurrentUser.id(), month, dateFrom, dateTo, tagIds, holderType);
  }
}
