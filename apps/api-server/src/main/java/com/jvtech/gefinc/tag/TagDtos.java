package com.jvtech.gefinc.tag;

import com.jvtech.gefinc.common.validation.NoNul;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.util.List;

/** Corpos de requisição e resposta de tags, conforme o contrato OpenAPI. */
public final class TagDtos {

  private TagDtos() {}

  public record TagInput(
      @NotBlank(message = "Informe o nome da tag.")
          @NoNul
          @Size(max = 50, message = "Nome da tag muito longo.")
          String name,
      @NotNull(message = "Informe a cor.")
          @Pattern(regexp = "^#[0-9A-Fa-f]{6}$", message = "Use uma cor no formato #RRGGBB.")
          String colorHex) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "TagInput[REDACTED]";
    }
  }

  public record TagPatch(
      @NoNul @Size(max = 50, message = "Nome da tag muito longo.") String name,
      @Pattern(regexp = "^#[0-9A-Fa-f]{6}$", message = "Use uma cor no formato #RRGGBB.")
          String colorHex) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "TagPatch[REDACTED]";
    }
  }

  public record TagResponse(long id, String name, String colorHex) {
    public static TagResponse of(Tag tag) {
      return new TagResponse(tag.getId(), tag.getName(), tag.getColorHex());
    }

    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "TagResponse[REDACTED]";
    }
  }

  public record TagSummaryItem(
      TagResponse tag,
      BigDecimal incomeTotal,
      BigDecimal expenseTotal,
      BigDecimal balance,
      long transactionCount) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "TagSummaryItem[REDACTED]";
    }
  }

  public record TagSummary(
      List<TagSummaryItem> items,
      BigDecimal incomeTotal,
      BigDecimal expenseTotal,
      BigDecimal balance,
      long transactionCount) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "TagSummary[REDACTED]";
    }
  }
}
