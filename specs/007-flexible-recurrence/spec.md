# Feature Specification: Recorrências flexíveis e reajuste de lançamentos fixos

**Feature Branch**: `feat/flexible-recurrence`
**Created**: 2026-12-16
**Status**: Draft
**Input**: Issue #42 (Fase 3).

## Contexto

Hoje um lançamento fixo é sempre mensal (spec 001, FR-017, FR-020 e a premissa de "projeção dos próximos 12 meses"). Despesas e
receitas semanais, quinzenais, trimestrais, semestrais e anuais precisam ser lançadas à mão. Esta spec **substitui**, na spec 001,
o FR-017, o FR-020 e a premissa de projeção "mensal" de 12 meses pelos requisitos abaixo. As demais regras da spec 001 continuam
valendo.

## User Scenarios & Testing

### US1 (P1): cadastrar um fixo com a repetição certa

Como usuário, escolho no lançamento fixo de quanto em quanto tempo ele se repete.

1. **Given** um fixo anual com primeiro vencimento em 29/02/2028, **When** salvo, **Then** as próximas ocorrências vencem em 28/02
   nos anos comuns e voltam a 29/02 nos bissextos.
2. **Given** um fixo semanal, **When** salvo, **Then** há várias ocorrências no mesmo mês, uma a cada 7 dias, sem se atropelarem.
3. **Given** um fixo semestral ou anual, **When** salvo, **Then** existe ao menos uma ocorrência em mês futuro e ela aparece no
   Fluxo de Caixa no mês certo.
4. **Given** um fixo no cartão, **Then** a data gerada é a data de compra e o vencimento vem da fatura.

### US2 (P1): reajustar um fixo sem mexer no passado

1. **Given** um fixo com ocorrências pagas, **When** altero o valor com "Esta e as próximas", **Then** as pagas e as anteriores não
   mudam e as próximas pendentes (inclusive as geradas depois) usam o novo valor.
2. **Given** a mesma edição com "Só esta ocorrência" (opção padrão), **Then** apenas aquela ocorrência muda.
3. **Given** um fixo semanal, **When** altero "daqui", **Then** as ocorrências anteriores do mesmo mês não mudam.

### US3 (P2): excluir sem que as ocorrências voltem

1. **Given** um fixo com ocorrências pagas, **When** excluo, **Then** as pendentes somem, as pagas ficam e a rotina diária nunca mais
   gera ocorrências desse lançamento.

### US4 (P2): corrigir a categoria de lançamentos

Como usuário, troco a categoria pela tela de lançamentos, escolhendo o alcance quando o lançamento se repete.

1. **Given** um fixo ou parcelado, **When** troco a categoria com "Só esta" (opção padrão), **Then** só aquela ocorrência muda,
   mesmo que já paga, e as próximas gerações continuam com a categoria anterior.
2. **Given** um fixo, **When** escolho "Esta e as próximas", **Then** as não pagas dali em diante e as geradas depois usam a nova
   categoria; as pagas e as anteriores não mudam.
3. **Given** um parcelado, **When** escolho "Esta e as próximas", **Then** as parcelas não pagas dali em diante mudam; o valor
   alterado na mesma edição vale só para a parcela.
4. **Given** um avulso, **When** troco a categoria, **Then** ela muda direto, sem perguntar o alcance, e a anterior pode ser
   excluída se não tiver outro uso.

### Edge cases

- Vencimento em 29, 30 ou 31: o dia original é preservado; meses curtos usam o último dia e o seguinte volta ao dia original.
- Alteração dos dias do cartão: ocorrências semanais e quinzenais do mesmo mês são todas recalculadas.
- Primeiro vencimento tão antigo que exigiria mais de 1200 ocorrências: recusado, sem gravar nada.
- App sem conexão: o lançamento fixo criado aparece com as ocorrências da repetição escolhida; reajuste e encerramento exigem
  conexão.

## Requirements

- **FR-701** (substitui FR-017 da spec 001): o usuário registra receitas e despesas dos tipos fixo (repetição semanal, quinzenal a
  cada 14 dias, mensal, trimestral, semestral ou anual; mensal é o padrão), avulso e parcelado.
- **FR-702** (substitui FR-020 da spec 001): lançamentos fixos se repetem na frequência escolhida, sem novo cadastro, até o usuário
  encerrá-los; alterações de valor "desta em diante" valem apenas a partir da ocorrência ou do mês indicado.
- **FR-703** (substitui a premissa de projeção de 12 meses): são geradas as ocorrências até o fim do mês corrente mais 11,
  garantindo ao menos uma em mês futuro; a rotina diária completa essa janela enquanto o lançamento não for encerrado.
- **FR-704**: as datas partem sempre da primeira data informada, sem acumular ajustes de meses curtos.
- **FR-705**: repetição diferente de mensal só vale para lançamentos fixos.
- **FR-706**: a repetição de um lançamento existente não muda.
- **FR-707**: excluir um fixo que tem ocorrências pagas encerra a geração definitivamente.
- **FR-708**: ao editar o valor ou a categoria, o usuário escolhe, num único diálogo, entre "Só esta" (padrão) e "Esta e as
  próximas", avisado de que as já pagas ou recebidas não mudam na segunda opção (inclusive a atual; se o valor dela
  mudou, ele é gravado só nela e o aviso diz apenas que a categoria dela não muda) e de que, no fixo, ela
  sobrescreve ajustes pontuais futuros. O diálogo aparece quando o valor de uma ocorrência fixa pendente ou a categoria de uma
  ocorrência fixa ou parcelada muda. No parcelado, e na receita fixa já recebida, o novo valor vale sempre só para a ocorrência, e a
  tela avisa isso.
- **FR-709**: uma falha ao completar um lançamento não impede os demais; o registro de erro traz só a quantidade de
  lançamentos que falharam e o tipo da exceção, sem identificadores.
- **FR-710**: a categoria pode ser trocada em qualquer status (não é mudança financeira), só por outra do próprio usuário e do
  mesmo tipo (receita ou despesa).
- **FR-711**: "Só esta" altera apenas a ocorrência; no avulso, a ocorrência e o lançamento. Fora do fixo, quando nenhuma
  ocorrência usa mais a categoria do lançamento, ele assume a nova (a anterior pode então ser excluída).
- **FR-712**: "Esta e as próximas" altera, numa única operação, as ocorrências não pagas a partir da escolhida. No fixo, o
  lançamento passa a usar a nova categoria mesmo que não reste pendente; no parcelado, vale a regra do FR-711.
- **FR-713**: sem conexão, "Só esta" fica na fila de envio e "Esta e as próximas" exige conexão.
- **FR-714**: a dica de orçamento do formulário soma todas as ocorrências semanais ou quinzenais que caem no mês.

## Fora de escopo

Trocar a frequência de um lançamento existente; ratear despesas anuais no painel; mudar a regra de limite do cartão.

## Success Criteria

- **SC-701**: as seis repetições podem ser cadastradas na web e no app.
- **SC-702**: rodar a rotina diária várias vezes não duplica ocorrências.
- **SC-703**: nenhuma ocorrência paga muda de valor por um reajuste.
- **SC-704**: despesas periódicas aparecem no Fluxo de Caixa nos meses futuros corretos.
- **SC-705**: nenhuma ocorrência paga muda de categoria por uma alteração em lote, e orçamento e painel refletem a troca.

## Assumptions

- Lançamentos fixos existentes passam a ser mensais, sem mudança de comportamento.
- "Encerrar aqui" continua por mês: em semanal e quinzenal, as ocorrências até o fim do mês escolhido são mantidas.
