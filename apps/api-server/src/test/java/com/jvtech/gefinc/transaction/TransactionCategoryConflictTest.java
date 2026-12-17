package com.jvtech.gefinc.transaction;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.category.Category;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.invoice.InvoiceBalanceGuard;
import com.jvtech.gefinc.tag.TagService;
import com.jvtech.gefinc.transaction.TransactionDtos.Patch;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;

/** A categoria excluída no meio da edição não pode virar o aviso de mês já ocupado. */
class TransactionCategoryConflictTest {

  @Test
  void categoriaExcluidaDuranteAEdicaoResponde404() {
    TransactionRepository transactions = mock(TransactionRepository.class);
    TransactionGroupRepository groups = mock(TransactionGroupRepository.class);
    AccountRepository accounts = mock(AccountRepository.class);
    CategoryRepository categories = mock(CategoryRepository.class);
    InvoiceBalanceGuard guard = mock(InvoiceBalanceGuard.class);
    Transaction tx = new Transaction(1, 7, 3, 4, 1, BigDecimal.TEN, LocalDate.of(2026, 11, 5));
    when(transactions.findAccountId(9, 7)).thenReturn(Optional.of(3L));
    when(transactions.findByIdAndUserId(9, 7)).thenReturn(Optional.of(tx));
    when(guard.lockIfCard(anyLong(), anyLong())).thenReturn(Optional.empty());
    when(accounts.findByIdAndUserId(3, 7)).thenReturn(Optional.of(mock(Account.class)));
    when(categories.findByIdAndUserId(anyLong(), anyLong()))
        .thenReturn(Optional.of(mock(Category.class)));
    when(groups.findForUpdate(1, 7)).thenReturn(Optional.of(mock(TransactionGroup.class)));
    when(transactions.saveAndFlush(any()))
        .thenThrow(
            new DataIntegrityViolationException(
                "falha", new IllegalStateException("violates constraint \"fk_tx_category\"")));
    TransactionService service =
        new TransactionService(
            transactions,
            groups,
            accounts,
            mock(TransactionSearch.class),
            mock(TransactionMapper.class),
            guard,
            categories,
            new CategorySwap(categories),
            mock(IncomeSettlement.class),
            mock(TagService.class),
            mock(TransactionSplitService.class),
            Clock.systemUTC());

    assertThatThrownBy(
            () -> service.patch(7, 9, new Patch(null, null, null, 5L, null, null, null, 0L)))
        .isInstanceOf(ApiException.class)
        .hasMessage("Categoria não encontrada.");
  }
}
