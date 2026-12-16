# Data Model: V30

## transaction_groups

| Coluna | Tipo | Regra |
|---|---|---|
| `recurrence_frequency` | `VARCHAR(12) NOT NULL DEFAULT 'MONTHLY'` | `WEEKLY`, `BIWEEKLY`, `MONTHLY`, `QUARTERLY`, `SEMIANNUAL`, `ANNUAL`; diferente de `MONTHLY` só em `FIXED`; imutável |
| `generation_closed` | `BOOLEAN NOT NULL DEFAULT FALSE` | verdadeiro após excluir um fixo com pagas; nada mais é gerado |

## transactions

| Coluna | Tipo | Regra |
|---|---|---|
| `month_slot` | `DATE` | nula (semanal, quinzenal) ou igual a `reference_month` |

- Sai `uq_tx_group_reference (group_id, reference_month)`.
- Entra `uq_tx_group_month_slot (group_id, month_slot) DEFERRABLE INITIALLY DEFERRED`.
- Permanece `uq_tx_group_installment (group_id, installment_number)`.
- Dados existentes: `month_slot = reference_month`.

## Troca de categoria

Sem mudança de esquema: `transactions.category_id` já é por ocorrência e `transaction_groups.category_id` é o modelo usado pela
rotina nas próximas gerações.
