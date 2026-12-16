# Implementation Plan: Metas que movimentam contas e aporte automático

**Branch**: `feat/goal-auto-contribution` (fases 1 e 2: `fix/budgets-goals-ui-audit`) | **Date**: 2026-12-14 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/006-goal-auto-contribution/spec.md`

## Summary

A tabela `goal_contributions` passa a ser uma **razão lida pelo `BalanceService`**: linhas `funding='ACCOUNT'` debitam (aporte) ou
creditam (resgate) a conta. Saldo Geral, PF/PJ, painel e fluxo de caixa herdam o efeito. Acrescentam-se a exclusão de
movimentações, a exclusão lógica de metas e o aporte automático por job de hora em hora. **Aportes e resgates nunca criam
transferência** e a meta não se acopla às transferências. Como ninguém usou o módulo de metas, não há conversão de dados antigos:
a V28 só prepara as colunas e trata eventuais linhas de teste como anotação sem efeito em saldo.

Fases de entrega (a F1 e a F2 saem **obrigatoriamente na mesma release**: o aviso do resgate oferece "excluir o registro" e não há
edição, então excluir é o único jeito de corrigir um lançamento; as fases F3 e F4 podem sair depois):

1. **F1** razão, aporte e resgate manual (API e tela), fluxo de caixa e bloqueios de exclusão de meta e conta.
2. **F2** exclusão de movimentação.
3. **F3** aporte automático no backend.
4. **F4** aporte automático na interface (web e app).

## Technical Context

**Language/Version**: Java 21, Spring Boot 3.5 (backend); TypeScript, Angular standalone com Signals, Ionic/Capacitor
**Primary Dependencies**: nenhuma nova
**Storage**: PostgreSQL 16; `V28__goal_ledger.sql` e `V29__goal_auto_contribution.sql`
**Testing**: JUnit + Testcontainers (`MutableClock`, `TestClockConfig`), Jest
**Target Platform**: web e app (Android e iOS), tela de metas única em `packages/ui-shared`
**Project Type**: monorepo Nx existente
**Performance Goals**: saldo com número constante de consultas (uma a mais), com teste de contagem de consultas para o saldo com a
razão (precedente `TransferQueryCountIT`)
**Constraints**: a migração não muda saldo nem total de meta; nenhum valor em log; escritas de meta só online
**Scale/Scope**: uso pessoal; uma instância da API

## Constitution Check

*GATE: avaliado antes da pesquisa (Fase 0) e reavaliado após o desenho (Fase 1). Resultado: **aprovado com pendência de emenda**
(III e V) e com o desvio de branch registrado em Complexity Tracking. A emenda foi aplicada depois (constituição 1.5.0).*

### Antes da pesquisa (Fase 0)

- [x] **I. Monorepo**: contrato em `core-models`, tela em `ui-shared`, regra no backend; nenhum app importa outro.
- [x] **II. Integridade financeira**: `BigDecimal` e `NUMERIC(19,2)`; o frontend não faz conta de saldo.
- [~] **III. Isolamento**: toda consulta filtrada por `user_id` e FKs compostas. A lista de tabelas do princípio não cita as de
  meta → **pendência de emenda**.
- [x] **IV. Test-first**: testes antes do código em cada fase (ver `tasks.md`), com PostgreSQL real e isolamento entre usuários.
- [~] **V. Schema**: duas migrações Flyway novas, sem editar anteriores. Tabelas de meta fora da lista do princípio → **pendência
  de emenda**.
- [x] **VI. Plataforma**: pt-BR, estados de carregamento, vazio e erro; o lançamento rápido não muda.
- [~] **VII. Simplicidade**: fora de RF01–RF03 → justificado em Complexity Tracking.

### Depois do desenho (Fase 1)

- [x] **I**: `core-models` atualizado no mesmo PR; `GoalsPage` e a tela de fluxo de caixa atendem web e app.
- [x] **II**: saldo derivado da razão, sem coluna de saldo; travas pessimistas serializam verificação e gravação.
- [x] **III** *(com emenda)*: meta, conta, movimentação e agenda alheias respondem 404; o job filtra cada operação pelo dono; nada
  novo é exposto ao administrador (nenhum arquivo de `admin/` usa o pacote `goal`).
- [x] **IV**: regras de calendário em teste unitário (fim de mês, ano bissexto, virada de ano); ITs de razão, migração,
  concorrência, isolamento e job.
- [x] **V** *(com emenda)*: `CHECK` em todo enum novo, FKs compostas, índices por `user_id`; `ddl-auto` continua `validate`. A V28
  não apaga coluna nem dado.
- [x] **VI**: avisos com ícone e texto; ações com nome acessível.
- [x] **VII**: sem ShedLock, sem biblioteca de agendamento, sem tabela de saldo, de notificações nem de conversão de dados.

## Desenho

### Razão e saldo

- `BalanceService.balancesAsOf` (`BalanceService.java:158-220`): uma consulta agregada por conta, `funding='ACCOUNT'` e
  `contribution_date <= asOf`, subtraída do saldo.
- `BalanceService.realized` (`:121-156`): a mesma razão por dia, só das contas incluídas no total. Agrupar por conta, data **e
  sinal**, para que aporte e resgate do mesmo dia apareçam como saída e entrada, sem compensação.
- Método no `BalanceService` para o saldo realizado hoje de uma conta, **sem** `settleDue` (chamado antes pelo serviço).
- `goal_contributions.funding`/`account_id`/`origin`: ver [data-model.md](./data-model.md).

### Fluxo de caixa (`CashflowService`)

- **Mensal**: `Month` ganha `goalDeposits` e `goalWithdrawals`, somas das linhas `ACCOUNT` pelo mês de `contribution_date`, com o
  mesmo recorte de contas de `expectedByMonth` (`:322-347`): todas sem filtro; as do titular com filtro PF/PJ. Não entram em
  `expectedIncome`, `expectedExpense` nem `residual`. Os saldos inicial e final já refletem a razão.
- **Tela** (`invoices/cashflow-page.ts`): "Guardado em metas" e "Resgatado de metas" no cartão e na tabela.
- **Diário de mês passado**: já recebe a razão por `realized`, dentro de saídas e entradas.
- **Diário e projeção do mês corrente em diante**: itens já realizados continuam só no saldo de abertura. Não existe linha
  `ACCOUNT` com data futura (aporte e resgate são sempre de hoje), então `pendingByMonth` e `pendingMovementsByDay` não mudam.
  Automáticos futuros não geram linha e não entram.

### Migração e implantação

- A V28 só acrescenta colunas e preenche as linhas existentes como `EXTERNAL`/`LEGACY` (ver [data-model.md](./data-model.md)).
  Nenhuma conversão em Java, marca de execução nem tabela técnica. Nenhum saldo, total de meta ou transferência muda.
- `transfer_id` e `linked_account_id` ficam na tabela, sem uso (D10).
- Implantação: backup do banco antes (boa prática); parar a instância anterior (a versão antiga não grava as colunas novas).
  Reverter a **versão da API** depois da V28 exige restaurar o backup (`funding` e `origin` são `NOT NULL` sem padrão). Documentado
  no README (T046).

### Ordem da transação (todas as operações de meta que mexem em dinheiro)

1. `IncomeSettlement.settleDue(userId)` **primeiro**: `TransactionRepository.java:63` usa `clearAutomatically` e desanexa entidades
   já carregadas. No job, a checagem de `User.isActive()` vem antes (ver "Automático").
2. Trava a meta (`FinancialGoalRepository.findForUpdate`, que filtra `deleted_at IS NULL`: meta excluída responde 404). Na
   exclusão, relê a movimentação depois da trava (404 se já saiu).
3. Trava a conta da linha (`AccountRepository.findForUpdate`); com mais de uma conta, em ordem crescente de id, a mesma ordem do
   `TransferService.lockAndValidate`.
4. Calcula o saldo (sem novo `settleDue`) e verifica.
5. Grava ou remove movimentação (e execução) e `goal.touch`.

`GoalService.patch` e `delete` e o `PUT` e o `DELETE` do automático também usam `findForUpdate`, para não correr contra o job.

### Componentes (pacote `goal`)

| Componente | Papel |
|---|---|
| `GoalLedger` (novo) | aporte, resgate, remoção de movimentação, verificações |
| `GoalService` | ciclo de vida da meta; delega ao `GoalLedger` |
| `GoalScheduleCalendar` (novo) | função pura de ocorrências |
| `GoalAutoContributionService` (novo) | agenda e execução de uma ocorrência (uma transação por meta) |
| `GoalAutoContributionJob` (novo) | `@Scheduled(cron = "0 5 * * * *", zone = "America/Sao_Paulo")`, `Clock` injetado |

Nenhuma operação cria transferência: `GoalService` deixa de depender do `TransferService`, e `TransferService`, `TransferDtos` e a
tela de transferências **não mudam** por causa de metas.

### Automático

- O job seleciona agendas ligadas, com conta, início até hoje e sem execução `EXECUTED` hoje; filtra pela ocorrência em Java; cada
  meta numa transação própria, e a falha de uma não interrompe as outras (log só com identificadores).
- Dentro da transação, **antes de qualquer escrita**, o job checa `User.isActive()` (`User.java:150`): usuário suspenso ou com
  exclusão pendente não grava nada, nem liquidações de receita. Só então chama `IncomeSettlement.settleDue(userId)` (primeira
  instrução de escrita, ver "Ordem da transação").
- Depois do `settleDue` e das travas, revalida: meta ativa e não excluída, agenda ligada, conta bancária ou dinheiro e ativa,
  usuário ainda utilizável, sem `EXECUTED` hoje.
- Sem saldo: grava ou mantém `INSUFFICIENT_BALANCE`; a hora seguinte tenta de novo, até 23:05.
- `PUT auto-contribution` chama a mesma rotina na própria transação quando hoje é ocorrência. `active=true` em meta não ativa é
  recusado. `DELETE` remove a agenda (execuções ficam). Com a conta inativa, só a pausa na mesma conta é aceita.
- Sem ShedLock: a trava da meta e a PK `(goal_id, occurrence_date)` impedem débito duplo.
- O status da meta não muda ao atingir o alvo (`GoalService.java:212-214` só o altera a pedido); coberto por teste.

### Aviso de ocorrência pulada

Só dentro do app, sem push (decisão do dono do produto). `GET /goals` resume, em uma consulta agrupada e filtrada pelo dono,
os dias `INSUFFICIENT_BALANCE` anteriores a hoje com `dismissed_at` nulo; `POST .../skipped-contributions/dismiss` grava
`dismissed_at` até a data vista. A coluna não é inserível nem atualizável pela entidade, para o job nunca sobrescrever um
descarte. O painel do mês mostra um toast depois da entrada e a tela de Metas mantém o aviso até o descarte.

### API e frontend

- Contrato: [contracts/openapi-delta.md](./contracts/openapi-delta.md).
- `IdempotencyFilter.java:42-53`: incluir o `DELETE` de movimentação (o `POST` já está).
- `AccountService.usageOf` (`AccountService.java:225-246`) e `blocked`: contar movimentações de meta.
- `goals-page.ts`: sai o select "Sem conta vinculada", a opção "Não movimentar saldo de conta" e o indicador de transferência no
  histórico (`transferId`); entram conta obrigatória (fixa quando o automático manda), aviso de saldo inicial no resgate,
  exclusão no histórico, seção do automático (pausar e remover separados) e avisos. A data deixa de ser enviada. "Reativar" já existe.
- `account-usage.ts`: citar movimentações de meta.
- Offline: escritas de meta não entram em `queueable` (`offline.interceptor.ts`), logo continuam recusadas; cópias locais sem os
  campos novos continuam válidas.

## Decisões técnicas

| # | Decisão | Motivo |
|---|---|---|
| D1 | Só dois financiamentos, `ACCOUNT` e `EXTERNAL`; sem conversão de dados antigos | Ninguém usou metas; o saldo sai de uma regra só e a V28 não muda saldo |
| D2 | Resgate é uma linha `ACCOUNT` no destino, inclusive do saldo inicial: o dinheiro **entra** na conta | "Resgate sempre para uma conta"; decisão do dono do produto, com aviso na tela |
| D3 | `externalAmount` = `max(0, Σ EXTERNAL positivas + Σ resgates)`: resgates consomem primeiro o saldo inicial; sem ordem cronológica nem estado | Só o saldo inicial é externo. Uma fórmula, sem ordem e sem estado, fácil de testar |
| D4 | Exclusão verifica o total da meta e, só para resgate, o saldo da conta que seria debitada | Nada fica negativo; aporte excluído só credita a conta |
| D5 | Excluir aporte devolve à conta de origem dele, mesmo que o automático aponte para outra | Exclusão desfaz; não é resgate |
| D6 | Excluir movimentação e remover o automático são permitidos em meta concluída ou arquivada; aporte e resgate continuam só em meta ativa (`GoalService.java:260-262`) | Corrigir histórico não é movimentar |
| D7 | Pausar = `active=false` (mantém o destino dos resgates); remover = apaga a agenda (destino livre) | São intenções diferentes |
| D8 | `startDate` definida ou alterada deve ser hoje ou futura | Não há recuperação de ocorrências passadas |
| D9 | Prazo só é validado quando muda | A tela reenvia o prazo em toda edição; metas vencidas continuam editáveis |
| D10 | `linked_account_id` e `transfer_id` ficam na tabela, sem uso; as FKs `SET NULL` não bloqueiam nada | Nenhum DDL destrutivo; remoção pode vir em migração futura |
| D11 | Situação do automático é derivada | Conta reativada volta a valer sem escrita |
| D12 | Metas no fluxo mensal em campos próprios | Não distorce receitas e despesas previstas, como já vale para transferências |
| D13 | Aviso de dia pulado é `dismissed_at` na própria execução, sem tabela de notificações e sem push | Decisão do dono do produto; o registro do dia já existe |
| D14 | Pausar é aceito com a conta inativa, na mesma conta | Decisão do dono do produto: sem isso o automático voltaria sozinho na reativação |

## Riscos

| Risco | Mitigação |
|---|---|
| Linha de teste preexistente alterar saldo na V28 | A V28 grava só `EXTERNAL`/`LEGACY`, sem efeito em saldo; IT de migração (T001) confere saldos e transferências idênticos |
| Saldo inicial resgatado inflar o saldo das contas | Aviso na tela e exclusão do registro (quando possível) |
| Deadlock entre meta e conta | Ordem única meta → contas por id |
| Corrida com despesa comum deixar conta negativa | Aceito: "nada negativo" vale para operações de meta |
| App antigo | Recusa com mensagem; demais campos ignorados |
| `version` da meta avançar com o automático e gerar `409` na edição | Comportamento atual do aporte; a tela recarrega |

## Project Structure

```text
specs/006-goal-auto-contribution/
├── spec.md
├── plan.md
├── data-model.md
├── contracts/openapi-delta.md
└── tasks.md

apps/api-server/src/main/java/com/jvtech/gefinc/
├── goal/            # GoalLedger, agenda, execução, job
├── dashboard/       # BalanceService, CashflowService
├── account/         # usageOf
├── idempotency/     # caminho novo
└── common/error/    # ErrorCode
apps/api-server/src/main/resources/db/migration/   # V28, V29
packages/core-models/                              # contrato
packages/ui-shared/src/lib/{goals,accounts,invoices,api}/
apps/mobile-app/src/app/offline/                   # só testes
apps/mobile-app/src/app/lock/                      # lock.providers.ts: toast do painel espera o desbloqueio
```

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|--------------------------------------|
| VII: funcionalidade fora de RF01–RF03 | Pedido do dono do produto | Manter a meta como anotação conta o mesmo dinheiro duas vezes |
| VII: duas tabelas e um job novos | Agenda e garantia de débito único por ocorrência | Colunas na meta não registram ocorrência; calcular na leitura não debita no dia |
| III e V: tabelas fora das listas | `financial_goals` e `goal_contributions` (V27) já estavam fora; entram mais duas | Exige emenda, não alternativa técnica |
| Fluxo: sem branch de funcionalidade | Pedido do dono do produto | n/a |

## Pendências

1. **Emenda à constituição** (1.5.0, MINOR): **aplicada** (T047). Inclui:
   - `financial_goals`, `goal_contributions`, `goal_schedules`, `goal_schedule_runs` e `category_budgets` nas listas de
     dados financeiros dos Princípios III e V;
   - `email_outbox` nas tabelas administrativas (Princípio V) e `refresh_tokens` e `password_reset_tokens` como tabelas de
     autenticação, fora do filtro por `user_id` do token;
   - quatro exceções ao isolamento no Princípio III, cada uma restrita à própria rotina: o job do aporte automático
     (`GoalScheduleRepository.findCandidates`), coberto por teste com agendas de dois usuários em
     `GoalAutoContributionJobIT`, e, registrando comportamento já existente sem mudança de código, `FixedRecurrenceJob`,
     `IdempotencyCleanupJob` e `AccountDeletionJob`.
2. **Arquivo de instruções do projeto** (raiz do repositório) ainda aponta para o plano da feature 003; atualizar a referência
   fica a critério do dono do repositório.

Não há pendência de produto em aberto.
