# Delta do contrato (`packages/core-models/openapi/gefinc.openapi.yaml`)

- Novo schema `RecurrenceFrequency`: `WEEKLY | BIWEEKLY | MONTHLY | QUARTERLY | SEMIANNUAL | ANNUAL`.
- `TransactionGroupInput.recurrenceFrequency`: opcional, ausente vale `MONTHLY`; diferente de `MONTHLY` fora de `FIXED` responde
  `422` no campo `recurrenceFrequency`. Valor fora da lista responde `400`.
- `Transaction.recurrenceFrequency` e `TransactionGroupDetail.recurrenceFrequency`: opcionais, presentes só em `FIXED`.
- `POST /transaction-groups/{groupId}/amount-changes`: `fromInstallmentNumber` opcional (inteiro, mínimo 1, até a maior ocorrência
  gerada; `422` fora disso). Quando presente, prevalece sobre `fromMonth`, que continua obrigatório.
- `POST /transaction-groups`: descrição atualizada (frequências, horizonte e limite de 1200 ocorrências).
- `TransactionPatch.categoryId`: opcional; aceito em qualquer status; `422` no campo `categoryId` se mudar o tipo
  (receita/despesa) e `404` se não for do usuário.
- `POST /transaction-groups/{groupId}/amount-changes`: `categoryId` opcional e `amount` passa a opcional, ao menos um dos dois
  (`422`). `amount` só em `FIXED`; `categoryId` em `FIXED` e `INSTALLMENT`; `VARIABLE` responde `422`. Declara `409` (fatura
  com pagamentos acima do total).
- `PATCH /transactions/{transactionId}`: vencimento que leve ocorrência mensal a um mês já ocupado responde `409`.
- Reajuste em lançamento sem ocorrências (encerrado antes do primeiro mês) responde `422`.
