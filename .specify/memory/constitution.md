<!--
Sync Impact Report
- Version change: 1.5.0 → 1.6.0 (MINOR: expansão material do Princípio III. A exceção do
  `AccountDeletionJob` passa a descrever o comportamento da correção de concorrência entre o cancelamento
  e a exclusão definitiva: a busca (`AccountDeletionRequestRepository.findUserIdsToResolve`, no lugar de
  `findDueScheduled`) devolve só `userId` e inclui as solicitações órfãs; a conta só é apagada se aponta
  para a solicitação e a carência terminou; a solicitação órfã de conta existente é cancelada pelo
  sistema, com auditoria `DELETION_CANCELED`, liberando a conta que conste como pendente. Redação
  aprovada pelo usuário. Nenhum outro princípio ou regra alterado. Origem: branch
  `fix/account-deletion-cancel-race`, TASK-ACCOUNT-DELETION)
- 1.4.0 → 1.5.0 (MINOR: expansão material dos Princípios III e V, com o que o esquema já
  tem e o texto omitia. III e V: passam a constar das listas de dados financeiros isolados por `user_id`
  `category_budgets` (V24, orçamentos por categoria), `financial_goals` (V27), `goal_contributions` (V27,
  razão de aportes e resgates desde a V28), `goal_schedules` e `goal_schedule_runs` (V29, agendas e
  execuções do aporte automático). Por consequência, a vedação de acesso do administrador às "tabelas
  listadas acima" (Princípio III) passa a abrangê-las. V, apenas enumeração: `email_outbox` (V21, fila de
  envio de e-mails, sem dados financeiros) entra nas tabelas administrativas, agora 12; `refresh_tokens` e
  `password_reset_tokens` (V1) passam a constar como tabelas de autenticação, que seguem fora do filtro por
  `user_id` do token (ver 1.3.1). III, regra nova, aprovada pelo dono do produto: exceção restrita ao
  isolamento para o job do aporte automático, limitada à busca `GoalScheduleRepository.findCandidates`
  (somente leitura, só `userId` e `goalId`, operações seguintes filtradas pelo dono, sem exposição por API
  nem ao administrador, com teste de isolamento). III, três exceções igualmente restritas, aprovadas pelo
  dono do produto para registrar o comportamento já existente, sem mudança de código:
  `FixedRecurrenceJob` (`TransactionGroupRepository.findFixedOfActiveAccounts` e
  `TransactionRepository.maxInstallment`, lançamentos gravados com o `user_id` do dono),
  `IdempotencyCleanupJob` (exclusão em `idempotency_keys` apenas por data de criação) e
  `AccountDeletionJob` (`AccountErasureService.eraseExpiredDue`: busca das exclusões vencidas de todos os
  usuários e remoção das contas, com os dados financeiros apagados pela cascata do banco). Cada exceção
  vale só para a própria rotina. Nenhum outro princípio ou regra alterado. Origem: branch
  `feat/goal-auto-contribution`, TASK-GOAL-AUTO-CONTRIBUTION, T047 e complementos)
- 1.3.1 → 1.4.0 (MINOR: expansão material dos Princípios III e V — papel administrativo,
  contagens agregadas globais e tabelas administrativas — mais uma exigência de teste no Princípio IV.
  Princípio III: o primeiro marcador passa a citar o estado de revogação (`token_version`, `auth_sessions`,
  `refresh_tokens`) guardado no banco e consultado a cada requisição, com token sem papel; novo marcador
  "Perfil administrador" (`users.role`: `USER`, `ADMIN`, `ROOT`, verificado no servidor, `/admin/**` fechado
  por padrão, administrador sem acesso a dados financeiros de terceiros, única exceção de contagens
  agregadas por dia isoladas em `UsageStatsRepository`, administrador raiz só alterável por quem possui o
  banco). Princípio V: o terceiro marcador passa a listar as tabelas financeiras e as 11 tabelas
  administrativas (sem dados financeiros), `audit_log` append-only e `user_id` sem chave estrangeira em
  tabelas de histórico. Princípio IV: teste de isolamento do administrador (SC-004). Nenhum outro
  princípio alterado. Origem: branch `005-admin-panel`, TASK-ADMIN-T003)
- 1.3.0 → 1.3.1 (PATCH: esclarecimento de lista, sem mudança de princípio — Princípios III
  e V passam a enumerar as tabelas de dados financeiros do usuário isoladas por `user_id`, antes omitidas:
  `invoice_payments` (V5), `idempotency_keys` (V6) e `account_transfers` (V13, feature de transferências
  entre contas). Nenhuma regra nova: o isolamento por `user_id` já valia para essas tabelas.
  `refresh_tokens` e `password_reset_tokens` (V1) são tabelas de autenticação, acessadas pelo hash do
  token (sem JWT autenticado), e por isso ficam fora da regra de filtro por `user_id` do token. Origem:
  branch `feat/account-transfers` (mesmo PR da feature de transferências, TASK-ACCOUNT-TRANSFERS),
  TASK-CONSTITUTION-1.3.1)
- 1.2.0 → 1.3.0 (MINOR: Princípio II — o resíduo de arredondamento das parcelas passa a ser
  atribuído à **primeira** parcela, e não mais à última, seguindo a convenção das adquirentes; exemplo:
  134,30 em 4x = 33,59/33,57/33,57/33,57. Mudança material de regra normativa, não mera redação; o
  determinismo e a soma exata = `total_amount` permanecem. Migração documentada (Princípio INEGOCIÁVEL):
  regra única em `InstallmentScheduler.split` e `splitMoney`, com fixture compartilhada
  `packages/core-models/fixtures/installments.json`; compras já gravadas NÃO são alteradas (só novos
  lançamentos). Origem: branch `fix/installment-remainder-first`, TASK-INSTALLMENT-REMAINDER)
- 1.1.0 → 1.2.0 (MINOR: Princípio VI ampliado — lançamento rápido de despesa **e de
  receita** em até 3 toques no mobile e navegação lateral com ícones no web)
- 1.0.0 → 1.1.0 (MINOR: nova regra "Commits limpos" em Fluxo de Desenvolvimento,
  sem co-autoria nem menção a Claude/IA em commits e PRs)
- Histórico: (template, não versionado) → 1.0.0
- Princípios modificados na 1.6.0: III (nenhum renomeado)
- Princípios (definidos pela primeira vez na 1.0.0):
  - I. Monorepo Nx com Fronteiras Explícitas
  - II. Integridade Financeira (INEGOCIÁVEL)
  - III. Isolamento de Dados e Autenticação Stateless
  - IV. Test-First (INEGOCIÁVEL)
  - V. Esquema de Dados Versionado
  - VI. Experiência Orientada à Plataforma
  - VII. Simplicidade
- Seções adicionadas: Restrições Tecnológicas, Fluxo de Desenvolvimento, Governança (1.6.0: nenhuma)
- Seções removidas: nenhuma
- Templates (reverificados na emenda 1.6.0, nenhuma alteração necessária):
  - ✅ .specify/templates/plan-template.md (Constitution Check com portões concretos; "installments sum
    exactly to total" continua válido)
  - ✅ .specify/templates/tasks-template.md (testes obrigatórios para lógica financeira e segurança)
  - ✅ .specify/templates/spec-template.md (sem alterações necessárias)
  - ✅ .specify/templates/checklist-template.md (sem alterações necessárias)
  - ✅ CLAUDE.md / README.md (sem referências a princípios; sem alterações)
- TODOs adiados: nenhum
-->
# GEFINC Constitution

## Core Principles

### I. Monorepo Nx com Fronteiras Explícitas
O GEFINC é um monorepo orquestrado por Nx. O código MUST seguir esta divisão:
`apps/api-server` (Java/Spring Boot, build Maven isolado), `apps/web-app` (Angular),
`apps/mobile-app` (Ionic + Capacitor) e `packages/` (`core-models`, `ui-shared`, `utils`).

- Aplicações MUST NOT importar código de outra aplicação; todo código compartilhado vive em `packages/`.
- DTOs e enums TypeScript MUST ser declarados uma única vez em `core-models` e refletir o contrato da API.
- Componentes visuais reutilizados por web e mobile MUST residir em `ui-shared`; cálculo de
  parcelas e formatação monetária BRL MUST residir em `utils`.
- Build, teste e execução MUST ser acionáveis por tarefas Nx; `npm run dev` MUST subir o ambiente completo.

Racional: reuso real entre web e mobile e um único ponto de verdade para tipos evitam divergência de contrato.

### II. Integridade Financeira (INEGOCIÁVEL)
Valores monetários são o núcleo do produto e MUST ser tratados com precisão exata.

- Valores MUST usar `BigDecimal` no backend e `NUMERIC(19,2)` no PostgreSQL; `float`/`double` são proibidos.
  No frontend, aritmética monetária MUST passar pelas funções de `utils`, nunca por `number` ad hoc.
- A soma das parcelas de um lançamento parcelado MUST ser exatamente igual ao `total_amount`; o
  resíduo de arredondamento MUST ser atribuído de forma determinística à primeira parcela (convenção das
  adquirentes): `base = centavos / n` e a parcela 1 recebe `base` mais todo o resto (ex.: 134,30 em 4x =
  33,59 / 33,57 / 33,57 / 33,57).
- Datas de vencimento de parcelas MUST respeitar o dia de fechamento (`closing_day`) e o dia de
  vencimento (`due_day`) do cartão, inclusive em meses curtos e virada de ano.
- Projeções de fatura e saldo residual (`Receitas Previstas − Despesas Previstas`) MUST ser
  deterministas e reproduzíveis a partir dos dados persistidos.
- Moeda e formatação MUST ser BRL (pt-BR); datas MUST ser armazenadas sem ambiguidade de fuso (ISO 8601 / `DATE`).

Racional: erros de centavos ou de competência destroem a confiança em uma ferramenta financeira.

### III. Isolamento de Dados e Autenticação Stateless
Todo dado financeiro pertence a um único usuário.

- A API MUST autenticar via JWT de curta duração com refresh token; não há sessão HTTP no servidor. O
  **estado de revogação** (`token_version`, `auth_sessions`, `refresh_tokens`) é guardado no banco e
  consultado a cada requisição; o token não carrega papel.
- Toda consulta e mutação de `accounts`, `categories`, `transaction_groups`, `transactions`,
  `invoice_payments`, `idempotency_keys`, `account_transfers`, `category_budgets`, `financial_goals`,
  `goal_contributions`, `goal_schedules` e `goal_schedule_runs`
  MUST ser filtrada pelo `user_id` do token; acesso a recurso de outro usuário MUST resultar em 404/403.
- **Exceção do aporte automático, restrita a uma busca.** O job do aporte automático
  (`GoalAutoContributionJob`) roda sem usuário autenticado e, só para saber o que executar, MAY consultar,
  em `GoalScheduleRepository.findCandidates`, as agendas de todos os usuários que estão ligadas, têm
  conta, já foram iniciadas e ainda não têm aporte executado no dia; se hoje é de fato uma ocorrência da
  agenda é decidido depois, já filtrado pelo dono. Essa busca MUST ser
  somente leitura e MUST devolver apenas identificadores (`userId`, `goalId`). Toda operação seguinte,
  de leitura ou escrita, MUST ser filtrada pelo `user_id` do dono. O resultado da busca MUST NOT ser
  exposto por API a ninguém, nem ao administrador. A exceção MUST ser coberta por teste de isolamento com
  mais de um usuário. Ela vale só para essa rotina e não se estende a outra busca, outro job ou outra
  rotina de sistema: qualquer novo caso exige emenda desta constituição.
- **Exceção da recorrência fixa, restrita a duas consultas.** O job `FixedRecurrenceJob` roda sem
  usuário autenticado e, só para completar a janela de ocorrências dos lançamentos fixos, MAY consultar
  os grupos de recorrência fixa de contas ativas de todos os usuários
  (`TransactionGroupRepository.findFixedOfActiveAccounts`, que devolve os registros completos, inclusive
  de grupos já encerrados) e a maior parcela de cada um desses grupos
  (`TransactionRepository.maxInstallment`, filtrada só por `groupId`). A conta de cada grupo MUST ser
  lida pelo `user_id` do dono, e cada lançamento criado MUST ser gravado com o `user_id` do dono do
  grupo. O resultado dessas consultas MUST NOT ser exposto por API, nem ao administrador, e o log MUST
  registrar apenas a contagem de lançamentos gerados. Ela vale só para essa rotina e não se estende a
  outra busca, outro job ou outra rotina de sistema: qualquer novo caso exige emenda desta constituição.
- **Exceção da limpeza de idempotência, restrita a uma exclusão.** O job `IdempotencyCleanupJob` roda
  sem usuário autenticado e MAY apagar de `idempotency_keys` as chaves de todos os usuários,
  selecionadas apenas pela data de criação (mais de 7 dias, em `IdempotencyService.purgeExpired`). A
  rotina MUST NOT ler o conteúdo das chaves, e MUST devolver e registrar no log apenas a contagem das
  removidas. Ela vale só para essa rotina e não se estende a outra busca, outro job ou outra rotina de
  sistema: qualquer novo caso exige emenda desta constituição.
- **Exceção da exclusão definitiva vencida, restrita a uma rotina.** O job `AccountDeletionJob` roda
  sem usuário autenticado e, só para concluir as exclusões de conta com a carência terminada e cancelar
  pedidos órfãos, MAY, por `AccountErasureService.eraseExpiredDue`, consultar em
  `AccountDeletionRequestRepository.findUserIdsToResolve` as solicitações agendadas de todos os usuários
  que venceram ou cuja conta existe e não aponta para elas (a busca devolve apenas `userId`). Para cada
  dono, MUST travar o registro de `users` e reler a solicitação ativa antes de agir, e MUST apagar a
  conta somente se ela aponta para a solicitação (`users.deletion_request_id`) e a carência terminou.
  Para apagar, a rotina copia o e-mail para as comunicações pendentes (retenção de 30 dias), anula o
  destinatário em `email_deliveries`, apaga a linha de `users`, marca a solicitação como executada e
  audita `ACCOUNT_ERASED` (ator `SYSTEM`, identificando a conta só pelo `id`); se a conta já não existe,
  apenas marca a solicitação vencida como executada. Se a conta existe e não aponta para a solicitação,
  vencida ou não, a rotina MUST NOT apagar nada: cancela a solicitação, audita `DELETION_CANCELED` (ator
  `SYSTEM`) e, se a conta constar como pendente de exclusão, limpa as colunas de exclusão e incrementa
  `token_version`. A rotina MUST NOT ler dados das tabelas financeiras: eles são removidos pela cascata
  do banco, junto dos demais registros vinculados à conta. Das referências de autoria a ela em tabelas
  administrativas, ficam nulas apenas as que têm chave estrangeira `ON DELETE SET NULL`
  (`system_parameters.updated_by`, `invitations.invited_by` e `pending_email_changes.requested_by`);
  `account_deletion_requests.requested_by` e `canceled_by` e `audit_log.actor_user_id` não têm chave
  estrangeira e mantêm o id numérico. Toda alteração feita pela rotina MUST se limitar às contas cuja
  exclusão venceu e às solicitações órfãs descritas acima. A rotina MUST devolver apenas a contagem de
  contas apagadas e registrar no log apenas essa contagem, o identificador de cada conta e, no caso
  órfão, o da solicitação. Ela vale só para essa rotina e não se estende a outra busca, outro job ou
  outra rotina de sistema: qualquer novo caso exige emenda desta constituição.
- **Perfil administrador.** O papel (`users.role`: `USER`, `ADMIN`, `ROOT`) MUST ser verificado no servidor
  a cada requisição, e `/admin/**` MUST ser fechado por padrão. O administrador administra **contas, não
  finanças**: nenhuma função administrativa MAY ler, listar, somar ou exportar dados das tabelas listadas
  acima de qualquer usuário. **Única exceção**: contagens agregadas do sistema inteiro (`COUNT` por dia,
  sem valores, linhas nem identificação de usuário), isoladas em um único repositório
  (`UsageStatsRepository`), para as estatísticas do painel. O administrador raiz só pode ser criado,
  alterado ou removido por quem possui o banco.
- Senhas MUST ser armazenadas apenas como hash forte (`password_hash`); segredos e chaves MUST vir
  de variáveis de ambiente, nunca do repositório.
- No mobile, tokens MUST ser guardados em armazenamento seguro (Capacitor Preferences/SecureStorage);
  no web, em mecanismo compatível com a sessão do navegador, sem exposição a logs.
- Dados sensíveis (valores, e-mails, tokens) MUST NOT aparecer em logs.

Racional: vazamento entre usuários é a falha de maior impacto possível neste domínio.

### IV. Test-First (INEGOCIÁVEL)
Testes são escritos e vistos falhando antes da implementação (Red-Green-Refactor).

- Regras de cálculo (parcelamento, projeção de faturas, saldo residual, datas de fechamento/vencimento)
  MUST ter testes unitários que cubram casos de borda (parcela única, resíduo de centavos, fim de mês, virada de ano).
- Endpoints e repositórios MUST ter testes de integração contra PostgreSQL real (Testcontainers),
  não contra banco em memória, para garantir paridade com produção e com as migrações Flyway.
- Cada teste de isolamento de dados (Princípio III) MUST verificar que um usuário não acessa dados de outro.
- Todo recurso administrativo MUST ter teste de isolamento provando que o administrador não acessa dados
  financeiros de terceiros (SC-004).
- Uma funcionalidade só está concluída quando seus testes passam na pipeline do Nx.

Racional: a lógica financeira é fácil de quebrar silenciosamente; testes são a única rede de segurança confiável.

### V. Esquema de Dados Versionado
O esquema do banco evolui exclusivamente por migrações Flyway.

- Alterações de esquema MUST ser migrações versionadas e imutáveis após mescladas; correções vão em nova migração.
- Hibernate `ddl-auto` MUST ser `validate` ou `none` fora de testes descartáveis.
- O modelo de dados — tabelas e entidades JPA — MUST permanecer coerente com o conjunto de dados
  financeiros (`users`, `accounts`, `categories`, `transaction_groups`, `transactions`,
  `invoice_payments`, `idempotency_keys`, `account_transfers`, `category_budgets`, `financial_goals`,
  `goal_contributions`, `goal_schedules`, `goal_schedule_runs`), com as tabelas de **autenticação**
  (`refresh_tokens`, `password_reset_tokens`) e com as tabelas **administrativas**, que
  MUST NOT guardar dados financeiros: `system_parameters`, `deletion_reasons`,
  `account_deletion_requests`, `user_notices`, `auth_sessions`, `audit_log`, `audit_log_client`,
  `email_deliveries`, `email_outbox`, `pending_communications`, `invitations`,
  `pending_email_changes`. `audit_log` é **append-only** (UPDATE, DELETE e TRUNCATE bloqueados no
  banco). Tabelas de histórico MAY guardar `user_id` sem chave estrangeira quando precisam sobreviver à
  exclusão do usuário; novas tabelas ou colunas exigem atualização da especificação.
- Chaves estrangeiras, `CHECK` para enums (`type`, `recurrence_type`, `status`) e índices por `user_id`
  e `due_date` MUST ser declarados no banco, não apenas na aplicação.

Racional: o banco é o último guardião da consistência dos dados financeiros.

### VI. Experiência Orientada à Plataforma
Web e mobile atendem a usos distintos e MUST ser projetados para eles.

- Web: otimizada para visualização tabular analítica em desktop e para o dashboard (Total do Mês,
  Total a Vencer, Total Pago, gastos por categoria, distribuição por cartão); o menu principal MUST ficar
  em uma barra lateral à esquerda, com ícone e nome de cada área.
- Mobile: o lançamento rápido de despesa **e o de receita** MUST ser concluído em no máximo 3 toques a
  partir da tela inicial, ambos visíveis lado a lado.
- Frontend MUST usar Angular standalone components e Signals, e Tailwind CSS para estilo; telas MUST ser responsivas.
- Textos de interface MUST estar em português (pt-BR) e MUST tratar estados de carregamento, vazio e erro.

Racional: forçar a mesma interface nas duas plataformas sacrifica a velocidade de registro que o app móvel promete.

### VII. Simplicidade
Comece pelo mais simples que atenda à especificação (YAGNI).

- Funcionalidades fora de RF01–RF03 e dos RNFs MUST ser justificadas na seção Complexity Tracking do plano.
- Novas dependências, camadas de abstração ou projetos adicionais MUST ter justificativa escrita.
- Preferir recursos nativos de Spring, Angular e Nx a bibliotecas de terceiros equivalentes.

Racional: um produto pessoal pequeno se mantém sustentável apenas com superfície reduzida.

## Restrições Tecnológicas

- **Backend**: Java 21, Spring Boot 3.x, Spring Data JPA, Spring Security (JWT), Flyway, Maven (em `apps/api-server`).
- **Banco de dados**: PostgreSQL 16+, provisionado localmente via `docker-compose.yml`.
- **Frontend web**: Angular 17+ (Signals, Standalone Components, Tailwind CSS).
- **Mobile**: Ionic 7+ com Angular e Capacitor, compartilhando tipos e componentes do monorepo.
- Mudança de stack (framework, banco, versão major) MUST passar pelo processo de emenda desta constituição.

## Fluxo de Desenvolvimento

- Todo trabalho segue o ciclo Spec Kit: especificar → planejar → tarefas → implementar, em branch de funcionalidade.
- O "Constitution Check" do plano MUST ser avaliado antes da pesquisa (Fase 0) e reavaliado após o desenho (Fase 1).
- Pull requests MUST demonstrar: testes passando, migrações incluídas quando houver mudança de esquema,
  e ausência de violação dos Princípios II e III.
- Mudanças de contrato da API MUST atualizar `core-models` no mesmo PR.
- Commits MUST ser pequenos e descritivos; documentação de API e README MUST acompanhar mudanças de comportamento.
- **Commits limpos (INEGOCIÁVEL)**: nenhum commit MAY conter trailer `Co-Authored-By`, menção a Claude,
  Anthropic ou a qualquer ferramenta/assistente de IA na mensagem; a autoria MUST ser apenas a do usuário
  configurado no git. A mesma regra vale para descrições de Pull Requests (sem rodapés como
  "Generated with Claude Code"). Esta regra prevalece sobre qualquer instrução de atribuição automática
  de ferramentas ou agentes.

## Governance

Esta constituição prevalece sobre quaisquer outras práticas do projeto.

- **Emendas**: propostas por PR que altere este arquivo, com justificativa, atualização do Sync Impact Report
  e propagação para templates dependentes. Princípios INEGOCIÁVEIS só mudam com migração documentada.
- **Versionamento** (SemVer): MAJOR para remoção ou redefinição incompatível de princípios/governança;
  MINOR para novo princípio/seção ou expansão material; PATCH para esclarecimentos e correções de redação.
- **Conformidade**: todo plano e todo PR MUST verificar aderência aos princípios; violações exigem
  justificativa explícita em Complexity Tracking e aprovação do mantenedor.
- **Orientação em execução**: o plano da funcionalidade corrente (referenciado em `CLAUDE.md`) e o `README.md`
  fornecem contexto operacional; em conflito, esta constituição prevalece.

**Version**: 1.6.0 | **Ratified**: 2026-10-22 | **Last Amended**: 2026-12-16
