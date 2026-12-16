# Tasks: Metas que movimentam contas e aporte automático

**Input**: `specs/006-goal-auto-contribution/` (spec.md, plan.md, data-model.md, contracts/openapi-delta.md)
**Tests**: obrigatórios e **escritos antes do código** (Princípio IV): cada bloco de testes deve ser visto falhando.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode ser feita em paralelo (arquivos diferentes, sem dependência)
- **[Story]**: US1 aportar/resgatar, US2 bloqueios de exclusão de meta e conta, US3 excluir movimentação, US4 automático

Abreviações: `API` = `apps/api-server/src/main/java/com/jvtech/gefinc`; `TEST` = `apps/api-server/src/test/java/com/jvtech/gefinc`;
`UI` = `packages/ui-shared/src/lib`.

---

## Phase 1: Razão, aporte e resgate manual, fluxo de caixa, bloqueios (US1, US2)

### Testes (primeiro)

- [x] T001 [P] [US1] `TEST/goal/GoalLedgerMigrationV28IT.java` (padrão de `TransferMigrationV13IT`): semear em V27 aporte com
  transferência, resgate sem transferência, órfão e transferência futura; após V28 tudo `EXTERNAL`/`LEGACY`/`account_id` nulo,
  `transfer_id` intacto, restrições válidas, saldos, totais de meta e transferências idênticos; excluir uma dessas transferências
  e excluir a conta antes vinculada continuam funcionando (`SET NULL`); inserir `ACCOUNT` sem conta ou `EXTERNAL` com conta é
  rejeitado; `ck_gc_origin_funding`: `MANUAL`/`AUTOMATIC` com `EXTERNAL`, `INITIAL`/`LEGACY` com `ACCOUNT` e `AUTOMATIC` com
  `amount <= 0` são rejeitados
- [x] T002 [P] [US1] `TEST/goal/GoalLedgerBalanceIT.java`: aporte debita e resgate credita em `/balances` (total, PF/PJ, conta fora do
  Saldo Geral); diário de mês passado com aporte e resgate no mesmo dia; painel sem receita/despesa nova; contagem de consultas do
  saldo com a razão constante (precedente `TransferQueryCountIT`)
- [x] T048 [P] [US1] `TEST/goal/GoalCashflowIT.java`: `goalDeposits`/`goalWithdrawals` no mensal (mês passado, atual, filtro PF/PJ)
  sem alterar receitas, despesas e residual; saldos inicial e final corretos
- [x] T003 [P] [US1] `TEST/goal/GoalContributionApiIT.java`: `accountId` obrigatório (mensagem de atualização), data só hoje, conta
  cartão/crediário/inativa/alheia, `INSUFFICIENT_BALANCE` com `available`/`required`, pendências e datas futuras fora do saldo,
  resgate gera uma linha e nenhuma transferência, acima do total recusado, resgate do saldo inicial credita o destino,
  `externalAmount`, meta não ativa, saldo inicial `EXTERNAL`/`INITIAL`, reenvio com a mesma chave; **`externalAmount`**: saldo
  inicial 500, resgate de 500 (aviso 0), aporte novo de 300 da conta A: segue 0 e a tela não avisa; saldo inicial 500, aporte de
  300 da conta A: 500, e 200 depois de resgatar 300; **`settleDue` como primeira instrução**: receita pendente vencida hoje que
  só gera saldo suficiente depois do `settleDue`: o aporte manual é aceito (e é recusado se o `settleDue` viesse depois)
- [x] T005 [P] [US2] `TEST/goal/GoalDeletionIT.java`: `GOAL_HAS_BALANCE`; exclusão lógica some das listas e do painel sem mudar
  saldos; conta com movimentação responde `ACCOUNT_IN_USE` com `goalMovementCount`; exclusão do usuário continua em cascata; prazo
  no passado recusado ao criar e ao alterar, mantido quando não muda
- [x] T006 [P] [US1] `TEST/goal/GoalLedgerConcurrencyIT.java`: dois aportes simultâneos na mesma conta em metas diferentes; aporte
  contra exclusão da conta; sem deadlock com transferência comum; dois `DELETE` simultâneos do mesmo aporte (um só vale, o outro
  responde 404) e `DELETE` de aporte contra resgate da mesma meta, afirmando que o total da meta nunca fica negativo
- [x] T007 [P] [US1] `TEST/goal/GoalIsolationIT.java`: meta, conta e movimentação de outro usuário
- [x] T008 [US1] Atualizar `TEST/goal/GoalIT.java` (remover `linkedAccountId`/`transferAccountId`; status não muda ao atingir o alvo)

### Implementação

- [x] T009 [US1] `apps/api-server/src/main/resources/db/migration/V28__goal_ledger.sql` (colunas, preenchimento `EXTERNAL`/`LEGACY`,
  `deleted_at`, índices; sem DDL destrutivo)
- [x] T010 [US1] `API/goal/GoalContribution.java` (+ `GoalFunding`, `GoalContributionOrigin`; sem `transferId`),
  `GoalContributionRepository.java` (somas por conta, por dia, por mês, saldo inicial restante), `FinancialGoal.java` (`deletedAt`,
  sem `linkedAccountId`), `FinancialGoalRepository.java` (filtrar excluídas; `findForUpdate` com `deleted_at IS NULL`: meta
  excluída responde 404)
- [x] T011 [US1] `API/common/error/ErrorCode.java`: `INSUFFICIENT_BALANCE`, `GOAL_HAS_BALANCE` (ajustar `ErrorCodeTest`)
- [x] T012 [US1] `API/dashboard/BalanceService.java`: razão em `balancesAsOf` e `realized`; saldo de uma conta sem `settleDue`
- [x] T013 [US1] `API/goal/GoalLedger.java` (novo), `GoalService.java` (sem `TransferService`), `GoalDtos.java`,
  `GoalController.java`
- [x] T051 [US1] `API/dashboard/CashflowService.java`: campos de meta no mensal
- [x] T014 [US2] `API/goal/GoalService.java`: exclusão lógica, total zero, validação de prazo
- [x] T015 [US2] `API/account/AccountService.java` e `AccountDtos.java`: `goalMovementCount` em `usageOf` e `blocked`
- [x] T016 [US1] `packages/core-models/openapi/gefinc.openapi.yaml` (itens da fase), `npx nx run core-models:generate`,
  `src/lib/models.ts`

### Interface

- [x] T017 [US1] Testes em `UI/goals/goals-page.spec.ts` e `UI/accounts/account-usage.spec.ts`: sem conta no cadastro; conta
  obrigatória; sem data e sem "não movimentar"; sem indicador de transferência no histórico; aviso de saldo inicial no resgate,
  com atalho para o histórico; mensagem de saldo; meta com dinheiro não oferece exclusão sem resgate; sem conta cadastrada
- [x] T018 [US1] `UI/goals/goals-page.ts`, `UI/api/goals.api.ts`
- [x] T052 [US1] Teste em `UI/invoices/cashflow-page.spec.ts` e depois `UI/invoices/cashflow-page.ts`: "Guardado em metas" e
  "Resgatado de metas" no cartão e na tabela
- [x] T019 [P] [US2] `UI/accounts/account-usage.ts`

**Checkpoint**: aporte e resgate movimentam contas; nenhum saldo muda na atualização. A Phase 2 é **obrigatória na mesma release**
da Phase 1: o aviso do resgate oferece "excluir o registro" e não há edição, então a Phase 1 não sai sozinha.

---

## Phase 2: Exclusão de movimentação (US3)

### Testes (primeiro)

- [x] T020 [P] [US3] `TEST/goal/GoalContributionDeleteIT.java`: os exemplos da spec (500/400 recusado; aporte de 100 permitido);
  excluir resgate sem saldo no destino; conta já negativa recebe crédito; conta inativa; `EXTERNAL`, `INITIAL` e `LEGACY` (só o
  total é verificado, nenhuma conta nem transferência muda); aporte devolve à conta de origem mesmo com automático em outra conta;
  meta concluída e arquivada; meta excluída (404); idempotência; isolamento; **`settleDue` como primeira instrução**: excluir um
  resgate cujo destino só tem saldo suficiente depois de liquidar uma receita pendente vencida hoje é aceito; um dia passado pode
  ficar negativo retroativamente (a verificação usa só o saldo de hoje). Cada caso confere a soma "contas + metas"
- [x] T053 [US3] No mesmo IT, sequências do saldo inicial: (a) saldo inicial 500, resgate de 500 para D, aporte de 300 da conta A:
  `externalAmount` 0; excluir o saldo inicial é recusado (há 300, são necessários 500); excluir antes o resgate (D com saldo)
  libera; (b) aporte de 100 da conta A e resgate de 100 para D: excluir o aporte é recusado; excluir o resgate sem saldo em D é
  recusado

### Implementação

- [x] T023 [US3] `API/goal/GoalLedger.java` (remoção e verificações), `GoalController.java` (`DELETE` de movimentação)
- [x] T025 [US3] `API/idempotency/IdempotencyFilter.java`
- [x] T026 [US3] Contrato e `core-models` (itens da fase)
- [x] T027 [US3] Testes em `UI/goals/goals-page.spec.ts`; teste em `apps/mobile-app/src/app/offline/offline.interceptor.spec.ts`
  (`DELETE` de movimentação não entra na fila)
- [x] T028 [US3] `UI/goals/goals-page.ts` (excluir no histórico, com confirmação; também em meta concluída ou arquivada),
  `UI/api/goals.api.ts`

**Checkpoint**: depois da Phase 1; sai na mesma release dela (obrigatório).

---

## Phase 3: Aporte automático no backend (US4)

### Testes (primeiro)

- [x] T029 [P] [US4] `TEST/goal/GoalScheduleCalendarTest.java`: quatro frequências, dias 29 a 31, fevereiro bissexto e não bissexto,
  virada de ano, antes do início, próxima ocorrência
- [x] T030 [P] [US4] `TEST/goal/GoalScheduleMigrationV29IT.java`: restrições, `SET NULL` da conta, PK de execuções, cascata
- [x] T031 [P] [US4] `TEST/goal/GoalAutoContributionApiIT.java`: início hoje executa ao salvar; validações; cartão, crediário e
  conta inativa ou alheia recusados; versão; situação derivada; destino forçado do resgate (ativo, pausado, inativa, removida, sem
  automático); **remover** libera o destino e é permitido em meta concluída ou arquivada; `active=true` em meta não ativa recusado;
  concluir/arquivar desliga e reativar não religa; excluir meta remove a agenda; isolamento
- [x] T032 [P] [US4] `TEST/goal/GoalAutoContributionJobIT.java` com `MutableClock`: sem saldo e nova tentativa no mesmo dia; saldo
  depois de 23:05 não é usado; pulada na virada; sem acúmulo; acima do alvo; excluir aporte ou editar/recriar agenda não debita de
  novo; usuário suspenso ou com exclusão pendente (nada é gravado, nem liquidações de receita, porque `User.isActive()` é checado
  antes do `settleDue`); **`settleDue` como primeira instrução**: receita pendente vencida hoje que só gera saldo suficiente
  depois do `settleDue` permite o aporte automático; conta reativada; falha de uma meta não afeta as outras; duas execuções
  simultâneas debitam uma vez; **aporte manual e automático simultâneos na mesma conta** com saldo para um só; `PUT`/`DELETE` do
  automático concorrendo com o job

### Implementação

- [x] T033 [US4] `apps/api-server/src/main/resources/db/migration/V29__goal_auto_contribution.sql`
- [x] T034 [P] [US4] `API/goal/GoalScheduleCalendar.java`
- [x] T035 [US4] `API/goal/`: `GoalSchedule`, `GoalScheduleRun`, `GoalFrequency` e repositórios
- [x] T036 [US4] `API/goal/GoalAutoContributionService.java` (`PUT`/`DELETE` travam a meta) e `GoalAutoContributionJob.java`
- [x] T037 [US4] `GoalService.java`, `GoalController.java`, `GoalDtos.java`, `GoalLedger.java` (destino forçado, desligar ao
  concluir/arquivar, remover na exclusão)
- [x] T038 [US4] Contrato e `core-models` (itens da fase)

---

## Phase 4: Aporte automático na interface, web e app (US4)

### Testes (primeiro)

- [x] T039 [US4] `UI/goals/goals-page.spec.ts`: criar, editar, pausar e remover (ações distintas); remover em meta concluída;
  ligar indisponível em meta não ativa; avisos de sem saldo, conta inativa e removida; destino fixo no resgate; sem conexão; cópia
  local sem `autoContribution`
- [x] T040 [P] [US4] `apps/mobile-app/src/app/offline/offline.interceptor.spec.ts`: `PUT`/`DELETE` do automático não entram na fila

### Implementação

- [x] T041 [US4] `UI/api/goals.api.ts` e `UI/goals/goals-page.ts` (seção do automático e avisos com ícone e texto)
- [ ] T042 [US4] Conferir a tela no web e no app (largura de celular, teclado, leitor de tela)

---

## Phase 5: Aviso de aporte pulado e pausa com conta inativa (US4)

Depende das Phases 3 e 4. Sem notificação push.

- [x] T054 [US4] Testes primeiro: `TEST/goal/GoalSkippedContributionIT.java` (resumo, permanência, descarte, validação,
  isolamento, job não sobrescreve), pausa com conta inativa em `GoalAutoContributionApiIT` e `dismissed_at` no IT da V29
- [x] T055 [US4] Backend: coluna `dismissed_at` na V29, `skippedContributions` em `GET /goals`,
  `POST /goals/{goalId}/skipped-contributions/dismiss` e pausa com a conta inativa
- [x] T056 [P] Fronteira do administrador cobre `goal` e `budget` (`AdminModuleBoundaryTest`, `AdminIsolationIT`)
- [x] T057 [US4] Interface: toast no painel do mês, aviso descartável na tela de Metas e pausa com a conta inativa
- [x] T058 [US4] Isolamento do job com agendas de dois usuários (`GoalAutoContributionJobIT`), exigido pela exceção do
  aporte automático no Princípio III (constituição 1.5.0)

---

## Fechamento (em cada release)

- [ ] T043 `npx nx test api-server` e `npx nx lint api-server`
- [x] T044 `npx nx run-many -t test lint -p core-models ui-shared mobile-app web-app`
- [ ] T045 `npx nx run-many -t build -p web-app mobile-app`
- [x] T046 [P] `README.md`: comportamento de metas (aporte e resgate movimentam contas, sem transferência), saldo e aporte
  automático. Implantação: backup do banco antes (boa prática); parar a instância anterior; reverter a versão da API depois da V28
  exige restaurar o backup (`funding` e `origin` são `NOT NULL` sem padrão)
- [x] T047 Emenda à constituição (plan.md, Pendências, item 1): submeter ao dono do produto e, se aprovada, aplicar no PR da
  primeira release. Sem aprovação, registrar a pendência no PR. **Aplicada** (1.5.0)

## Dependencies

- Phase 1 → Phase 2 → Phase 3 → Phase 4. As Phases 1 e 2 saem **obrigatoriamente juntas** (mesma release); as Phases 3 e 4
  podem sair depois.
- Dentro de cada fase: testes, migração, domínio, serviço, contrato, interface.
- T051 depende de T010 e T012.
