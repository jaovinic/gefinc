# Research: decisões

## Calendário a partir da âncora

- **Decisão**: ocorrência `i` = âncora + `i` períodos (semanas, 14 dias, ou meses com o dia limitado ao tamanho do mês).
- **Razão**: somar sobre a ocorrência anterior acumula o ajuste de meses curtos (31/01, 28/02, 28/03).

## Unicidade por mês

- **Decisão**: coluna `month_slot` (cópia de `reference_month`, nula em semanal e quinzenal) com `UNIQUE (group_id, month_slot)`
  adiável. A idempotência da geração continua em `(group_id, installment_number)`.
- **Alternativas rejeitadas**: unicidade por `due_date` (no cartão várias compras vencem no mesmo dia); índice parcial por
  frequência (a frequência não está em `transactions` e índice parcial não é adiável).

## Horizonte

- **Decisão**: parar quando o índice é maior que 0, o mês do índice passa de "mês corrente + 11" e o mês do índice anterior já é
  posterior ao corrente.
- **Razão**: idêntico ao comportamento mensal e garante uma ocorrência futura em semestral e anual.

## Teto

- **Decisão**: 1200 ocorrências geradas por chamada (não 1200 como índice absoluto, que calava o semanal após cerca de 23 anos). Na
  criação, exceder responde 422.

## Exclusão com pagas

- **Decisão**: `generation_closed` além de `end_month`; no semanal o mês da última paga ainda tem datas que seriam recriadas.

## Reajuste

- **Decisão**: `fromInstallmentNumber` opcional em `amount-changes`. Nenhum parâmetro de escopo no `PATCH`: um servidor antigo o
  ignoraria e o `PATCH` entra na fila offline.

## Job

- **Decisão**: uma transação por grupo (`TransactionTemplate`), relendo conta e grupo pelo usuário com trava; falhas registradas numa
  linha com a quantidade de grupos e o tipo da exceção, sem identificadores (constituição: a consulta é entre usuários) e sem
  mensagem (a do banco traz valores).
