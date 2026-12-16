# Contratos: alterações na API (feature 006)

Aplicadas em `packages/core-models/openapi/gefinc.openapi.yaml`, com `src/generated/api.ts` regenerado
(`npx nx run core-models:generate`) e tipos exportados em `packages/core-models/src/lib/models.ts`.

## Caminhos

| Operação | Mudança | Respostas |
|---|---|---|
| `POST /goals` | sem `linkedAccountId` (se vier de cliente antigo, é ignorado); `initialAmount` é o único valor sem conta; `targetDate` anterior a hoje: erro no campo | `201`, `422` |
| `PATCH /goals/{goalId}` | sem `linkedAccountId`/`clearLinkedAccount` (ignorados); `targetDate` **alterado** para antes de hoje: erro; `status` `COMPLETED`/`ARCHIVED` desliga o automático | `200`, `404`, `409 STALE_VERSION`, `422` |
| `DELETE /goals/{goalId}` | exclusão lógica; exige total zero | `204`, `404`, `409 GOAL_HAS_BALANCE` |
| `POST /goals/{goalId}/contributions` | `accountId` obrigatório; `contributionDate` opcional e, se vier, igual a hoje; `transferAccountId` removido (se vier de cliente antigo, é ignorado); nunca cria transferência; uma movimentação por requisição | `201`, `404`, `409 INSUFFICIENT_BALANCE` (só aporte), `422 ACCOUNT_INACTIVE` (e demais `422`) |
| `DELETE /goals/{goalId}/contributions/{contributionId}` | **novo**; desfaz a movimentação (devolve o aporte à conta de origem; um resgate é debitado da conta de destino), em qualquer status da meta | `204`, `404`, `409 INSUFFICIENT_BALANCE` |
| `PUT /goals/{goalId}/auto-contribution` | **novo**; cria ou substitui; executa na hora se hoje for ocorrência; `active=true` em meta não ativa é recusado; com a conta inativa só `active=false` na mesma conta é aceito (pausar) | `200 Goal`, `404`, `409 STALE_VERSION`, `422 ACCOUNT_INACTIVE` (e demais `422`) |
| `DELETE /goals/{goalId}/auto-contribution` | **novo**; remove a agenda, em qualquer status da meta | `204`, `404` |
| `GET /goals` | acrescenta `skippedContributions` (um item por meta com dia pulado e não descartado), sem depender do filtro `status` | `200` |
| `POST /goals/{goalId}/skipped-contributions/dismiss` | **novo**; descarta o aviso até `through`, inclusive; idempotente, em qualquer status, com ou sem agenda; sem `Idempotency-Key` e fora da fila offline | `204`, `404`, `422` |
| `DELETE /accounts/{id}` | recusa conta que já movimentou meta | `409 ACCOUNT_IN_USE` |
| `GET /cashflow` | cada mês acrescenta `goalDeposits` e `goalWithdrawals` | `200` |

`Idempotency-Key`: passa a valer também para `DELETE /goals/{goalId}/contributions/{contributionId}` (o `POST` já aceita).

## Schemas

```yaml
GoalContributionInput:
  required: [amount, accountId]
  amount: Money            # > 0 aporte, < 0 resgate
  accountId: int64         # CHECKING ou CASH, ativa
  contributionDate?: date  # só hoje
  note?: string(<=120)

GoalContribution:          # acrescenta; remove transferId (a meta não se liga a transferências)
  accountId?: int64        # ausente em EXTERNAL
  accountName?: string
  funding: ACCOUNT | EXTERNAL
  origin: MANUAL | AUTOMATIC | INITIAL | LEGACY   # LEGACY: linha anterior à V28 (só teste ou desenvolvimento)

GoalAutoContributionInput:
  required: [accountId, amount, frequency, startDate, active]
  accountId: int64         # CHECKING ou CASH, ativa (inativa só para pausar a mesma conta)
  amount: Money            # > 0
  frequency: DAILY | WEEKLY | BIWEEKLY | MONTHLY
  startDate: date          # hoje ou futura; a já gravada pode ser reenviada sem mudança
  active: boolean
  version?: int64          # obrigatório quando já existe

GoalAutoContribution:
  accountId?: int64
  accountName?: string
  amount: Money
  frequency: DAILY | WEEKLY | BIWEEKLY | MONTHLY
  startDate: date
  active: boolean
  status: ACTIVE | PAUSED | ACCOUNT_INACTIVE | ACCOUNT_REMOVED
  nextOccurrence?: date    # ausente quando status != ACTIVE
  lastRun?: { date: date, result: EXECUTED | INSUFFICIENT_BALANCE }
  version: int64

Goal:
  autoContribution?: GoalAutoContribution
  externalAmount: Money    # saldo inicial ainda não resgatado: max(0, Σ EXTERNAL positivas + Σ resgates); aviso no resgate; pode ser 0
  # removidos: linkedAccountId, linkedAccountName, linkedAccountIncludeInBalance

GoalsSummary:
  skippedContributions?: GoalSkippedContribution[]   # ausente em cópias locais antigas

GoalSkippedContribution:
  goalId: int64
  goalName: string
  count: int               # >= 1
  lastDate: date           # o dia pulado mais recente ainda não descartado

GoalSkippedDismissInput:
  through: date            # obrigatório: o lastDate que a pessoa viu

CashflowMonth:
  goalDeposits: Money      # guardado em metas no mês (saída); >= 0
  goalWithdrawals: Money   # resgatado de metas no mês (entrada); >= 0

AccountUsage:
  goalMovementCount?: int64   # InUseProblem também
```

## Erros novos (`Problem.code`)

| Código | HTTP | Uso | Campos extras |
|---|---|---|---|
| `INSUFFICIENT_BALANCE` | 409 | aporte, ou exclusão que deixaria negativa a conta debitada (resgate) ou o total da meta | `subject` (`ACCOUNT`/`GOAL`), `accountId?`, `available`, `required` |
| `GOAL_HAS_BALANCE` | 409 | excluir meta com dinheiro | `currentAmount` |

`detail` traz o texto pronto, por exemplo: "Saldo insuficiente na conta Banco: há R$ 100,00 e são necessários R$ 400,00."

## Resgate

- Destino obrigatório quando há automático com conta ativa: outro `accountId` responde `422` no campo `accountId`, citando a conta.
- Total acima do acumulado: `422` no campo `amount` (como hoje).
- Não há verificação de saldo: o destino só recebe.

## Compatibilidade

Cliente antigo sem `accountId` recebe `422` no campo `accountId` com a mensagem "Escolha a conta. Se o aplicativo não mostrar essa
opção, atualize-o." A tela atual leva mensagem de campo desconhecido ao alerta geral (`fieldFeedback`, em `goals/field-feedback.ts`). Demais
campos removidos são ignorados pelo servidor. Os endpoints e schemas de transferências não mudam.
`GET /balances` passa a descontar aportes. Os campos novos de `CashflowMonth` são
aditivos.
