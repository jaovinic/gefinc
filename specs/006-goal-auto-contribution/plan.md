# Implementation Plan: Metas que movimentam contas e aporte automático

**Branch**: `fix/budgets-goals-ui-audit` | **Date**: 2026-12-14 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/006-goal-auto-contribution/spec.md`

## Summary

A tabela `goal_contributions` passa a ser uma **razão lida pelo `BalanceService`**: linhas `funding='ACCOUNT'` debitam (aporte) ou
creditam (resgate) a conta. Saldo Geral, PF/PJ, painel e fluxo de caixa herdam o efeito. Os aportes antigos feitos por
transferência são convertidos uma única vez, no arranque, para debitar a conta de reserva quando há saldo. Acrescentam-se a
exclusão de movimentações (acoplada às transferências antigas), a exclusão lógica de metas e o aporte automático por job de hora em
hora.

Fases de entrega:

1. **F1** razão, conversão dos antigos, aporte e resgate manual (API e tela), fluxo de caixa e bloqueios de exclusão.
2. **F2** exclusão de movimentação e acoplamento com transferências. **Vai na mesma release da F1**: sem ela, excluir pela tela
   atual uma transferência já convertida deixaria a razão debitando a reserva sem a transferência.
3. **F3** aporte automático no backend.
4. **F4** aporte automático na interface (web e app).

## Technical Context

**Language/Version**: Java 21, Spring Boot 3.5 (backend); TypeScript, Angular standalone com Signals, Ionic/Capacitor
**Primary Dependencies**: nenhuma nova
**Storage**: PostgreSQL 16; `V28__goal_ledger.sql` e `V29__goal_auto_contribution.sql`
**Testing**: JUnit + Testcontainers (`MutableClock`, `TestClockConfig`), Jest
**Target Platform**: web e app (Android e iOS), tela de metas única em `packages/ui-shared`
**Project Type**: monorepo Nx existente
**Performance Goals**: saldo com número constante de consultas (uma a mais); `GET /transfers` sem consulta por linha
**Constraints**: a migração SQL não muda saldo (só a conversão, e só nas contas de reserva); nenhum valor em log; escritas de meta
só online
**Scale/Scope**: uso pessoal; uma instância da API

## Constitution Check

*GATE: avaliado antes da pesquisa (Fase 0) e reavaliado após o desenho (Fase 1). Resultado: **aprovado com pendência de emenda**
(III e V) e com o desvio de branch registrado em Complexity Tracking.*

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
- [x] **II**: saldo derivado da razão, sem coluna de saldo; conversão testada e reversível; travas pessimistas serializam
  verificação e gravação.
- [x] **III** *(com emenda)*: meta, conta, movimentação e agenda alheias respondem 404; o job e a conversão filtram cada operação
  pelo dono; nada novo é exposto ao administrador (nenhum arquivo de `admin/` usa o pacote `goal`).
- [x] **IV**: regras de calendário em teste unitário (fim de mês, ano bissexto, virada de ano); ITs de razão, migração, conversão,
  concorrência, isolamento e job.
- [x] **V** *(com emenda)*: `CHECK` em todo enum novo, FKs compostas, índices por `user_id`; `ddl-auto` continua `validate`. A
  conversão de dados é código Java, marcada em `data_conversions`, porque depende da regra de saldo da aplicação.
- [x] **VI**: avisos com ícone e texto; ações com nome acessível.
- [x] **VII**: sem ShedLock, sem biblioteca de agendamento, sem tabela de saldo nem de notificações.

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
- **Diário e projeção do mês corrente em diante**: itens já realizados continuam só no saldo de abertura. Linhas `ACCOUNT` com data
  futura (só antigas convertidas) entram em `pendingByMonth` e `pendingMovementsByDay`, como já entram as transferências futuras
  (`:430-446`, `:552-567`); sem isso a projeção ignoraria metade do par. Automáticos futuros não geram linha e não entram.

### Conversão dos aportes antigos

- Componente `goal/GoalLegacyConversion`, algoritmo em [data-model.md](./data-model.md). Usa `BalanceService.balances(userId)`,
  a regra de saldo da tela (inclui `settleDue`, cartão, faturas e transferências). SQL na migração repetiria essa regra em outra
  linguagem e a V28 roda antes de a aplicação existir.
- Implementa `SmartInitializingSingleton` com `TransactionTemplate`: roda depois de criados os beans e **antes** de o servidor web
  aceitar conexões (início do ciclo de vida) e de as tarefas `@Scheduled` serem registradas (`ContextRefreshedEvent`).
- Uma transação para tudo, com a marca em `data_conversions` inserida primeiro: única, idempotente e atômica. Qualquer falha
  desfaz tudo e **impede a subida** da API (troca aceita: nunca atender com dado convertido pela metade; sem escape por usuário); o
  log leva só identificadores.
- `BalanceService.balances(userId)` chama `settleDue`, cuja consulta usa `clearAutomatically` (`TransactionRepository.java:63`) e
  **desanexa todas as entidades** do contexto. Por isso as metas e as movimentações do usuário são carregadas **depois** de cada
  `balances(userId)`, nunca antes nem entre usuários com o mesmo contexto. O T004, com dois usuários, exerce isso.
- Resgates com data futura nunca entram na conversão (ficam externos), mas contam no teto (ver data-model).
- Marca e testes: num banco novo a marca é gravada na primeira subida do contexto de teste, antes de qualquer semeadura. O IT de
  conversão (T004) semeia depois da subida, apaga a marca e chama o método da conversão diretamente. Só o IT de arranque (T049)
  sobe a aplicação num banco já semeado em V27.
- Implantação: backup do banco antes; parar a instância anterior (a versão antiga não grava as colunas novas). Reverter a **versão
  da API** depois da V28 exige restaurar o backup (`funding` e `origin` são `NOT NULL` sem padrão). A reversão de emergência das
  linhas `LEGACY` só é segura antes de qualquer operação nova (ver data-model). Documentado no README (T046).

### Ordem da transação (todas as operações de meta que mexem em dinheiro)

1. `IncomeSettlement.settleDue(userId)` **primeiro**: `TransactionRepository.java:63` usa `clearAutomatically` e desanexa entidades
   já carregadas.
2. Trava a meta (`FinancialGoalRepository.findForUpdate`). Na exclusão, relê a movimentação depois da trava (404 se já saiu).
3. Trava as contas envolvidas em ordem crescente de id (`AccountRepository.findForUpdate`), a mesma ordem do
   `TransferService.lockAndValidate`: a da linha e as duas pontas da transferência ligada.
4. Calcula o saldo (sem novo `settleDue`) e verifica.
5. Grava ou remove movimentação (e transferência/execução) e `goal.touch`.

`GoalService.patch` e `delete` e o `PUT` e o `DELETE` do automático também usam `findForUpdate`, para não correr contra o job.

### Componentes (pacote `goal`)

| Componente | Papel |
|---|---|
| `GoalLedger` (novo) | aporte, resgate, remoção de movimentação e de transferência ligada, verificações |
| `GoalLegacyConversion` (novo) | conversão única dos aportes antigos |
| `GoalService` | ciclo de vida da meta; delega ao `GoalLedger` |
| `GoalScheduleCalendar` (novo) | função pura de ocorrências |
| `GoalAutoContributionService` (novo) | agenda e execução de uma ocorrência (uma transação por meta) |
| `GoalAutoContributionJob` (novo) | `@Scheduled(cron = "0 5 * * * *", zone = "America/Sao_Paulo")`, `Clock` injetado |

Nenhuma operação nova cria transferência: `GoalService` deixa de depender do `TransferService`. O `TransferService` passa a depender
do `GoalLedger`, que remove transferências pelo `TransferRepository` (sem ciclo de beans).

`DELETE /transfers/{id}` consulta por projeção se há vínculo antes de carregar qualquer entidade; sem vínculo, o caminho atual não
muda. Com vínculo, segue a mesma rotina da exclusão pela meta. `PUT` de transferência vinculada responde `GOAL_TRANSFER_LOCKED`.

### Automático

- O job seleciona agendas ligadas, com conta, início até hoje e sem execução `EXECUTED` hoje; filtra pela ocorrência em Java; cada
  meta numa transação própria, e a falha de uma não interrompe as outras (log só com identificadores).
- Dentro da transação, depois das travas, revalida: meta ativa e não excluída, agenda ligada, conta bancária ou dinheiro e ativa,
  usuário utilizável (`User.isActive()`, `User.java:150`), sem `EXECUTED` hoje.
- Sem saldo: grava ou mantém `INSUFFICIENT_BALANCE`; a hora seguinte tenta de novo, até 23:05.
- `PUT auto-contribution` chama a mesma rotina na própria transação quando hoje é ocorrência. `active=true` em meta não ativa é
  recusado. `DELETE` remove a agenda (execuções ficam).
- Sem ShedLock: a trava da meta e a PK `(goal_id, occurrence_date)` impedem débito duplo.
- O status da meta não muda ao atingir o alvo (`GoalService.java:212-214` só o altera a pedido); coberto por teste.

### API e frontend

- Contrato: [contracts/openapi-delta.md](./contracts/openapi-delta.md).
- `IdempotencyFilter.java:42-53`: incluir o `DELETE` de movimentação (o `POST` já está).
- `AccountService.usageOf` (`AccountService.java:225-246`) e `blocked`: contar movimentações de meta.
- `goals-page.ts`: sai o select "Sem conta vinculada" e a opção "Não movimentar saldo de conta"; entram conta obrigatória (fixa
  quando o automático manda), aviso de valor externo no resgate, exclusão no histórico (dizendo quando também desfaz a
  transferência), seção do automático (pausar e remover separados) e avisos. A data deixa de ser enviada. "Reativar" já existe.
- `transfers-page.ts`: ocultar "Editar" e avisar na exclusão quando há `goalId`.
- `account-usage.ts`: citar movimentações de meta.
- Offline: escritas de meta não entram em `queueable` (`offline.interceptor.ts`), logo continuam recusadas; cópias locais sem os
  campos novos continuam válidas.

## Decisões técnicas

| # | Decisão | Motivo |
|---|---|---|
| D1 | Só dois financiamentos, `ACCOUNT` e `EXTERNAL`; antigo convertido é `ACCOUNT` na conta de reserva | Sem bolsos por origem nem resgate dividido; o saldo sai de uma regra só |
| D2 | Conversão em Java, no arranque, com a regra de saldo da aplicação | SQL na migração duplicaria a regra |
| D3 | Só registros inteiros; líquido por (meta, reserva), limitado ao total da meta; ordem meta, conta, data; resgate com data futura nunca convertido, mas contado no teto | Determinístico; sem negativo hoje; nada some da meta, da conta nem da visão até a data do resgate |
| D4 | Resgate é uma linha `ACCOUNT` no destino, inclusive de valor externo: o dinheiro **entra** na conta | "Resgate sempre para uma conta"; decisão do dono do produto, com aviso na tela |
| D5 | Partes de conta e externa em ordem cronológica `(data, id)`: aporte de conta soma na conta, valor externo soma na externa, resgate consome primeiro a conta e depois a externa. `externalAmount` e a regra 2 da exclusão usam a parte externa restante. Exclusão verifica total, parte externa e só as contas debitadas (efeito líquido) | Um valor externo já resgatado não gera aviso falso nem permite apagar o saldo inicial de uma meta reabastecida por conta. Sem estado gravado: recalculado a cada leitura. Excluir um resgate externo restaura o valor externo sem criar dinheiro em conta |
| D6 | Excluir aporte devolve à conta de origem dele, mesmo que o automático aponte para outra | Exclusão desfaz; não é resgate |
| D7 | Excluir movimentação e remover o automático são permitidos em meta concluída ou arquivada; aporte e resgate continuam só em meta ativa (`GoalService.java:260-262`) | Corrigir histórico não é movimentar |
| D8 | Meta excluída: movimentações e transferências ligadas ficam travadas | Senão o dinheiro voltaria a uma meta invisível |
| D9 | Pausar = `active=false` (mantém o destino dos resgates); remover = apaga a agenda (destino livre) | São intenções diferentes |
| D10 | `startDate` definida ou alterada deve ser hoje ou futura | Não há recuperação de ocorrências passadas |
| D11 | Prazo só é validado quando muda | A tela reenvia o prazo em toda edição; metas vencidas continuam editáveis |
| D12 | `linked_account_id` fica na tabela, sem uso | Evita perda de dado; remoção pode vir em migração futura |
| D13 | Situação do automático é derivada | Conta reativada volta a valer sem escrita |
| D14 | Metas no fluxo mensal em campos próprios | Não distorce receitas e despesas previstas, como já vale para transferências |

## Riscos

| Risco | Mitigação |
|---|---|
| Conversão tirar saldo errado | ITs com os cenários da User Story 2; marca e transação únicas; backup; reversão por `origin='LEGACY'` só antes de qualquer operação nova |
| Conversão falhar e a API não subir | Intencional: nunca atender com dado convertido pela metade; erro logado com identificadores |
| Saldo de dias passados mudar (até ficar negativo num intervalo) | Aceito: a razão vale na data original do aporte; o saldo de hoje nunca piora abaixo de zero (SC-001 vale só para hoje) |
| Aporte convertido com resgate futuro não convertido na mesma reserva: a transferência futura debita a reserva na data, que pode ficar negativa nesse dia | Aceito nesta versão (o teto limita o aporte convertido ao total da meta); registrado para revisão |
| Reversão manual das linhas `LEGACY` depois de operações novas criar dinheiro | Só antes de qualquer operação nova; depois, restaurar o backup |
| Valor externo resgatado inflar o saldo | Aviso na tela e exclusão do registro (quando possível) |
| Deadlock entre meta, conta e transferência | Ordem única meta → contas por id |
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
├── goal/            # GoalLedger, conversão, agenda, execução, job
├── dashboard/       # BalanceService, CashflowService
├── transfer/        # acoplamento
├── account/         # usageOf
├── idempotency/     # caminho novo
└── common/error/    # ErrorCode
apps/api-server/src/main/resources/db/migration/   # V28, V29
packages/core-models/                              # contrato
packages/ui-shared/src/lib/{goals,transfers,accounts,invoices,api}/
apps/mobile-app/src/app/offline/                   # só testes
```

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|--------------------------------------|
| VII: funcionalidade fora de RF01–RF03 | Pedido do dono do produto | Manter a meta como anotação conta o mesmo dinheiro duas vezes |
| VII: três tabelas e um job novos | Agenda, garantia de débito único e marca da conversão | Colunas na meta não registram ocorrência; calcular na leitura não debita no dia; sem marca a conversão repetiria |
| VII: conversão de dados em Java no arranque | Precisa da regra de saldo da aplicação | SQL na migração duplica a regra e diverge dela |
| III e V: tabelas fora das listas | `financial_goals` e `goal_contributions` (V27) já estavam fora; entram mais três | Exige emenda, não alternativa técnica |
| Fluxo: sem branch de funcionalidade | Pedido do dono do produto | n/a |

## Pendências

1. **Emenda à constituição** (1.5.0, MINOR): incluir `financial_goals`, `goal_contributions`, `goal_schedules` e
   `goal_schedule_runs` (e `category_budgets`, também ausente) nas listas dos Princípios III e V, e registrar `data_conversions`
   como tabela técnica sem dono. Não aplicada aqui (T047).
2. **Arquivo de instruções do projeto** (raiz do repositório) ainda aponta para o plano da feature 003; atualizar a referência
   fica a critério do dono do repositório.
3. **Produto (Pendência 2 da spec): registro externo que não dá para excluir.** Registro antigo não convertido e ligado a transferência, com a reserva
   sem saldo, não pode ser excluído (excluir desfaz a transferência). Restam resgatar, que credita dinheiro que talvez não exista,
   ou arquivar a meta. Alternativa recomendada: "remover só da meta" para registro externo, mantendo a transferência. O plano **não**
   a inclui, por contrariar "excluir um lado exclui o outro".
4. **Produto (Pendência 3 da spec): metas concluídas ou arquivadas também são convertidas.** Se o dinheiro foi gasto sem registrar o resgate e a conta
   tem outro saldo, esse saldo passa para a meta (recuperável: reativar e resgatar, ou excluir o aporte).
5. **Produto (Pendência 1 da spec): conversão por registro inteiro, com teto igual ao total da meta.** Aporte antigo de R$ 500,00
   por transferência e um resgate anotado de R$ 10,00 sem transferência (total R$ 490,00): nada converte e os R$ 490,00 seguem
   contados duas vezes. Alternativa: conversão parcial. Premissa mantida: registro inteiro.
6. **Produto (Pendência 4 da spec): comunicação da mudança.** Aviso ao usuário de que os saldos mudam na atualização, fluxo mensal
   em colunas próprias e backup antes de publicar. Premissa mantida: colunas próprias e backup na implantação; o aviso não está
   definido.
