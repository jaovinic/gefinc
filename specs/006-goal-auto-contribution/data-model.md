# Data Model: Metas que movimentam contas e aporte automático

Migrações novas `V28__goal_ledger.sql` e `V29__goal_auto_contribution.sql`. Nenhuma migração anterior é editada. Lançamentos,
faturas, categorias e usuários não mudam.

## `financial_goals` (alterada, V28)

| Coluna | Tipo | Regras |
|---|---|---|
| `deleted_at` | `TIMESTAMPTZ` anulável | exclusão lógica; preenchida = meta invisível em listas, painel e operações |

`linked_account_id` (V27) permanece na tabela, sem leitura nem escrita pela aplicação (a entidade deixa de mapeá-la). Não é usada na
conversão: pode ter sido trocada depois do aporte.

## `goal_contributions` (alterada, V28): a razão

| Coluna | Tipo | Regras |
|---|---|---|
| `funding` | `VARCHAR(10) NOT NULL` | `CHECK IN ('ACCOUNT','EXTERNAL')` |
| `account_id` | `BIGINT` anulável | `(account_id, user_id) → accounts (id, user_id)`, **sem cascata** |
| `origin` | `VARCHAR(10) NOT NULL` | `CHECK IN ('MANUAL','AUTOMATIC','INITIAL','LEGACY')` |

| `funding` | Quando | `account_id` | Efeito no saldo |
|---|---|---|---|
| `ACCOUNT` | movimentações novas e antigas convertidas | conta debitada (aporte) ou creditada (resgate); na antiga, a de reserva | **sim**: `saldo -= amount` |
| `EXTERNAL` | saldo inicial e antigas não convertidas | `NULL` | não |

`transfer_id` (V27) só existe em linhas `LEGACY`, convertidas ou não, e sustenta a regra "excluir um lado exclui o outro".

Restrições:

- `ck_gc_funding_account`: `(funding = 'EXTERNAL') = (account_id IS NULL)`.
- `ck_gc_transfer_legacy`: `transfer_id IS NULL OR origin = 'LEGACY'`.
- `uq_gc_transfer`: índice único parcial em `transfer_id WHERE transfer_id IS NOT NULL` (cada aporte criou a própria transferência).
- `ix_gc_user_account_date`: `(user_id, account_id, contribution_date) WHERE account_id IS NOT NULL`.
- `uq_gc_id_user`: `UNIQUE (id, user_id)` (criada na V29, alvo da FK das execuções).

`amount` mantém `ck_gc_amount` (`<> 0`).

### V28: preenchimento (colunas anuláveis, `UPDATE`, `NOT NULL` e restrições)

Todas as linhas existentes: `funding = 'EXTERNAL'`, `account_id = NULL`, `origin = 'LEGACY'`. `transfer_id` não é tocado.
A V28 sozinha **não muda saldo**; a passagem para a meta é a conversão abaixo, feita em Java.

## `data_conversions` (nova, V28)

| Coluna | Tipo | Regras |
|---|---|---|
| `name` | `VARCHAR(60)` | **PK** |
| `executed_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |

Tabela técnica, sem dado de usuário: marca conversões de dados já executadas. Linha usada: `goal-legacy-transfers`.

## Conversão dos aportes antigos (uma vez, no arranque da API)

Uma única transação para todos os usuários:

1. `INSERT` da marca com `ON CONFLICT DO NOTHING`. Zero linhas inseridas: nada a fazer. Num banco novo (inclusive o de teste) a
   marca é gravada na primeira subida da aplicação, antes de qualquer dado existir: um teste que semeia depois da subida precisa
   apagar a marca e chamar o método da conversão diretamente.
2. Para cada usuário com linhas `LEGACY` com `transfer_id` (por id): `BalanceService.balances(userId)` (liquida receitas vencidas e
   devolve o saldo realizado hoje de cada conta, a mesma regra da tela). `disponível[c] = max(0, saldo[c])`.
3. Para cada meta desse usuário, por `(created_at, id)`: `teto` = total atual da meta (todas as linhas, inclusive sem
   transferência).
4. Para cada conta de reserva `P` da meta, por id crescente. O grupo são as linhas com transferência cuja ponta de reserva é `P`
   (`to_account_id` se `amount > 0`, senão `from_account_id`, valores **atuais** da transferência):
   - entram os resgates do grupo **com data até hoje**; resgate com data futura nunca é convertido (fica `EXTERNAL`, com
     `transfer_id` intacto), mas continua contado no `teto`, que é o total da meta com todas as linhas. Sem isso, aporte e resgate
     convertidos com datas diferentes tirariam da visão, até a data do resgate, um dinheiro que a meta já não tem;
   - os aportes são percorridos por `(contribution_date, id)` e cada um entra **inteiro** se, somado ao que já entrou, o líquido
     não passar de `teto` e a parte com data até hoje não passar de `disponível[P]`; o que não couber é pulado;
   - se o líquido final (total ou a parte até hoje) ficar negativo, **nada** do grupo é convertido;
   - senão as linhas escolhidas viram `ACCOUNT` com `account_id = P`; `teto -= líquido`; `disponível[P] -= líquido até hoje`.

Consequências: nenhum total de meta muda; `P` cai exatamente o líquido até hoje; aporte com data futura não exige saldo (a razão e
a transferência se anulam na data); a parte externa de cada meta começa em geral maior ou igual a zero (`Σ convertido <= total`). Exceção rara: resgate com data
anterior ao aporte que ele consumiria; então `E` fica negativa e `externalAmount` mostra 0.
Contas inativas e metas concluídas ou arquivadas também são convertidas (**Pendência de produto**, ver spec).

Exemplos com `disponível = 300`: aporte único de 500 não entra; aportes 200 e 300 convertem o de 200; aporte 500 com resgate 200
converte os dois (líquido 300). Aporte antigo de 500 (passado) com resgate antigo de 500 por transferência `P` para `A` com data
futura: total e `teto` são 0, o resgate futuro não é convertido e o aporte de 500 excede o `teto`, então nada converte (nenhum
dinheiro some da visão até a data). Aporte com data futura continua convertendo (a razão e a transferência se anulam na data).

Vale o valor e a data da **movimentação** (o que está na meta), mesmo que a transferência tenha sido editada depois.

Reversão de emergência: voltar as linhas `LEGACY` para `EXTERNAL` e `account_id = NULL` devolve os saldos ao estado anterior
**somente se feita antes de qualquer operação nova** (aporte, resgate, exclusão ou automático). Depois disso ela cria dinheiro: os
resgates novos já creditaram contas e os aportes novos já debitaram, e o `LEGACY` deixaria de ser a única linha a desfazer. Depois
de qualquer operação nova, o caminho é restaurar o backup.

Reverter a **versão da API** depois da V28 também exige restaurar o backup do banco: `funding` e `origin` são `NOT NULL` sem valor
padrão e a versão anterior não as grava. Falha da conversão que impede a subida da API é troca aceita (nunca atender com dado
convertido pela metade), sem escape por usuário.

## Saldo por conta (derivado, sem coluna nova)

`saldo = (fórmula atual) − Σ goal_contributions.amount (funding='ACCOUNT', account_id = conta, contribution_date <= data)`

Aporte (`amount > 0`) debita; resgate (`amount < 0`) credita. A soma **inclui** metas excluídas logicamente.

## Total e partes de uma meta

- `total` = soma de todas as movimentações (nunca negativo).
- Partes por **ordem cronológica** `(contribution_date, id)`, com dois montantes, `conta` (`C`) e `externa` (`E`), ambos começando
  em 0. Para cada linha, em ordem:
  - `amount > 0` e `ACCOUNT` (aporte novo ou antigo convertido): `C += amount`;
  - `amount > 0` e `EXTERNAL` (saldo inicial, antigo não convertido): `E += amount`;
  - `amount < 0` (resgate, de qualquer `funding`): consome `C` primeiro, até zerá-la, e o que sobrar sai de `E`. `E` pode ficar
    negativa quando não há com que cobrir o resgate; `C` nunca fica negativa.
  Assim `C + E = total`, `C >= 0` e `E <= total`. O resgate é sempre uma linha `ACCOUNT` no destino, mesmo quando o dinheiro da
  meta era externo (D4), mas a parte externa **baixa** quando ele a consome.
- `externalAmount` (exposto na API) = `max(0, E)` ao fim da ordem: o que ainda nunca saiu de conta. É o aviso da tela de resgate.
  Sequência: saldo inicial 500, resgate de 500 (`E = 0`), aporte novo de 300 da conta A: `E = 0` e sem aviso, porque os 300 saíram
  da conta A.

Resgate: exige `valor <= total` e grava **uma** linha `ACCOUNT`, `amount < 0`, `account_id` = destino. Não verifica saldo.

## Exclusão de uma movimentação

Recusada (`INSUFFICIENT_BALANCE`) se qualquer condição falhar, com `v` = `amount` da linha:

1. `total − v >= min(0, total)`;
2. linha `EXTERNAL`: `E_sem >= min(0, E)`, com `E` a parte externa acima (cronológica) e `E_sem` a mesma conta refeita **sem a
   linha**. Como o resgate consumiu primeiro a parte de conta e depois a externa, apagar o saldo inicial de um valor já resgatado
   deixa `E_sem` negativa e é recusado, mesmo que um aporte novo tenha reabastecido o total da meta;
3. para cada conta, `delta` = reversão da razão (`+v` na `account_id`, se `contribution_date <= hoje`) mais remoção da
   transferência ligada, com contas, valor e data **atuais** dela e só se `transfer_date <= hoje` (`+valor` na origem, `−valor` no
   destino). Somente quando `delta < 0`: `saldo realizado da conta >= −delta`.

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
Índice parcial `(start_date) WHERE active AND account_id IS NOT NULL` para o job. Removida fisicamente ao remover o automático ou ao
excluir a meta.

### Situação (derivada, não gravada)

| Situação | Condição (nesta precedência) |
|---|---|
| `ACCOUNT_REMOVED` | `account_id` nulo |
| `ACCOUNT_INACTIVE` | conta inativa |
| `PAUSED` | `active = false` |
| `ACTIVE` | demais |

Reativar a conta devolve a situação a `ACTIVE` sem nenhuma escrita.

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

**PK `(goal_id, occurrence_date)`.** A FK aponta para a meta, não para a agenda: remover e recriar o automático no mesmo dia não
permite novo débito. `INSUFFICIENT_BALANCE` pode virar `EXECUTED` numa tentativa posterior do mesmo dia; `EXECUTED` é final, mesmo
com o aporte excluído (`contribution_id` nulo).

## `AccountUsage` (campo aditivo)

`goalMovementCount` (`long`): movimentações de meta com a conta em `account_id`. `canDelete` exige zero. A agenda não conta (a
exclusão da conta a deixa sem conta).

## Exclusão do usuário

As tabelas novas e as alteradas caem por cascata de `users`. As FKs sem cascata para `accounts` são verificadas no fim do comando,
como já ocorre em `account_transfers`; há teste.
