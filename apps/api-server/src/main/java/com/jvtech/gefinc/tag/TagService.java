package com.jvtech.gefinc.tag;

import com.jvtech.gefinc.account.HolderType;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.tag.TagDtos.TagInput;
import com.jvtech.gefinc.tag.TagDtos.TagPatch;
import com.jvtech.gefinc.tag.TagDtos.TagResponse;
import com.jvtech.gefinc.tag.TagDtos.TagSummary;
import com.jvtech.gefinc.tag.TagDtos.TagSummaryItem;
import com.jvtech.gefinc.tag.TransactionGroupTagRepository.GroupTagRow;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** CRUD de tags do usuário, sincronização em grupos de lançamento e resumo financeiro por tag. */
@Service
public class TagService {

  public static final int MAX_TAGS_PER_GROUP = 20;
  public static final int MAX_FILTER_TAGS = 20;
  public static final int MAX_TAG_NAME_LENGTH = 50;
  public static final int MAX_NOTES_LENGTH = 500;

  private static final Pattern ALL_CONTROL_CHARS = Pattern.compile("\\p{Cc}");
  private static final Pattern NOTES_CONTROL_CHARS = Pattern.compile("[\\p{Cc}&&[^\\n]]");

  private final TagRepository tags;
  private final TransactionGroupTagRepository groupTags;
  private final TagSummaryQuery summaryQuery;
  private final Clock clock;

  public TagService(
      TagRepository tags,
      TransactionGroupTagRepository groupTags,
      TagSummaryQuery summaryQuery,
      Clock clock) {
    this.tags = tags;
    this.groupTags = groupTags;
    this.summaryQuery = summaryQuery;
    this.clock = clock;
  }

  /** Normaliza o nome de uma tag removendo caracteres de controle e espaços nas extremidades. */
  public static String normalizeTagName(String raw) {
    if (raw == null) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("name", "Informe o nome da tag.");
    }
    String cleaned = ALL_CONTROL_CHARS.matcher(raw).replaceAll("").strip();
    if (cleaned.isEmpty()) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("name", "Informe o nome da tag.");
    }
    if (cleaned.length() > MAX_TAG_NAME_LENGTH) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("name", "Nome da tag muito longo.");
    }
    return cleaned;
  }

  /**
   * Normaliza uma observação livre: remove caracteres de controle exceto quebras de linha, faz
   * strip e converte texto em branco para {@code null}.
   */
  public static String normalizeNotes(String raw) {
    if (raw == null) {
      return null;
    }
    String cleaned = NOTES_CONTROL_CHARS.matcher(raw).replaceAll("").strip();
    if (cleaned.isEmpty()) {
      return null;
    }
    if (cleaned.length() > MAX_NOTES_LENGTH) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("notes", "Observação muito longa.");
    }
    return cleaned;
  }

  @Transactional(readOnly = true)
  public List<TagResponse> list(long userId) {
    return tags.findAllOfUser(userId).stream().map(TagResponse::of).toList();
  }

  @Transactional
  public TagResponse create(long userId, TagInput input) {
    String name = normalizeTagName(input.name());
    assertNameFree(userId, name, null);
    try {
      Tag saved = tags.saveAndFlush(new Tag(userId, name, input.colorHex(), clock.instant()));
      return TagResponse.of(saved);
    } catch (DataIntegrityViolationException e) {
      throw nameTaken();
    }
  }

  @Transactional
  public TagResponse patch(long userId, long tagId, TagPatch patch) {
    if (patch.name() == null && patch.colorHex() == null) {
      throw ApiException.validation("Informe o nome ou a cor da tag.");
    }
    Tag tag = load(userId, tagId);
    if (patch.name() != null) {
      String name = normalizeTagName(patch.name());
      assertNameFree(userId, name, tag.getId());
      tag.setName(name);
    }
    if (patch.colorHex() != null) {
      tag.setColorHex(patch.colorHex());
    }
    try {
      return TagResponse.of(tags.saveAndFlush(tag));
    } catch (DataIntegrityViolationException e) {
      throw nameTaken();
    }
  }

  @Transactional
  public void delete(long userId, long tagId) {
    Tag tag = load(userId, tagId);
    tags.delete(tag);
    tags.flush();
  }

  /**
   * Substitui as tags associadas a um grupo de lançamento. {@code null} preserva as associações
   * atuais; lista vazia remove todas. Qualquer ID inexistente ou de outro usuário responde {@code
   * 404}.
   */
  @Transactional
  public void syncGroupTags(long userId, long groupId, List<Long> tagIds) {
    if (tagIds == null) {
      return;
    }
    LinkedHashSet<Long> uniqueIds = new LinkedHashSet<>();
    for (Long id : tagIds) {
      if (id == null || id <= 0) {
        throw ApiException.notFound("Tag não encontrada.");
      }
      uniqueIds.add(id);
    }
    if (uniqueIds.size() > MAX_TAGS_PER_GROUP) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("tagIds", "No máximo " + MAX_TAGS_PER_GROUP + " tags por lançamento.");
    }
    if (!uniqueIds.isEmpty()) {
      List<Tag> owned = tags.findAllByUserIdAndIdIn(userId, uniqueIds);
      if (owned.size() != uniqueIds.size()) {
        throw ApiException.notFound("Tag não encontrada.");
      }
    }
    groupTags.deleteByUserIdAndGroupId(userId, groupId);
    groupTags.flush();
    if (!uniqueIds.isEmpty()) {
      List<TransactionGroupTag> associations = new ArrayList<>(uniqueIds.size());
      for (Long tagId : uniqueIds) {
        associations.add(new TransactionGroupTag(groupId, tagId, userId));
      }
      groupTags.saveAllAndFlush(associations);
    }
  }

  /** Carrega tags em lote para um conjunto de grupos, evitando N+1. */
  @Transactional(readOnly = true)
  public Map<Long, List<TagResponse>> tagsByGroupIds(long userId, Collection<Long> groupIds) {
    if (groupIds == null || groupIds.isEmpty()) {
      return Collections.emptyMap();
    }
    Map<Long, List<TagResponse>> map = new LinkedHashMap<>();
    for (GroupTagRow row : groupTags.findTagsByGroupIds(userId, groupIds)) {
      map.computeIfAbsent(row.groupId(), k -> new ArrayList<>()).add(TagResponse.of(row.tag()));
    }
    return map;
  }

  @Transactional(readOnly = true)
  public List<TagResponse> tagsOfGroup(long userId, long groupId) {
    return tagsByGroupIds(userId, List.of(groupId)).getOrDefault(groupId, List.of());
  }

  @Transactional(readOnly = true)
  public TagSummary summary(
      long userId,
      YearMonth month,
      LocalDate dateFrom,
      LocalDate dateTo,
      List<Long> tagIds,
      HolderType holderType) {
    if (dateFrom != null && dateTo != null && dateFrom.isAfter(dateTo)) {
      throw new ApiException(ErrorCode.BAD_REQUEST, "A data inicial não pode ser após a final.");
    }
    List<Long> cleanTagIds = sanitizeFilterTagIds(tagIds);
    TagSummaryQuery.RawSummary raw =
        summaryQuery.aggregate(
            userId, new TagSummaryQuery.Filter(month, dateFrom, dateTo, cleanTagIds, holderType));
    List<TagSummaryItem> items =
        raw.items().stream()
            .map(
                row -> {
                  BigDecimal income = money(row.incomeTotal());
                  BigDecimal expense = money(row.expenseTotal());
                  return new TagSummaryItem(
                      TagResponse.of(row.tag()),
                      income,
                      expense,
                      income.subtract(expense),
                      row.transactionCount());
                })
            .toList();
    BigDecimal totalIncome = money(raw.totals().incomeTotal());
    BigDecimal totalExpense = money(raw.totals().expenseTotal());
    return new TagSummary(
        items,
        totalIncome,
        totalExpense,
        totalIncome.subtract(totalExpense),
        raw.totals().transactionCount());
  }

  public static List<Long> sanitizeFilterTagIds(List<Long> tagIds) {
    if (tagIds == null || tagIds.isEmpty()) {
      return null;
    }
    LinkedHashSet<Long> unique = new LinkedHashSet<>();
    for (Long id : tagIds) {
      if (id == null || id <= 0) {
        throw new ApiException(ErrorCode.BAD_REQUEST, "Filtro de tags inválido.");
      }
      unique.add(id);
    }
    if (unique.size() > MAX_FILTER_TAGS) {
      throw new ApiException(
          ErrorCode.BAD_REQUEST, "No máximo " + MAX_FILTER_TAGS + " tags no filtro.");
    }
    return new ArrayList<>(unique);
  }

  private Tag load(long userId, long tagId) {
    return tags.findByIdAndUserId(tagId, userId)
        .orElseThrow(() -> ApiException.notFound("Tag não encontrada."));
  }

  private void assertNameFree(long userId, String name, Long excludeId) {
    if (tags.nameExists(userId, name, excludeId)) {
      throw nameTaken();
    }
  }

  private static ApiException nameTaken() {
    return new ApiException(ErrorCode.TAG_NAME_TAKEN, "Já existe uma tag com este nome.");
  }

  private static BigDecimal money(BigDecimal value) {
    return (value == null ? BigDecimal.ZERO : value).setScale(2, RoundingMode.HALF_UP);
  }
}
