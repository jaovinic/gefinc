package com.jvtech.gefinc.budget;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Toda consulta é filtrada pelo usuário dono (Princípio III). */
public interface CategoryBudgetRepository extends JpaRepository<CategoryBudget, Long> {

  List<CategoryBudget> findAllByUserIdAndReferenceMonthIsNull(long userId);

  List<CategoryBudget> findAllByUserIdAndReferenceMonth(long userId, LocalDate referenceMonth);

  Optional<CategoryBudget> findByUserIdAndCategoryIdAndReferenceMonthIsNull(
      long userId, long categoryId);

  Optional<CategoryBudget> findByUserIdAndCategoryIdAndReferenceMonth(
      long userId, long categoryId, LocalDate referenceMonth);

  @Modifying(clearAutomatically = true, flushAutomatically = true)
  @Query("delete from CategoryBudget b where b.userId = :userId and b.categoryId = :categoryId")
  int deleteByUserIdAndCategoryId(
      @Param("userId") long userId, @Param("categoryId") long categoryId);
}
