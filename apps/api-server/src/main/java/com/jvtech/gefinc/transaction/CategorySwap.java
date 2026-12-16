package com.jvtech.gefinc.transaction;

import com.jvtech.gefinc.category.Category;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.common.error.ApiException;
import org.springframework.stereotype.Component;

/** Troca de categoria de um lançamento: só por outra do usuário e do mesmo tipo. */
@Component
class CategorySwap {

  private final CategoryRepository categories;

  CategorySwap(CategoryRepository categories) {
    this.categories = categories;
  }

  /** Devolve a nova categoria; {@code 404} se não for do usuário e {@code 422} se mudar o tipo. */
  Category require(long userId, long currentId, long targetId) {
    Category current = categories.findByIdAndUserId(currentId, userId).orElseThrow();
    Category target =
        categories
            .findByIdAndUserId(targetId, userId)
            .orElseThrow(() -> ApiException.notFound("Categoria não encontrada."));
    if (target.getType() != current.getType()) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("categoryId", "A categoria deve ser do mesmo tipo (receita ou despesa).");
    }
    return target;
  }
}
