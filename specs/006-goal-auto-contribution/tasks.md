# Tasks: Metas que movimentam contas e aporte automático

**Input**: `specs/006-goal-auto-contribution/` (spec.md, plan.md, data-model.md, contracts/openapi-delta.md)
**Tests**: obrigatórios e **escritos antes do código** (Princípio IV): cada bloco de testes deve ser visto falhando.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode ser feita em paralelo (arquivos diferentes, sem dependência)
- **[Story]**: US1 aportar/resgatar, US2 aportes antigos, US3 bloqueios de exclusão, US4 excluir movimentação, US5 automático

Abreviações: `API` = `apps/api-server/src/main/java/com/jvtech/gefinc`; `TEST` = `apps/api-server/src/test/java/com/jvtech/gefinc`;
`UI` = `packages/ui-shared/src/lib`.

---

## Phase 1: Razão, conversão dos antigos, aporte e resgate manual, fluxo de caixa, bloqueios (US1, US2, US3)

### Testes (primeiro)

- [ ] T001 [P] [US2] `TEST/goal/GoalLedgerMigrationV28IT.java` (padrão de `TransferMigrationV13IT`): semear em V27 aporte com
  transferência, resgate com transferência, sem transferência, órfão e transferência futura; após V28 tudo `EXTERNAL`/`LEGACY`,
  `transfer_id` intacto, restrições e saldos idênticos; `data_conversions` vazia
- [ ] T002 [P] [US1] `TEST/goal/GoalLedgerBalanceIT.java`: aporte debita e resgate credita em `/balances` (total, PF/PJ, conta fora do
  Saldo Geral); diário de mês passado com aporte e resgate no mesmo dia; painel sem receita/despesa nova
- [ ] T048 [P] [US1] `TEST/goal/GoalCashflowIT.java`: `goalDeposits`/`goalWithdrawals` no mensal (mês passado, atual, filtro PF/PJ)
  sem alterar receitas, despesas e residual; saldos inicial e final corretos; par futuro (transferência e razão) na projeção mensal
  e diária, inclusive com só uma das contas no Saldo Geral
- [ ] T003 [P] [US1] `TEST/goal/GoalContributionApiIT.java`: `accountId` obrigatório (mensagem de atualização), data só hoje, conta
  cartão/crediário/inativa/alheia, `INSUFFICIENT_BALANCE` com `available`/`required`, pendências e datas futuras fora do saldo,
  resgate gera uma linha, acima do total recusado, resgate de valor externo credita o destino, `externalAmount`, meta não ativa,
  saldo inicial `EXTERNAL`/`INITIAL`, reenvio com a mesma chave; **`externalAmount` cronológico**: saldo inicial 500, resgate de
  500 (aviso 0), aporte novo de 300 da conta A: `externalAmount` segue 0 e a tela não avisa valor externo; com aporte de 500, a
  exclusão do saldo inicial é recusada
- [ ] T004 [P] [US2] `TEST/goal/GoalLegacyConversionIT.java`: os cenários 1 a 11 da User Story 2; receita vencida liquidada conta no
  saldo; cartão e fatura contam como na tela; transferência editada (valor, data, conta); conta já negativa; várias reservas numa
  meta; **dois usuários isolados (exerce o carregamento das entidades depois de cada `balances(userId)`, que desanexa tudo)**;
  segunda execução não muda nada; falha no meio desfaz tudo e não grava a marca; **resgate com data futura**: aporte antigo de
  500 (passado) e resgate antigo de 500 por transferência `P` para `A` com data futura: nada converte (teto 0), `P` e `A` iguais e
  Saldo Geral igual até a data; com teto maior, o resgate futuro continua externo e aporte futuro continua convertendo. O teste
  semeia depois da subida do contexto: apaga a marca em `data_conversions` e chama o método da conversão diretamente (a marca já
  foi gravada na primeira subida, num banco vazio)
- [ ] T049 [US2] `TEST/goal/GoalLegacyConversionStartupIT.java`: banco semeado em V27 **antes** de o contexto subir (Flyway até a
  V27, semeadura, depois a aplicação, como `TransferMigrationV13IT`); a primeira requisição e o primeiro job já veem os saldos
  convertidos. É o único teste que depende da conversão no arranque; os demais chamam o método diretamente
- [ ] T005 [P] [US3] `TEST/goal/GoalDeletionIT.java`: `GOAL_HAS_BALANCE`; exclusão lógica some das listas e do painel sem mudar
  saldos; conta com movimentação responde `ACCOUNT_IN_USE` com `goalMovementCount`; exclusão do usuário continua em cascata; prazo
  no passado recusado ao criar e ao alterar, mantido quando não muda
- [ ] T006 [P] [US1] `TEST/goal/GoalLedgerConcurrencyIT.java`: dois aportes simultâneos na mesma conta em metas diferentes; aporte
  contra exclusão da conta; sem deadlock com transferência
- [ ] T007 [P] [US1] `TEST/goal/GoalIsolationIT.java`: meta, conta e movimentação de outro usuário
- [ ] T008 [US1] Atualizar `TEST/goal/GoalIT.java` (remover `linkedAccountId`/`transferAccountId`; status não muda ao atingir o alvo)

### Implementação

- [ ] T009 [US2] `apps/api-server/src/main/resources/db/migration/V28__goal_ledger.sql` (inclui `data_conversions`)
- [ ] T010 [US1] `API/goal/GoalContribution.java` (+ `GoalFunding`, `GoalContributionOrigin`), `GoalContributionRepository.java`
  (somas por conta, por dia, por mês, parte externa), `FinancialGoal.java` (`deletedAt`, sem `linkedAccountId`),
  `FinancialGoalRepository.java` (filtrar excluídas)
- [ ] T011 [US1] `API/common/error/ErrorCode.java`: `INSUFFICIENT_BALANCE`, `GOAL_HAS_BALANCE` (ajustar `ErrorCodeTest`)
- [ ] T012 [US1] `API/dashboard/BalanceService.java`: razão em `balancesAsOf` e `realized`; saldo de uma conta sem `settleDue`
- [ ] T050 [US2] `API/goal/GoalLegacyConversion.java` (arranque, transação única, marca)
- [ ] T013 [US1] `API/goal/GoalLedger.java` (novo), `GoalService.java` (sem `TransferService`), `GoalDtos.java`,
  `GoalController.java`
- [ ] T051 [US1] `API/dashboard/CashflowService.java`: campos de meta no mensal; linhas futuras da razão nas projeções
- [ ] T014 [US3] `API/goal/GoalService.java`: exclusão lógica, total zero, validação de prazo
- [ ] T015 [US3] `API/account/AccountService.java` e `AccountDtos.java`: `goalMovementCount` em `usageOf` e `blocked`
- [ ] T016 [US1] `packages/core-models/openapi/gefinc.openapi.yaml` (itens da fase), `npx nx run core-models:generate`,
  `src/lib/models.ts`

### Interface

- [ ] T017 [US1] Testes em `UI/goals/goals-page.spec.ts` e `UI/accounts/account-usage.spec.ts`: sem conta no cadastro; conta
  obrigatória; sem data e sem "não movimentar"; aviso de valor externo no resgate, com atalho para o histórico; mensagem de saldo;
  meta com dinheiro não oferece exclusão sem resgate; sem conta cadastrada
- [ ] T018 [US1] `UI/goals/goals-page.ts`, `UI/api/goals.api.ts`
- [ ] T052 [US1] Teste em `UI/invoices/cashflow-page.spec.ts` e depois `UI/invoices/cashflow-page.ts`: "Guardado em metas" e
  "Resgatado de metas" no cartão e na tabela
- [ ] T019 [P] [US3] `UI/accounts/account-usage.ts`

**Checkpoint**: aporte e resgate movimentam contas; só as contas de reserva convertidas mudam na atualização. **Não publicar sem a
Phase 2.**

---

## Phase 2: Exclusão de movimentação e acoplamento com transferências (US4), mesma release da Phase 1

### Testes (primeiro)

- [ ] T020 [P] [US4] `TEST/goal/GoalContributionDeleteIT.java`: os exemplos da spec (500/400 recusado; aporte de 100 permitido);
  excluir resgate sem saldo no destino; conta já negativa recebe crédito; conta inativa; `EXTERNAL` e `INITIAL`; antiga convertida
  devolve à origem sem mudar a reserva; transferência editada e transferência futura (sem exigir saldo); meta concluída e
  arquivada; meta excluída; idempotência; isolamento. Cada caso confere a soma "contas + metas"
- [ ] T053 [US4] No mesmo IT, sequências com os dois desfechos da conversão (convertido e externo):
  (a) antigo +100, aportar 100 de A, resgatar 100 para D, excluir o aporte de A: permitido, meta 0, A restituída, D +100;
  (b) antigo +100, resgatar 100 para D, aportar 100 de A, excluir o aporte antigo: convertido é permitido (origem restituída,
  reserva igual, meta 0); externo é recusado, com ou sem saldo na reserva (o resgate já consumiu a parte externa: pelo valor
  externo restante, não pela reserva);
  (c) antigo +100 e resgate antigo 100 externos mais aporte 100: excluir o +100 é recusado (parte externa); excluir antes o
  resgate libera;
  (d) saldo inicial 500 (`EXTERNAL`), resgate de 500 para D, aporte novo de 300 (e outro caso com 500) da conta A:
  `externalAmount` é 0 nos dois e a tela de resgate não avisa; excluir o saldo inicial é recusado nos dois (a parte externa
  restante, em ordem cronológica, ficaria negativa); em (b), o desfecho externo passa a ser recusado pelo mesmo motivo, e o
  convertido segue permitido
- [ ] T021 [P] [US4] `TEST/goal/GoalTransferCouplingIT.java`: `PUT` responde `GOAL_TRANSFER_LOCKED`; nos **dois sentidos** (pela
  meta e pela transferência), para aporte (sai da meta) e resgate (volta para a meta), com as mesmas recusas; `goalId` em
  `GET /transfers`; concorrência entre excluir pela meta e pela transferência
- [ ] T022 [P] [US4] Ampliar `TEST/transfer/TransferQueryCountIT.java` e `TransferApiIT.java`

### Implementação

- [ ] T023 [US4] `API/goal/GoalLedger.java` (remoção e verificações), `GoalController.java` (`DELETE` de movimentação)
- [ ] T024 [US4] `API/transfer/TransferService.java`, `TransferDtos.java`, `API/common/error/ErrorCode.java`
  (`GOAL_TRANSFER_LOCKED`)
- [ ] T025 [US4] `API/idempotency/IdempotencyFilter.java`
- [ ] T026 [US4] Contrato e `core-models` (itens da fase)
- [ ] T027 [US4] Testes em `UI/goals/goals-page.spec.ts` e `UI/transfers/transfers-page.spec.ts`; teste em
  `apps/mobile-app/src/app/offline/offline.interceptor.spec.ts` (`DELETE` de movimentação não entra na fila)
- [ ] T028 [US4] `UI/goals/goals-page.ts` (excluir no histórico, com confirmação que cita a transferência quando houver; também em
  meta concluída ou arquivada), `UI/transfers/transfers-page.ts` (sem editar, com aviso), `UI/api/goals.api.ts`

**Checkpoint**: release das Phases 1 e 2, com backup do banco e a instância anterior parada antes da nova.

---

## Phase 3: Aporte automático no backend (US5)

### Testes (primeiro)

- [ ] T029 [P] [US5] `TEST/goal/GoalScheduleCalendarTest.java`: quatro frequências, dias 29 a 31, fevereiro bissexto e não bissexto,
  virada de ano, antes do início, próxima ocorrência
- [ ] T030 [P] [US5] `TEST/goal/GoalScheduleMigrationV29IT.java`: restrições, `SET NULL` da conta, PK de execuções, cascata
- [ ] T031 [P] [US5] `TEST/goal/GoalAutoContributionApiIT.java`: início hoje executa ao salvar; validações; cartão, crediário e
  conta inativa ou alheia recusados; versão; situação derivada; destino forçado do resgate (ativo, pausado, inativa, removida, sem
  automático); **remover** libera o destino e é permitido em meta concluída ou arquivada; `active=true` em meta não ativa recusado;
  concluir/arquivar desliga e reativar não religa; excluir meta remove a agenda; isolamento
- [ ] T032 [P] [US5] `TEST/goal/GoalAutoContributionJobIT.java` com `MutableClock`: sem saldo e nova tentativa no mesmo dia; saldo
  depois de 23:05 não é usado; pulada na virada; sem acúmulo; acima do alvo; excluir aporte ou editar/recriar agenda não debita de
  novo; usuário suspenso ou com exclusão pendente; conta reativada; falha de uma meta não afeta as outras; duas execuções
  simultâneas debitam uma vez; **aporte manual e automático simultâneos na mesma conta** com saldo para um só; `PUT`/`DELETE` do
  automático concorrendo com o job

### Implementação

- [ ] T033 [US5] `apps/api-server/src/main/resources/db/migration/V29__goal_auto_contribution.sql`
- [ ] T034 [P] [US5] `API/goal/GoalScheduleCalendar.java`
- [ ] T035 [US5] `API/goal/`: `GoalSchedule`, `GoalScheduleRun`, `GoalFrequency` e repositórios
- [ ] T036 [US5] `API/goal/GoalAutoContributionService.java` (`PUT`/`DELETE` travam a meta) e `GoalAutoContributionJob.java`
- [ ] T037 [US5] `GoalService.java`, `GoalController.java`, `GoalDtos.java`, `GoalLedger.java` (destino forçado, desligar ao
  concluir/arquivar, remover na exclusão)
- [ ] T038 [US5] Contrato e `core-models` (itens da fase)

---

## Phase 4: Aporte automático na interface, web e app (US5)

### Testes (primeiro)

- [ ] T039 [US5] `UI/goals/goals-page.spec.ts`: criar, editar, pausar e remover (ações distintas); remover em meta concluída;
  ligar indisponível em meta não ativa; avisos de sem saldo, conta inativa e removida; destino fixo no resgate; sem conexão; cópia
  local sem `autoContribution`
- [ ] T040 [P] [US5] `apps/mobile-app/src/app/offline/offline.interceptor.spec.ts`: `PUT`/`DELETE` do automático não entram na fila

### Implementação

- [ ] T041 [US5] `UI/api/goals.api.ts` e `UI/goals/goals-page.ts` (seção do automático e avisos com ícone e texto)
- [ ] T042 [US5] Conferir a tela no web e no app (largura de celular, teclado, leitor de tela)

---

## Fechamento (em cada release)

- [ ] T043 `npx nx test api-server` e `npx nx lint api-server`
- [ ] T044 `npx nx run-many -t test lint -p core-models ui-shared mobile-app web-app`
- [ ] T045 `npx nx run-many -t build -p web-app mobile-app`
- [ ] T046 [P] `README.md`: comportamento de metas, saldo, aportes antigos, implantação (backup) e aporte automático. Implantação:
  reverter a versão da API depois da V28 exige restaurar o backup (`funding` e `origin` são `NOT NULL` sem padrão); a reversão
  das linhas `LEGACY` só é segura antes de qualquer operação nova; falha da conversão impede a subida da API (sem escape por
  usuário)
- [ ] T047 Emenda à constituição (plan.md, Pendências, item 1): submeter ao dono do produto e, se aprovada, aplicar no PR da
  primeira release. Sem aprovação, registrar a pendência no PR

## Dependencies

- Phase 1 → Phase 2 → Phase 3 → Phase 4. As Phases 1 e 2 são publicadas juntas.
- Dentro de cada fase: testes, migração, domínio, serviço, contrato, interface.
- T050 depende de T009, T010 e T012; T051 depende de T010 e T012.
