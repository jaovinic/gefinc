# Implementation Plan: Recorrências flexíveis e reajuste de lançamentos fixos

**Branch**: `feat/flexible-recurrence` | **Date**: 2026-12-16 | **Spec**: [spec.md](./spec.md)

## Summary

`transaction_groups` ganha `recurrence_frequency` e `generation_closed`; `transactions` ganha `month_slot`, que substitui a
unicidade por mês de referência (nula em semanal e quinzenal). O calendário parte sempre da data âncora. A rotina diária passa a
processar um grupo por transação, com trava na conta e no grupo. O reajuste ganha `fromInstallmentNumber`.

## Technical Context

**Language/Version**: Java 21, Spring Boot 3.5; TypeScript, Angular com Signals, Ionic/Capacitor
**Primary Dependencies**: nenhuma nova
**Storage**: PostgreSQL 16; `V30__fixed_recurrence_frequency.sql`
**Testing**: JUnit + Testcontainers (`MutableClock`, `MigrationTestBase`), Jest, Playwright
**Project Type**: monorepo Nx existente
**Constraints**: nenhuma tabela nova; nenhuma consulta entre usuários nova

## Constitution Check

- [x] **I. Monorepo**: contrato em `core-models`, calendário espelhado em `utils`, tela em `ui-shared`, overlay só no app móvel.
- [x] **II. Integridade financeira**: nenhuma conta de dinheiro nova no cliente; valores continuam `BigDecimal`; pagas intocadas.
- [x] **III. Isolamento**: toda consulta nova filtra por `user_id`. A exceção do `FixedRecurrenceJob` continua de exatamente duas
  consultas (`findFixedOfActiveAccounts` e `maxInstallment`); nenhuma terceira foi criada.
- [x] **IV. Test-first**: calendário, migração, job, serviço, telas e overlay com teste antes do código.
- [x] **V. Schema**: uma migração Flyway nova, sem editar as anteriores; nenhuma tabela nova.
- [x] **VI. Plataforma**: pt-BR, componentes `gef-*`, mesma tela na web e no app.
- [x] **VII. Simplicidade**: issue #42; sem tabela de regras de recorrência, sem troca de frequência, sem rateio.

## Ordem de travas

Conta (`InvoiceBalanceGuard.lockIfCard`) e depois grupo (`TransactionGroupRepository.findForUpdate`), em reajuste, encerramento,
exclusão, edição do grupo e geração pela rotina. `IncomeSettlement.settleDue` roda antes de carregar ou travar entidades.

## Project Structure

```text
apps/api-server/.../transaction/           # RecurrenceFrequency, FixedSchedule, serviço, job, listener
apps/api-server/.../db/migration/V30__fixed_recurrence_frequency.sql
apps/mobile-app/src/app/offline/overlay.ts
packages/core-models/                      # contrato, tipos gerados, fixtures/recurrence.json
packages/utils/src/lib/due-date.ts         # recurrenceDueDate
packages/ui-shared/src/lib/transactions/   # formulário e lista
```
