# Feature Specification: Metas que movimentam contas e aporte automático

**Feature Branch**: `fix/budgets-goals-ui-audit` (a pedido do dono do produto, sem branch nova)
**Created**: 2026-12-14
**Status**: Draft (aguardando revisão)
**Input**: "Aportar numa meta deve tirar o dinheiro de uma conta, resgatar deve devolvê-lo a uma conta, e a meta deve poder
receber um valor automaticamente numa frequência que eu escolher."

## Contexto

Hoje a meta (feature de metas financeiras, `V27__financial_goals.sql`) guarda um histórico de aportes e resgates que **não
mexe em saldo algum**. O dinheiro só se move quando a meta tem uma "conta de reserva" vinculada e o usuário escolhe gerar uma
transferência; mesmo assim o valor continua somando no Saldo Geral, agora na conta de reserva. Sem a transferência, a meta é
só uma anotação.

Esta feature muda o papel da meta: **o cofrinho é a própria meta**. Aporte sai de uma conta, resgate volta para uma conta, e o
que está guardado na meta não soma no Saldo Geral. Não há conta de reserva de destino. A meta continua podendo existir sem
conta nenhuma.

A regra vale também para o passado: **aportes antigos feitos por transferência passam para a meta**, isto é, deixam de contar no
saldo da conta de reserva. Quando a conta não tem mais esse saldo, o registro fica como está, sem alterar saldo algum.

Também entram o **aporte automático** (valor, frequência, data de início e conta) e a possibilidade de **excluir** um aporte ou
resgate.

**Vocabulário**: um valor guardado na meta é **de conta** (saiu de uma conta conhecida) ou **externo** (nunca saiu de conta:
saldo inicial, anotação sem transferência, transferência já excluída ou registro antigo que não pôde passar para a meta).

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
   ativa); a opção de não movimentar conta não existe, nem para valores externos.
6. **Given** uma meta com valor externo, **When** o usuário abre o resgate, **Then** a tela avisa quanto ainda nunca saiu de uma
   conta, que ao resgatar o dinheiro **entra** na conta escolhida e que, se ele não existe de fato, é possível excluir o registro
   em vez de resgatar. O valor externo é calculado em ordem cronológica e **cai** quando um resgate o consome (o resgate consome
   antes a parte de conta): com saldo inicial de R$ 500,00, resgate de R$ 500,00 e novo aporte de R$ 300,00 da conta A, o aviso
   não aparece, porque os R$ 300,00 saíram da conta A.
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

### User Story 2 - Aportes antigos por transferência passam para a meta (Priority: P1)

Na atualização, o valor de aportes antigos feitos por transferência deixa de contar no saldo da conta de reserva e fica só na
meta, desde que a conta ainda tenha esse saldo.

**Why this priority**: sem isso o mesmo dinheiro continua contado duas vezes para quem já usa metas.

**Independent Test**: meta com R$ 500,00 aportados por transferência para a Poupança, Poupança com R$ 500,00: atualizar.
Poupança R$ 0,00, meta R$ 500,00, Saldo Geral R$ 500,00 menor.

**Acceptance Scenarios**:

1. **Given** o exemplo acima, **When** a atualização é aplicada, **Then** só a conta de reserva muda (cai R$ 500,00); o total da
   meta e as demais contas ficam iguais.
2. **Given** um único aporte antigo de R$ 500,00 e a conta de reserva com R$ 300,00, **When** aplicada, **Then** nada muda: o
   registro fica externo e nenhum saldo é alterado.
3. **Given** aportes antigos de R$ 200,00 e depois R$ 300,00 e a conta com R$ 300,00, **When** aplicada, **Then** passa o de
   R$ 200,00 (registro inteiro, o mais antigo que cabe), o de R$ 300,00 fica externo e a conta fica com R$ 100,00.
4. **Given** um aporte antigo de R$ 500,00 e um resgate antigo de R$ 200,00, ambos por transferência com a mesma conta de
   reserva, **When** aplicada, **Then** vale o líquido: a conta cai R$ 300,00.
5. **Given** duas metas com R$ 500,00 cada na mesma conta, que tem R$ 500,00, **When** aplicada, **Then** passa a meta criada
   primeiro; a outra fica externa; a conta não fica negativa.
6. **Given** um aporte antigo por transferência e um resgate antigo anotado sem transferência, **When** aplicada, **Then** nunca
   sai da conta mais do que o total atual da meta.
7. **Given** transferências antigas geradas por aportes, **When** aplicada, **Then** todas permanecem e continuam ligadas aos
   registros.
8. **Given** a atualização já aplicada, **When** o sistema reinicia, mesmo que a conta tenha recebido dinheiro depois, **Then**
   nada mais é convertido.
9. **Given** um aporte antigo com data futura (transferência não realizada), **When** aplicada, **Then** passa para a meta sem
   exigir saldo; o saldo de hoje não muda e, na data, a transferência credita a conta de reserva e a razão a debita, com saldo
   líquido zero nessa data.
10. **Given** saldo inicial, anotações sem transferência e registros cuja transferência já foi excluída, **When** aplicada,
    **Then** ficam externos e nenhum saldo muda por causa deles.
11. **Given** um aporte antigo de R$ 500,00 (data passada) e um resgate antigo de R$ 500,00 por transferência da reserva `P` para
    a conta `A` com data **futura**, **When** aplicada, **Then** nada é convertido: o resgate futuro nunca é convertido (fica
    externo), mas conta no teto (total da meta, R$ 0,00), e o aporte de R$ 500,00 excede esse teto. Nenhum dinheiro some do Saldo
    Geral até a data do resgate.

---

### User Story 3 - Não perder histórico nem dinheiro ao excluir meta ou conta (Priority: P1)

**Why this priority**: excluir uma meta ou conta hoje poderia reescrever saldos passados.

**Independent Test**: tentar excluir uma meta com dinheiro e uma conta que já movimentou meta: ambas recusadas.

**Acceptance Scenarios**:

1. **Given** uma meta com total maior que zero, **When** o usuário tenta excluí-la, **Then** é recusado com aviso para resgatar
   antes (meta concluída ou arquivada precisa ser reativada para resgatar).
2. **Given** uma meta zerada, **When** excluída, **Then** some das listas e do painel, e os saldos (atuais e passados) não mudam.
3. **Given** uma conta que já movimentou uma meta, **When** o usuário tenta excluí-la, **Then** é recusado; pode inativar.

---

### User Story 4 - Excluir um aporte ou resgate (Priority: P1)

A pessoa exclui uma movimentação lançada por engano e o dinheiro volta para onde estava.

**Why this priority**: não há edição; excluir e refazer é o único jeito de corrigir.

**Independent Test**: aportar R$ 500,00, excluir o aporte: conta e meta voltam ao estado anterior.

**Acceptance Scenarios**:

1. **Given** um aporte de R$ 500,00 e um resgate de R$ 400,00, **When** o usuário tenta excluir o de R$ 500,00, **Then** é recusado
   (a meta tem R$ 100,00 e seriam necessários R$ 500,00).
2. **Given** uma meta com R$ 500,00 (um dos aportes de R$ 100,00) e um resgate posterior de R$ 400,00, **When** o usuário exclui o
   aporte de R$ 100,00, **Then** é permitido e a meta fica com R$ 0,00.
3. **Given** um resgate, **When** o usuário o exclui e a conta de destino não tem saldo para devolver o valor, **Then** é recusado
   com mensagem que diz quanto há e quanto é necessário.
4. **Given** uma conta já negativa, **When** uma exclusão só a credita, **Then** é permitida: só a conta que seria debitada é
   verificada.
5. **Given** uma movimentação existente, **When** o usuário procura editá-la, ou editar a transferência ligada, **Then** não há
   essa opção.
6. **Given** um aporte antigo ligado a uma transferência, **When** o usuário exclui a transferência na tela de Transferências,
   **Then** é avisado, o registro é removido e o valor sai da meta.
7. **Given** um resgate antigo ligado a uma transferência, **When** o usuário exclui a transferência, **Then** o registro é
   removido e o valor **volta** para a meta.
8. **Given** um registro ligado a uma transferência, **When** o usuário o exclui na meta, **Then** a transferência também é
   excluída, com o mesmo resultado dos cenários 6 e 7.
9. **Given** um aporte antigo que passou para a meta, **When** excluído, **Then** o dinheiro volta à conta de onde saiu; o saldo
   da conta de reserva não muda.
10. **Given** um registro antigo que ficou externo, ligado a uma transferência, e a conta de reserva sem saldo para desfazê-la,
    **When** o usuário tenta excluí-lo, **Then** é recusado com o quanto há e o quanto é necessário.
11. **Given** um aporte antigo externo de R$ 100,00, um resgate antigo externo de R$ 100,00 e um aporte novo de R$ 100,00,
    **When** o usuário tenta excluir o aporte externo, **Then** é recusado: o resgate já consumiu o valor externo e a parte
    externa da meta ficaria negativa. Excluindo antes o resgate externo, passa a ser permitido.
12. **Given** uma meta concluída ou arquivada, **When** o usuário exclui uma movimentação, **Then** é permitido sem reativar.
13. **Given** um saldo inicial de R$ 500,00 (externo), um resgate de R$ 500,00 para a conta B e um aporte novo de R$ 500,00 da
    conta A, **When** o usuário tenta excluir o saldo inicial, **Then** é recusado (o valor externo já foi resgatado e a meta
    ficaria sem o aporte da conta A). A tela de resgate, antes dessa exclusão, não avisa valor externo.

---

### User Story 5 - Aporte automático (Priority: P2)

A pessoa define valor, frequência (diária, semanal, a cada 15 dias ou mensal), data de início e conta. O sistema aporta sozinho.

**Why this priority**: depende da razão das histórias 1 a 4.

**Independent Test**: criar automático de R$ 10,00 diário com início hoje: o aporte acontece ao salvar; no dia seguinte, outro.

**Acceptance Scenarios**:

1. **Given** um automático com início hoje e saldo suficiente, **When** o usuário salva, **Then** o aporte de hoje é feito na hora.
2. **Given** uma ocorrência sem saldo, **When** o dia chega, **Then** o sistema tenta de novo de hora em hora até haver saldo; se o
   dia acabar, a ocorrência é pulada, sem acumular e sem débito parcial, e o app mostra um aviso.
3. **Given** um automático ativo e a meta acima do valor-alvo, **When** chega a ocorrência, **Then** o aporte é feito normalmente e
   o status da meta não muda sozinho.
4. **Given** o aporte do dia já executado, **When** o usuário exclui o aporte, edita a agenda ou remove e recria o automático no
   mesmo dia, **Then** não há novo débito naquele dia.
5. **Given** a meta arquivada ou concluída manualmente, **When** isso ocorre, **Then** o automático é desligado; reativar a meta não
   o religa. Enquanto a meta não está ativa, ligar o automático é recusado.
6. **Given** a conta do automático excluída ou inativada, **When** isso ocorre, **Then** o automático fica pausado com aviso; a conta
   inativa, ao ser reativada, volta a executar.
7. **Given** uma meta com automático (ativo ou pausado) e conta vinculada utilizável, **When** o usuário resgata, **Then** o destino
   é obrigatoriamente essa conta, inclusive para valores aportados de outras contas.
8. **Given** um automático, **When** o usuário o **remove** (diferente de pausar), **Then** nada mais é executado e o próximo
   resgate tem destino livre. Remover é permitido também em meta concluída ou arquivada.
9. **Given** uma meta sem automático, ou com a conta vinculada excluída ou inativa, **When** o usuário resgata, **Then** escolhe
   a conta.
10. **Given** um cartão, um crediário ou uma conta inativa, **When** o usuário tenta defini-los como conta do automático, **Then**
    é recusado.
11. **Given** usuário suspenso ou com exclusão de conta pendente, **When** chega a ocorrência, **Then** nada é executado.

### Edge Cases

- **Semanal** repete no mesmo dia da semana do início; **a cada 15 dias** conta a partir do início; **mensal** nos dias 29 a 31 usa o
  último dia do mês mais curto e volta ao dia original nos meses seguintes.
- **Sistema fora do ar o dia inteiro**: a ocorrência daquele dia é perdida, sem recuperação nem aviso retroativo.
- **Saldo que chega tarde**: as tentativas são às :05 de cada hora, a última às 23:05. Saldo que só exista depois disso não é
  usado e a ocorrência é pulada.
- **Dois aportes simultâneos** na mesma conta (manual e automático, ou duas metas): o segundo enxerga o débito do primeiro; a
  conta não fica negativa por operação de meta.
- **Despesas e transferências comuns** continuam como hoje e podem deixar a conta negativa: "nada negativo" vale para operações de
  meta.
- **Conta inativa**: não recebe aporte nem resgate. Excluir uma movimentação funciona mesmo com a conta inativa.
- **Meta arquivada ou concluída**: não aceita aporte nem resgate (regra atual); para resgatar é preciso reativar. Excluir
  movimentação e remover o automático **não** exigem reativação.
- **Meta excluída**: a transferência antiga ligada a ela não pode mais ser excluída.
- **Parte da meta**: as partes de conta e externa são calculadas em ordem cronológica `(data, id)`: aporte de conta soma na parte
  de conta, valor externo soma na parte externa, e um resgate consome primeiro a parte de conta e depois a externa. O total da
  meta nunca fica negativo. A exclusão de uma linha externa não pode deixar a parte externa negativa nem mais negativa do que já
  estava; na exclusão de uma linha de conta só o total da meta (e os saldos das contas) é protegido.
- **Registro externo com transferência e reserva sem saldo**: não pode ser excluído; a meta pode ser arquivada (**Pendência de
  produto 2**).
- **Transferência antiga editada antes da atualização** (valor, data ou contas): a meta mantém o valor da movimentação; a conta de
  reserva é a ponta atual da transferência.
- **Resgate futuro não convertido**: a conta de reserva pode ficar negativa no dia desse resgate (aceito; ver plan.md). O SC-001
  garante apenas "hoje".
- **Histórico**: como os aportes convertidos passam a sair da conta de reserva na data original, saldos e fluxo de caixa de dias
  passados são recalculados.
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
- **FR-006**: Resgate DEVE ter uma conta de destino bancária ou em dinheiro ativa, gera uma única movimentação e não pode exceder o
  total da meta.
- **FR-007**: Se a meta tem aporte automático (ativo ou pausado) com conta vinculada ativa, todo resgate DEVE ir para essa conta.
  Caso contrário o usuário escolhe.
- **FR-008**: A tela de resgate DEVE avisar quando a meta ainda tem valor externo (parte externa em ordem cronológica, depois dos
  resgates já feitos) e oferecer a exclusão do registro como alternativa.

**Exclusão e acoplamento**

- **FR-009**: O usuário DEVE poder excluir um aporte ou resgate, em qualquer status da meta. A exclusão DEVE ser recusada se
  deixar negativo (ou mais negativo) o total da meta, a parte externa da meta (ao excluir linha externa) ou uma conta que a
  exclusão debita, informando quanto há e quanto é necessário. Contas que só recebem crédito não são verificadas. Transferência ainda não realizada não exige
  saldo.
- **FR-010**: Não DEVE existir edição de aporte, resgate ou de transferência de meta.
- **FR-011**: Excluir uma transferência de meta DEVE remover a movimentação ligada (um aporte sai da meta; um resgate volta para
  ela), e excluir a movimentação DEVE remover a transferência, com as mesmas verificações.
- **FR-012**: Meta com dinheiro NÃO DEVE ser excluída; a exclusão de meta é lógica e preserva o histórico de saldos.
- **FR-013**: Conta que já movimentou meta NÃO DEVE ser excluída, só inativada.

**Aportes antigos (atualização)**

- **FR-014**: A atualização DEVE passar para a meta os aportes antigos feitos por transferência, debitando a conta de reserva,
  considerando o líquido por meta e conta (incluídos os resgates antigos por transferência), com a mesma regra de saldo da tela.
- **FR-015**: A conversão DEVE usar somente registros inteiros, não deixar conta negativa (ou mais negativa) **hoje**, não
  retirar de uma meta mais do que o total dela e ser determinística: metas por data de criação, contas por identificador, aportes
  por data. Resgate com data futura NÃO DEVE ser convertido (conta no teto); aporte com data futura pode ser.
  **Pendência de produto**: o registro é convertido inteiro e o teto é o total da meta (ver Pendências).
- **FR-016**: O que não puder ser convertido DEVE ficar como externo, sem alterar saldo algum. Nenhum total de meta muda, nenhuma
  transferência é apagada.
- **FR-017**: A conversão DEVE ocorrer uma única vez, por inteiro ou nada, e terminar antes de o sistema atender requisições ou
  executar rotinas agendadas.

**Aporte automático**

- **FR-018**: Cada meta DEVE ter no máximo um aporte automático, com valor maior que zero, frequência (diária, semanal, a cada 15
  dias, mensal), data de início (hoje ou futura ao definir ou alterar), conta bancária ou em dinheiro ativa e indicador de ligado.
- **FR-019**: O automático DEVE executar só no dia da ocorrência e com saldo; sem saldo, tenta de novo de hora em hora e, ao fim do
  dia, pula, sem acumular e sem débito parcial.
- **FR-020**: O automático NÃO DEVE depender do valor-alvo.
- **FR-021**: Cada ocorrência DEVE ser debitada no máximo uma vez.
- **FR-022**: Concluir ou arquivar a meta manualmente DEVE desligar o automático; reativar não religa; ligar o automático de meta
  não ativa DEVE ser recusado.
- **FR-023**: O usuário DEVE poder remover o automático (diferente de pausar), em qualquer status da meta; depois disso o destino do
  resgate é livre.
- **FR-024**: Conta do automático excluída ou inativa DEVE pausá-lo com aviso; a inativa reativada volta a executar.
- **FR-025**: Usuário suspenso ou com exclusão pendente NÃO DEVE ter aportes executados.
- **FR-026**: Avisos (ocorrência sem saldo, automático pausado) DEVEM aparecer somente dentro do app.
- **FR-027**: Automáticos futuros NÃO DEVEM entrar nas projeções de fluxo de caixa.

**Geral**

- **FR-028**: Prazo de meta anterior a hoje DEVE ser recusado.
- **FR-029**: O status da meta NÃO DEVE mudar sozinho ao atingir o valor-alvo.
- **FR-030**: Versões antigas do app DEVEM receber recusa com pedido de atualização ao aportar ou resgatar.
- **FR-031**: Escritas de meta DEVEM continuar recusadas sem conexão.

### Key Entities

- **Meta**: objetivo com valor-alvo, prazo opcional e status. Seu total é a soma das movimentações. Pode ser excluída logicamente.
- **Movimentação de meta**: aporte (positivo) ou resgate (negativo) com data, financiamento (conta ou externo), conta quando
  houver, origem (manual, automático, saldo inicial, antigo) e, só nas antigas, a transferência ligada.
- **Agenda de aporte automático**: valor, frequência, início, conta e ligado, no máximo uma por meta.
- **Execução de ocorrência**: registro de que um dia da agenda foi debitado ou ficou sem saldo.

## Success Criteria *(mandatory)*

- **SC-001**: Após a atualização, 100% das metas mantêm o total; cada conta de reserva cai exatamente a soma líquida convertida
  nela; as demais contas não mudam; nenhuma conta fica negativa (ou mais negativa) **hoje** por causa da atualização. A garantia
  vale só para hoje: como a conversão debita a partir da data original do aporte, dias passados podem ficar negativos em algum
  intervalo (aceito).
- **SC-002**: Aporte, resgate e exclusão de movimentação de conta não alteram a soma "saldo das contas mais total das metas". Só a
  alteram: criar saldo inicial, excluir um registro externo e a atualização (uma vez, no valor convertido).
- **SC-003**: Nenhuma operação de meta deixa total de meta, nem saldo de conta, negativo (nem mais negativo do que já estava); a
  exclusão de linha externa também não deixa a parte externa negativa (nem mais negativa do que já estava).
- **SC-004**: Nenhuma ocorrência é debitada mais de uma vez, mesmo com execuções repetidas ou simultâneas.
- **SC-005**: Uma ocorrência é executada na primeira tentativa horária do dia em que houver saldo (às :05, a última às 23:05).
- **SC-006**: Toda recusa por saldo informa quanto há e quanto é necessário.

## Assumptions

- Fuso de negócio `America/Sao_Paulo` para "hoje".
- Instância única da API (como hoje); a versão anterior é parada antes de a nova subir.
- O automático roda também durante o modo de manutenção, como os demais jobs.
- Sugestão mensal, ritmo e percentual da meta continuam calculados como hoje.
- Resgatar valor externo credita a conta escolhida (decisão do dono do produto, já ciente).
- Transferências antigas de meta excluída não podem mais ser apagadas; prazo no passado é recusado; concluir ou arquivar desliga o
  automático (já informados e aceitos).

## Pendências de produto

Decisões que cabem ao dono do produto. A premissa abaixo é a que o desenho adota até a resposta.

1. **Pendência: conversão por registro inteiro com teto igual ao total da meta.** Exemplo: aporte antigo de R$ 500,00 por
   transferência e um resgate anotado de R$ 10,00 sem transferência (total R$ 490,00): nada converte e os R$ 490,00 seguem contados
   duas vezes. Alternativa: conversão parcial. Premissa atual: registro inteiro.
2. **Pendência: registro antigo não convertido, ligado a transferência, com a reserva sem saldo, não pode ser excluído.** Alternativa
   recomendada: permitir "remover só da meta", mantendo a transferência. Premissa atual: não existe; resta resgatar ou arquivar.
3. **Pendência: metas concluídas ou arquivadas também são convertidas.** Se o dinheiro foi gasto sem registrar o resgate, o saldo
   da conta passa para a meta (recuperável: reativar e resgatar, ou excluir o aporte). Premissa atual: convertidas.
4. **Pendência: comunicação da mudança.** Aviso ao usuário de que os saldos mudam na atualização; fluxo mensal em colunas próprias;
   backup antes de publicar. Premissa atual: fluxo em colunas próprias e backup na implantação; aviso ao usuário não definido.

## Out of Scope

- Agendar aporte manual futuro, editar movimentações, conta de reserva de destino, rendimento sobre o valor guardado, avisos por
  e-mail ou notificação do sistema operacional, mais de um automático por meta, repetir a conversão dos aportes antigos.
