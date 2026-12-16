# Tasks: Recorrências flexíveis e reajuste de lançamentos fixos

Test-first: em cada par, o teste é escrito e visto falhar antes da implementação.

## Base

- [x] T001 `fixtures/recurrence.json` com vetores comuns Java/TS
- [x] T002 [P] `FixedScheduleTest` e `due-date.spec.ts` (`recurrenceDueDate`)
- [x] T003 [P] `FixedFrequencyMigrationV30IT`
- [x] T004 `V30__fixed_recurrence_frequency.sql`, `RecurrenceFrequency`, entidades, `FixedSchedule`, `recurrenceDueDate`
- [x] T005 Contrato OpenAPI, tipos gerados e aliases

## US1: cadastrar com a repetição

- [x] T006 Testes de integração: criação, horizonte, teto, validações, job
- [x] T007 Serviço, DTOs, mapper, job por grupo, listener do cartão
- [x] T008 [P] Formulário (`group-form`) e overlay offline, com testes

## US2: reajuste

- [x] T009 Testes e implementação de `fromInstallmentNumber`
- [x] T010 Tela de lançamentos: "Só esta ocorrência" / "Esta e as próximas", com testes

## US3: exclusão definitiva

- [x] T011 Testes e implementação de `generation_closed`; isolamento entre usuários

## Fechamento

- [x] T012 E2E web e app, README, validação completa

## US4: trocar a categoria

- [x] T013 `CategoryChangeIT`, isolamento e unidade; `categoryId` no PATCH e no reajuste; contrato e tipos gerados
- [x] T014 [P] Tela de lançamentos: seletor de categoria e diálogo único de alcance, com testes
- [x] T015 [P] Offline: overlay, rótulo e união de edições na fila, com testes
- [x] T016 E2E web e app trocando a categoria de um fixo nas duas opções

## Correções

- [x] T017 `409` ao levar ocorrência mensal para mês ocupado; `422` no reajuste sem ocorrências
- [x] T018 Dica de orçamento soma as ocorrências semanais e quinzenais do mês
