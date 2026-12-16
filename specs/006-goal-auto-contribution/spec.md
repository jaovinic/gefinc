# Feature Specification: Metas que movimentam contas e aporte automático

**Feature Branch**: `feat/goal-auto-contribution` (aporte automático; as fases 1 e 2 saíram em `fix/budgets-goals-ui-audit`)
**Created**: 2026-12-14
**Status**: Aprovada e implementada (aguardando release)
**Input**: "Aportar numa meta deve tirar o dinheiro de uma conta, resgatar deve devolvê-lo a uma conta, e a meta deve poder
receber um valor automaticamente numa frequência que eu escolher."

## Contexto

Hoje a meta (feature de metas financeiras, `V27__financial_goals.sql`) guarda um histórico de aportes e resgates que **não
mexe em saldo algum**. O dinheiro só se move quando a meta tem uma "conta de reserva" vinculada e o usuário escolhe gerar uma
transferência; mesmo assim o valor continua somando no Saldo Geral, agora na conta de reserva. Sem a transferência, a meta é
só uma anotação.

Esta feature muda o papel da meta: **o cofrinho é a própria meta**. Aporte sai de uma conta, resgate volta para uma conta, e o
que está guardado na meta não soma no Saldo Geral. Não há conta de reserva de destino e **nenhum aporte ou resgate cria
transferência**: a meta não se acopla às transferências. A meta continua podendo existir sem conta nenhuma.

O dono do produto informou que **ninguém usou o módulo de metas ainda**: não há aportes antigos em produção e nada precisa ser
convertido. Se existir alguma linha de teste ou desenvolvimento, a migração a mantém como anotação sem efeito em saldo (ver
[data-model.md](./data-model.md)); nenhum saldo muda na atualização.

Também entram o **aporte automático** (valor, frequência, data de início e conta) e a possibilidade de **excluir** um aporte ou
resgate.

**Vocabulário**: um valor guardado na meta é **de conta** (saiu de uma conta conhecida) ou **externo** (nunca saiu de conta: o
saldo inicial informado na criação da meta e, se houver, anotações de teste anteriores a esta feature).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Aportar e resgatar movimentando uma conta (Priority: P1)

A pessoa escolhe a meta, informa o valor e a conta (PF ou PJ). O aporte debita a conta na hora; o resgate credita a conta.

**Why this priority**: é o valor central; sem ele o saldo das contas e o da meta contam o mesmo dinheiro duas vezes.

**Independent Test**: com uma conta de R$ 1.000,00, aportar R$ 300,00: conta R$ 700,00, meta R$ 300,00, Saldo Geral
R$ 700,00. Resgatar R$ 100,00: conta R$ 800,00, meta R$ 200,00.

**Acceptance Scenarios**:

1. **Given** uma meta ativa e uma conta com saldo suficiente, **When** o usuário aporta, **Then** o saldo da conta e o Saldo Geral
   caem, o total da meta sobe e nenhum lançamento, receita, despesa ou transferência é criado.
2. **Given** uma conta com R$ 50,00, **When** o usuário tenta aportar R$ 80,00, **Then** o aporte é recusado com mensagem que diz
   quanto há e quanto é necessário; nada muda (não há débito parcial).
3. **Given** uma receita ou transferência com data futura, ou uma despesa pendente, **When** o sistema avalia o saldo suficiente,
   **Then** considera só o saldo realizado até hoje, sem pendências.
4. **Given** o formulário de aporte, **When** ele abre, **Then** não há campo de data nem agendamento: o aporte é sempre de hoje.
5. **Given** um resgate, **When** o usuário confirma, **Then** informa apenas valor e conta de destino (bancária ou dinheiro,
   ativa); a opção de não movimentar conta não existe, nem para valor externo.
6. **Given** uma meta com saldo inicial ainda não resgatado, **When** o usuário abre o resgate, **Then** a tela avisa quanto da
   meta nunca saiu de uma conta, que ao resgatar o dinheiro **entra** na conta escolhida e que, se ele não existe de fato, é
   possível excluir o registro em vez de resgatar. Os resgates consomem primeiro o saldo inicial: com saldo inicial de
   R$ 500,00, resgate de R$ 500,00 e novo aporte de R$ 300,00 da conta A, o aviso não aparece, porque os R$ 300,00 saíram da conta A.
7. **Given** um resgate maior que o total da meta, **When** enviado, **Then** é recusado.
8. **Given** a criação de uma meta, **When** o usuário informa um saldo inicial, **Then** ele entra na meta sem sair de conta
   alguma. Depois da criação não há como registrar valor sem conta.
9. **Given** aportes e resgates num mês, **When** o usuário abre o fluxo de caixa mensal, **Then** o mês mostra "Guardado em
   metas" (saída) e "Resgatado de metas" (entrada), separados das receitas e despesas previstas.
10. **Given** um mês já encerrado, **When** o usuário abre o fluxo de caixa diário, **Then** o aporte aparece como saída e o
    resgate como entrada no dia. No mês corrente o diário começa hoje e lista só pendências, como para qualquer item já
    realizado: o movimento de hoje está no saldo de abertura.
11. **Given** um aplicativo instalado em versão antiga, **When** tenta aportar ou resgatar, **Then** a operação é recusada com
    mensagem que pede a atualização.

---

### User Story 2 - Não perder histórico nem dinheiro ao excluir meta ou conta (Priority: P1)

**Why this priority**: excluir uma meta ou conta hoje poderia reescrever saldos passados.

**Independent Test**: tentar excluir uma meta com dinheiro e uma conta que já movimentou meta: ambas recusadas.

**Acceptance Scenarios**:

1. **Given** uma meta com total maior que zero, **When** o usuário tenta excluí-la, **Then** é recusado com aviso para resgatar
   antes (meta concluída ou arquivada precisa ser reativada para resgatar).
2. **Given** uma meta zerada, **When** excluída, **Then** some das listas e do painel, e os saldos (atuais e passados) não mudam.
3. **Given** uma conta que já movimentou uma meta, **When** o usuário tenta excluí-la, **Then** é recusado; pode inativar.

---

### User Story 3 - Excluir um aporte ou resgate (Priority: P1)

A pessoa exclui uma movimentação lançada por engano e o dinheiro volta para onde estava.

**Why this priority**: não há edição; excluir e refazer é o único jeito de corrigir.

**Independent Test**: aportar R$ 500,00, excluir o aporte: conta e meta voltam ao estado anterior.

**Acceptance Scenarios**:

1. **Given** um aporte de R$ 500,00 e um resgate de R$ 400,00, **When** o usuário tenta excluir o de R$ 500,00, **Then** é recusado
   (a meta tem R$ 100,00 e seriam necessários R$ 500,00).
2. **Given** uma meta com aportes que somam R$ 500,00 (um deles de R$ 100,00) e um resgate de R$ 400,00, **When** o usuário exclui
   o aporte de R$ 100,00, **Then** é permitido e a meta fica com R$ 0,00.
3. **Given** um resgate, **When** o usuário o exclui e a conta de destino não tem saldo para devolver o valor, **Then** é recusado
   com mensagem que diz quanto há e quanto é necessário.
4. **Given** uma conta já negativa, **When** uma exclusão só a credita (exclusão de aporte), **Then** é permitida: só a conta que
   seria debitada é verificada.
5. **Given** uma movimentação existente, **When** o usuário procura editá-la, **Then** não há essa opção.
6. **Given** um aporte excluído, **When** a exclusão é feita, **Then** o dinheiro volta à conta de onde saiu, mesmo que o
   automático da meta aponte para outra conta.
7. **Given** um saldo inicial de R$ 500,00, um resgate de R$ 500,00 para a conta B e um aporte novo de R$ 300,00 da conta A,
   **When** o usuário tenta excluir o saldo inicial, **Then** é recusado (a meta tem R$ 300,00 e seriam necessários R$ 500,00).
   Excluindo antes o resgate (se a conta B tiver saldo para devolvê-lo), passa a ser permitido.
8. **Given** uma meta concluída ou arquivada, **When** o usuário exclui uma movimentação, **Then** é permitido sem reativar.
9. **Given** uma anotação anterior a esta feature (sem efeito em saldo), **When** o usuário a exclui, **Then** só o total da meta
   é verificado; nenhuma conta nem transferência muda.

---

### User Story 4 - Aporte automático (Priority: P2)

A pessoa define valor, frequência (diária, semanal, a cada 15 dias ou mensal), data de início e conta. O sistema aporta sozinho.

**Why this priority**: depende da razão das histórias 1 a 3.

**Independent Test**: criar automático de R$ 10,00 diário com início hoje: o aporte acontece ao salvar; no dia seguinte, outro.

**Acceptance Scenarios**:

1. **Given** um automático com início hoje e saldo suficiente, **When** o usuário salva, **Then** o aporte de hoje é feito na hora.
2. **Given** uma ocorrência sem saldo, **When** o dia chega, **Then** o sistema tenta de novo de hora em hora até haver saldo; se o
   dia acabar, a ocorrência é pulada, sem acumular e sem débito parcial, e a partir do dia seguinte o app avisa (cenários 12
   a 14).
3. **Given** um automático ativo e a meta acima do valor-alvo, **When** chega a ocorrência, **Then** o aporte é feito normalmente e
   o status da meta não muda sozinho.
4. **Given** o aporte do dia já executado, **When** o usuário exclui o aporte, edita a agenda ou remove e recria o automático no
   mesmo dia, **Then** não há novo débito naquele dia.
5. **Given** a meta arquivada ou concluída manualmente, **When** isso ocorre, **Then** o automático é desligado; reativar a meta não
   o religa. Enquanto a meta não está ativa, ligar o automático é recusado.
6. **Given** a conta do automático excluída ou inativada, **When** isso ocorre, **Then** o automático não executa e mostra um
   aviso; reativada a conta, ele volta a executar, a menos que tenha sido pausado. Com a conta inativa o usuário **pode pausar**
   (mantendo a mesma conta), e o que foi pausado continua pausado depois da reativação; ligar, ou trocar para outra conta
   inativa, é recusado.
7. **Given** uma meta com automático (ativo ou pausado) e conta vinculada utilizável, **When** o usuário resgata, **Then** o destino
   é obrigatoriamente essa conta, inclusive para valores aportados de outras contas.
8. **Given** um automático, **When** o usuário o **remove** (diferente de pausar), **Then** nada mais é executado e o próximo
   resgate tem destino livre. Remover é permitido também em meta concluída ou arquivada.
9. **Given** uma meta sem automático, ou com a conta vinculada excluída ou inativa, **When** o usuário resgata, **Then** escolhe
   a conta.
10. **Given** um cartão, um crediário ou uma conta inativa, **When** o usuário tenta defini-los como conta do automático, **Then**
    é recusado.
11. **Given** usuário suspenso ou com exclusão de conta pendente, **When** chega a ocorrência, **Then** nada é executado.
12. **Given** ocorrências puladas por falta de saldo em dias anteriores a hoje, **When** o usuário entra no app e abre o painel
    do mês, **Then** um toast avisa que houve aporte automático não realizado e leva à tela de Metas.
13. **Given** o mesmo caso, **When** o usuário abre a tela de Metas, **Then** há um aviso por meta, com a quantidade de dias
    pulados e o último deles, que permanece até ser descartado, mesmo com aporte posterior, automático pausado, editado ou
    removido, ou meta concluída ou arquivada. Ele só some sem descarte se a meta for excluída.
14. **Given** um aviso descartado, **When** uma nova ocorrência é pulada depois, **Then** o app volta a avisar, só dos dias
    novos.

### Edge Cases

- **Semanal** repete no mesmo dia da semana do início; **a cada 15 dias** conta a partir do início; **mensal** nos dias 29 a 31 usa o
  último dia do mês mais curto e volta ao dia original nos meses seguintes.
- **Sistema fora do ar o dia inteiro**: a ocorrência daquele dia é perdida, sem recuperação nem aviso retroativo (sem tentativa
  não há registro de dia pulado).
- **Descarte**: vale até o último dia que a pessoa viu; um dia pulado depois disso continua avisado, e uma data futura não
  descarta de antemão. Repetir o descarte não muda nada. Descartar exige conexão.
- **Saldo que chega tarde**: as tentativas são às :05 de cada hora, a última às 23:05. Saldo que só exista depois disso não é
  usado e a ocorrência é pulada.
- **Dois aportes simultâneos** na mesma conta (manual e automático, ou duas metas): o segundo enxerga o débito do primeiro; a
  conta não fica negativa por operação de meta.
- **Despesas e transferências comuns** continuam como hoje e podem deixar a conta negativa: "nada negativo" vale para operações de
  meta.
- **Conta inativa**: não recebe aporte nem resgate. Excluir uma movimentação funciona mesmo com a conta inativa.
- **Meta arquivada ou concluída**: não aceita aporte nem resgate (regra atual); para resgatar é preciso reativar. Excluir
  movimentação e remover o automático **não** exigem reativação.
- **Meta excluída**: responde como inexistente; suas movimentações não são acessíveis.
- **Exclusão de movimentação e saldos passados**: excluir uma movimentação reescreve o histórico de saldos passados (o fluxo de
  caixa e os saldos de dias anteriores mudam). A verificação de saldo da exclusão usa **só o saldo de hoje**; por isso um dia
  passado pode ficar negativo retroativamente, e isso é aceito.
- **Transferências**: a meta não cria, edita nem exclui transferências, e as transferências não conhecem metas. Transferências
  feitas antes desta feature continuam como qualquer outra transferência, independentes da meta.
- **Linhas anteriores a esta feature** (só dados de teste ou desenvolvimento): viram anotação sem efeito em saldo, contam no
  total da meta e podem ser excluídas; nenhum saldo muda na atualização.
- **Resgate de saldo inicial**: credita a conta escolhida (o dinheiro entra na conta); os resgates consomem primeiro o saldo
  inicial para fins do aviso (ver cenário 6 da História 1).
- **Prazo** anterior a hoje é recusado ao criar ou alterar. Um prazo antigo já gravado e não alterado continua aceito.
- **Sem conexão**: aportes, resgates, exclusões e automático são recusados; a consulta usa a cópia local.
- **Reenvio** da mesma requisição não duplica aporte nem exclusão.
- **Isolamento**: meta, conta, movimentação ou agenda de outro usuário responde como inexistente.

## Requirements *(mandatory)*

### Functional Requirements

**Meta e razão**

- **FR-001**: A meta DEVE poder existir sem conta vinculada; o cadastro da meta não tem mais campo de conta.
- **FR-002**: Valor de conta guardado em metas NÃO DEVE somar no Saldo Geral nem no saldo da conta de origem.
- **FR-003**: Saldo Geral, visão PF/PJ e painel DEVEM refletir aportes e resgates (os widgets PF/PJ não mudam de formato). O fluxo
  de caixa DEVE mostrá-los como saída e entrada: no mensal em "Guardado em metas" e "Resgatado de metas", no diário de meses
  passados no dia do movimento, sem somá-los a receitas e despesas previstas.
- **FR-004**: Aporte manual DEVE exigir conta bancária ou em dinheiro ativa (PF ou PJ), ser datado de hoje e exigir saldo
  suficiente (realizado até hoje, sem pendências).
- **FR-005**: Saldo inicial sem conta DEVE ser aceito somente na criação da meta.
- **FR-006**: Resgate DEVE ter uma conta de destino bancária ou em dinheiro ativa, gera uma única movimentação, é datado de hoje
  e não pode exceder o total da meta.
- **FR-007**: Se a meta tem aporte automático (ativo ou pausado) com conta vinculada ativa, todo resgate DEVE ir para essa conta.
  Caso contrário o usuário escolhe.
- **FR-008**: A tela de resgate DEVE avisar quando a meta ainda tem saldo inicial não resgatado (resgates consomem primeiro o
  saldo inicial) e oferecer a exclusão do registro como alternativa; por isso a exclusão de movimentação (FR-010) é entregue na
  mesma release da tela de resgate.
- **FR-009**: Aportes e resgates NÃO DEVEM criar, alterar nem excluir transferências, e nenhuma transferência DEVE ficar ligada a
  uma meta.

**Exclusão**

- **FR-010**: O usuário DEVE poder excluir um aporte ou resgate, em qualquer status da meta. A exclusão DEVE ser recusada se
  deixar negativo o total da meta ou a conta que ela debita (só a exclusão de um resgate debita conta), informando quanto há e
  quanto é necessário. Excluir um aporte devolve o valor à conta de onde saiu. Excluir uma movimentação reescreve o histórico de
  saldos passados, e a verificação usa só o saldo de hoje: um dia passado pode ficar negativo retroativamente.
- **FR-011**: Não DEVE existir edição de aporte ou resgate.
- **FR-012**: Meta com dinheiro NÃO DEVE ser excluída; a exclusão de meta é lógica e preserva o histórico de saldos.
- **FR-013**: Conta que já movimentou meta NÃO DEVE ser excluída, só inativada.

**Dados anteriores à feature**

- **FR-014**: A atualização DEVE manter qualquer linha de movimentação já existente como anotação sem efeito em saldo, contando
  no total da meta, sem alterar nenhum saldo, total de meta ou transferência.

**Aporte automático**

- **FR-015**: Cada meta DEVE ter no máximo um aporte automático, com valor maior que zero, frequência (diária, semanal, a cada 15
  dias, mensal), data de início (hoje ou futura ao definir ou alterar), conta bancária ou em dinheiro ativa e indicador de ligado.
- **FR-016**: O automático DEVE executar só no dia da ocorrência e com saldo; sem saldo, tenta de novo de hora em hora e, ao fim do
  dia, pula, sem acumular e sem débito parcial.
- **FR-017**: O automático NÃO DEVE depender do valor-alvo.
- **FR-018**: Cada ocorrência DEVE ser debitada no máximo uma vez.
- **FR-019**: Concluir ou arquivar a meta manualmente DEVE desligar o automático; reativar não religa; ligar o automático de meta
  não ativa DEVE ser recusado.
- **FR-020**: O usuário DEVE poder remover o automático (diferente de pausar), em qualquer status da meta; depois disso o destino do
  resgate é livre.
- **FR-021**: Conta do automático excluída ou inativa DEVE impedir a execução, com aviso; a inativa reativada volta a executar,
  salvo se o usuário tiver pausado. Pausar DEVE ser aceito com a conta inativa, desde que a conta gravada não mude.
- **FR-022**: Usuário suspenso ou com exclusão pendente NÃO DEVE ter aportes executados.
- **FR-023**: Avisos (ocorrência sem saldo, automático pausado) DEVEM aparecer somente dentro do app, sem notificação push nem
  do sistema operacional, no web e no celular.
- **FR-024**: Automáticos futuros NÃO DEVEM entrar nas projeções de fluxo de caixa.

**Geral**

- **FR-025**: Prazo de meta anterior a hoje DEVE ser recusado.
- **FR-026**: O status da meta NÃO DEVE mudar sozinho ao atingir o valor-alvo.
- **FR-027**: Versões antigas do app DEVEM receber recusa com pedido de atualização ao aportar ou resgatar.
- **FR-028**: Escritas de meta DEVEM continuar recusadas sem conexão.
- **FR-029**: O aviso de ocorrência pulada por falta de saldo, dos dias anteriores a hoje, DEVE permanecer na tela de Metas, um
  por meta, até o usuário descartá-lo, e só a exclusão da meta o remove sem descarte.
- **FR-030**: Havendo aviso não descartado, o painel do mês DEVE mostrar um toast depois da entrada no app.

### Key Entities

- **Meta**: objetivo com valor-alvo, prazo opcional e status. Seu total é a soma das movimentações. Pode ser excluída logicamente.
- **Movimentação de meta**: aporte (positivo) ou resgate (negativo) com data, financiamento (conta ou externo), conta quando
  houver e origem (manual, automático, saldo inicial, anterior à feature).
- **Agenda de aporte automático**: valor, frequência, início, conta e ligado, no máximo uma por meta.
- **Execução de ocorrência**: registro de que um dia da agenda foi debitado ou ficou sem saldo, e de quando o aviso do dia sem
  saldo foi descartado.

## Success Criteria *(mandatory)*

- **SC-001**: Aplicar a atualização não muda nenhum saldo de conta, nenhum total de meta e nenhuma transferência, com ou sem linhas
  de movimentação preexistentes.
- **SC-002**: Aporte, resgate e exclusão de movimentação de conta não alteram a soma "saldo das contas mais total das metas". Só a
  alteram: criar saldo inicial e excluir um registro externo (saldo inicial ou anotação anterior).
- **SC-003**: Nenhuma operação de meta deixa total de meta, nem saldo de conta, negativo (nem mais negativo do que já estava).
- **SC-004**: Nenhuma ocorrência é debitada mais de uma vez, mesmo com execuções repetidas ou simultâneas.
- **SC-005**: Uma ocorrência é executada na primeira tentativa horária do dia em que houver saldo (às :05, a última às 23:05).
- **SC-006**: Toda recusa por saldo informa quanto há e quanto é necessário.

## Assumptions

- Fuso de negócio `America/Sao_Paulo` para "hoje".
- Instância única da API (como hoje); a versão anterior é parada antes de a nova subir.
- O automático roda também durante o modo de manutenção, como os demais jobs.
- Sugestão mensal, ritmo e percentual da meta continuam calculados como hoje.
- Resgatar saldo inicial credita a conta escolhida (decisão do dono do produto, já ciente).
- Ninguém usou o módulo de metas até agora (informação do dono do produto): não há aportes antigos em produção a converter.
- Concluir ou arquivar desliga o automático e prazo no passado é recusado (já informados e aceitos).
- Boa prática de implantação, sem decisão pendente: backup do banco antes de publicar a migração.

## Pendências de produto

Nenhuma em aberto.

## Out of Scope

- Agendar aporte manual futuro, editar movimentações, conta de reserva de destino, acoplamento com transferências, conversão de
  aportes antigos, rendimento sobre o valor guardado, avisos por e-mail, notificação push ou do sistema operacional, mais de um
  automático por meta.
