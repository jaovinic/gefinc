# Data Model: Metas que movimentam contas e aporte automático

Migrações novas `V28__goal_ledger.sql` e `V29__goal_auto_contribution.sql`. Nenhuma migração anterior é editada. Lançamentos,
faturas, categorias e usuários não mudam.

## `financial_goals` (alterada, V28)

| Coluna | Tipo | Regras |
|---|---|---|
| `deleted_at` | `TIMESTAMPTZ` anulável | exclusão lógica; preenchida = meta invisível em listas, painel e operações |

`linked_account_id` (V27) **permanece na tabela**, sem leitura nem escrita pela aplicação (a entidade deixa de mapeá-la), com a
FK e o índice atuais. Ver "Colunas antigas mantidas" abaixo.

## `goal_contributions` (alterada, V28): a razão

| Coluna | Tipo | Regras |
|---|---|---|
| `funding` | `VARCHAR(10) NOT NULL` | `CHECK IN ('ACCOUNT','EXTERNAL')` |
| `account_id` | `BIGINT` anulável | `(account_id, user_id) → accounts (id, user_id)`, **sem cascata** |
| `origin` | `VARCHAR(10) NOT NULL` | `CHECK IN ('MANUAL','AUTOMATIC','INITIAL','LEGACY')` |

| `funding` | Quando | `account_id` | Efeito no saldo |
|---|---|---|---|
| `ACCOUNT` | aporte e resgate novos (manual ou automático) | conta debitada (aporte) ou creditada (resgate) | **sim**: `saldo -= amount` |
| `EXTERNAL` | saldo inicial (`INITIAL`) e linhas preexistentes (`LEGACY`) | `NULL` | não |

Restrições e índices:

- `ck_gc_funding_account`: `(funding = 'EXTERNAL') = (account_id IS NULL)`.
- `ck_gc_origin_funding`: liga `origin` a `funding`: `origin IN ('MANUAL','AUTOMATIC')` ⇒ `funding = 'ACCOUNT'`;
  `origin IN ('INITIAL','LEGACY')` ⇒ `funding = 'EXTERNAL'`; e `origin = 'AUTOMATIC'` ⇒ `amount > 0` (o automático só aporta).
- `ix_gc_user_account_date`: `(user_id, account_id, contribution_date) WHERE funding = 'ACCOUNT'`.
- `uq_gc_id_user`: `UNIQUE (id, user_id)` (criada na V29, alvo da FK das execuções).

`amount` mantém `ck_gc_amount` (`<> 0`).

### V28: preenchimento (colunas anuláveis, `UPDATE`, `NOT NULL` e restrições)

Todas as linhas existentes (só podem ser dados de teste ou desenvolvimento, porque ninguém usou metas): `funding = 'EXTERNAL'`,
`account_id = NULL`, `origin = 'LEGACY'`. Nenhuma linha vira `ACCOUNT`; por isso a V28 **não muda saldo de conta nem total de
meta**, e não toca em nenhuma transferência. Não há conversão em Java, marca de execução nem tabela técnica.

### Colunas antigas mantidas (decisão)

`goal_contributions.transfer_id` e `financial_goals.linked_account_id` **ficam na tabela**, sem uso. Motivos:

- Nenhum DDL destrutivo: a V28 só acrescenta colunas e preenche; apagar coluna é irreversível sem restaurar o backup.
- Nenhuma das duas bloqueia nada: a FK `fk_gc_transfer` usa `ON DELETE SET NULL (transfer_id)` e a `fk_fg_linked_account` usa
  `ON DELETE SET NULL (linked_account_id)`, então excluir uma transferência ou uma conta antiga continua funcionando. O
  Hibernate com `ddl-auto: validate` ignora colunas que a entidade não mapeia.
- Linhas de teste preexistentes com `transfer_id` simplesmente deixam de ter significado: a transferência fica independente.

Contrapartida: duas colunas mortas (e o índice `ix_fg_user_linked_account`), removíveis por migração futura quando o dono do
repositório quiser. Nenhuma restrição nova envolve `transfer_id`.

## Saldo por conta (derivado, sem coluna nova)

`saldo = (fórmula atual) − Σ goal_contributions.amount (funding='ACCOUNT', account_id = conta, contribution_date <= data)`

Aporte (`amount > 0`) debita; resgate (`amount < 0`) credita. A soma **inclui** metas excluídas logicamente. Como aporte e resgate
são sempre de hoje, nunca há linha `ACCOUNT` com data futura.

## Total e saldo inicial restante de uma meta

- `total` = soma de todas as movimentações (nunca negativo).
- `externalAmount` (exposto na API, aviso da tela de resgate) = `max(0, Σ linhas EXTERNAL com amount > 0 + Σ linhas com amount < 0)`:
  o saldo inicial (e anotações preexistentes) ainda não consumido por resgates. Os resgates consomem **primeiro** o saldo inicial.
  É uma fórmula sem ordem e sem estado: recalculada a cada leitura. Como `Σ EXTERNAL positivas + Σ negativas <= total`, nunca excede
  o total da meta.
  - saldo inicial 500, resgate de 500, aporte novo de 300 da conta A: `externalAmount = 0`, sem aviso;
  - saldo inicial 500, aporte de 300 da conta A: `externalAmount = 500`; depois de resgatar 300: `200`;
  - excluir o resgate devolve o valor ao `externalAmount`.

A exclusão só precisa do total da meta e do saldo da conta; o aviso é só informativo.

Resgate: exige `valor <= total` e grava **uma** linha `ACCOUNT`, `amount < 0`, `account_id` = destino, datada de hoje. Não verifica saldo.
Mesmo quando o dinheiro da meta é o saldo inicial, o dinheiro **entra** na conta (D2).

## Exclusão de uma movimentação

Recusada (`INSUFFICIENT_BALANCE`) se qualquer condição falhar, com `v` = `amount` da linha:

1. `total − v >= 0` (só pode falhar ao excluir um aporte ou o saldo inicial); `subject = GOAL`;
2. só para resgate `ACCOUNT` (que debita a conta ao ser desfeito): saldo realizado da conta `>= −v`; `subject = ACCOUNT`.

Excluir um aporte `ACCOUNT` credita a conta de origem: não verifica saldo. Linhas `EXTERNAL` (saldo inicial ou anotação
preexistente) verificam só o item 1 e não mexem em conta.

## `goal_schedules` (nova, V29)

| Coluna | Tipo | Regras |
|---|---|---|
| `goal_id` | `BIGINT` | **PK** (um automático por meta); `(goal_id, user_id) → financial_goals (id, user_id)` cascata |
| `user_id` | `BIGINT NOT NULL` | `REFERENCES users (id) ON DELETE CASCADE` |
| `account_id` | `BIGINT` anulável | `(account_id, user_id) → accounts (id, user_id) ON DELETE SET NULL (account_id)` |
| `amount` | `NUMERIC(19,2) NOT NULL` | `CHECK (amount > 0)` |
| `frequency` | `VARCHAR(10) NOT NULL` | `CHECK IN ('DAILY','WEEKLY','BIWEEKLY','MONTHLY')` |
| `start_date` | `DATE NOT NULL` | |
| `active` | `BOOLEAN NOT NULL DEFAULT TRUE` | ligado pelo usuário |
| `version` | `BIGINT NOT NULL DEFAULT 0` | `@Version` |
| `created_at`, `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |

A conta precisa ser bancária ou dinheiro (`Account.holdsBalance`) e ativa: validada no `PUT` e revalidada em cada execução.
A exceção é o `PUT` com `active=false` que mantém a conta já gravada, aceito com ela inativa (pausar).
Índice parcial `ix_gs_due (start_date) WHERE active AND account_id IS NOT NULL` para o job e índice por dono
`ix_gs_user_account (user_id, account_id)` (princípio V; serve também ao `SET NULL` da conta). Removida fisicamente ao remover o
automático ou ao excluir a meta.

### Situação (derivada, não gravada)

| Situação | Condição (nesta precedência) |
|---|---|
| `ACCOUNT_REMOVED` | `account_id` nulo |
| `ACCOUNT_INACTIVE` | conta inativa |
| `PAUSED` | `active = false` |
| `ACTIVE` | demais |

Reativar a conta devolve a situação a `ACTIVE`, ou a `PAUSED` se o automático foi pausado, sem nenhuma escrita.

### Ocorrências (função pura de `start_date`, `frequency` e data `d >= start_date`)

- `DAILY`: todo dia.
- `WEEKLY`: `dias(start, d) % 7 = 0`.
- `BIWEEKLY`: `dias(start, d) % 15 = 0`.
- `MONTHLY`: `d.dia = min(start.dia, último dia do mês de d)`.

## `goal_schedule_runs` (nova, V29)

| Coluna | Tipo | Regras |
|---|---|---|
| `goal_id` | `BIGINT NOT NULL` | `(goal_id, user_id) → financial_goals (id, user_id)` cascata |
| `user_id` | `BIGINT NOT NULL` | `REFERENCES users (id) ON DELETE CASCADE` |
| `occurrence_date` | `DATE NOT NULL` | |
| `result` | `VARCHAR(24) NOT NULL` | `CHECK IN ('EXECUTED','INSUFFICIENT_BALANCE')` |
| `contribution_id` | `BIGINT` anulável | `(contribution_id, user_id) → goal_contributions (id, user_id) ON DELETE SET NULL (contribution_id)` |
| `updated_at` | `TIMESTAMPTZ NOT NULL` | |
| `dismissed_at` | `TIMESTAMPTZ` anulável | descarte do aviso do dia pulado; só o descarte escreve (o job não o sobrescreve) |

Índices por dono: `ix_gsr_user_goal_date (user_id, goal_id, occurrence_date)` e `ix_gsr_user_contribution (user_id,
contribution_id) WHERE contribution_id IS NOT NULL` (princípio V; o segundo serve ao `SET NULL` da movimentação).

**PK `(goal_id, occurrence_date)`.** A FK aponta para a meta, não para a agenda: remover e recriar o automático no mesmo dia não
permite novo débito. `INSUFFICIENT_BALANCE` pode virar `EXECUTED` numa tentativa posterior do mesmo dia; `EXECUTED` é final, mesmo
com o aporte excluído (`contribution_id` nulo).

### Aviso de ocorrência pulada (derivado)

Por meta não excluída: execuções `INSUFFICIENT_BALANCE` com `occurrence_date` anterior a hoje (`America/Sao_Paulo`) e
`dismissed_at` nulo, resumidas em quantidade e último dia. Não depende da agenda, do status da meta nem de aportes
posteriores. O descarte marca essas execuções até a data informada, inclusive, sem alcançar hoje ou depois.

## `AccountUsage` (campo aditivo)

`goalMovementCount` (`long`): movimentações de meta com a conta em `account_id`. `canDelete` exige zero. A agenda não conta (a
exclusão da conta a deixa sem conta).

## Exclusão do usuário

As tabelas novas e as alteradas caem por cascata de `users`. As FKs sem cascata para `accounts` são verificadas no fim do comando,
como já ocorre em `account_transfers`; há teste.
