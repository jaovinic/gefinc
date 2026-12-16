-- Repetição dos lançamentos fixos (spec 007). generation_closed marca o fixo excluído que manteve
-- ocorrências pagas: a rotina não volta a gerar.
ALTER TABLE transaction_groups
    ADD COLUMN recurrence_frequency VARCHAR(12) NOT NULL DEFAULT 'MONTHLY',
    ADD COLUMN generation_closed BOOLEAN NOT NULL DEFAULT FALSE,
    ADD CONSTRAINT ck_groups_frequency CHECK (
        recurrence_frequency IN ('WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY', 'SEMIANNUAL', 'ANNUAL')),
    ADD CONSTRAINT ck_groups_frequency_fixed CHECK (
        recurrence_type = 'FIXED' OR recurrence_frequency = 'MONTHLY');

-- A unicidade por mês de referência impediria o semanal e o quinzenal. Sai antes do UPDATE para não
-- deixar verificação adiada pendente na tabela alterada.
ALTER TABLE transactions DROP CONSTRAINT uq_tx_group_reference;

-- month_slot reserva o mês da ocorrência; nulo em semanal e quinzenal. A geração continua idempotente
-- por (group_id, installment_number).
ALTER TABLE transactions ADD COLUMN month_slot DATE;

UPDATE transactions SET month_slot = reference_month;

ALTER TABLE transactions
    ADD CONSTRAINT ck_tx_month_slot CHECK (month_slot IS NULL OR month_slot = reference_month),
    ADD CONSTRAINT uq_tx_group_month_slot UNIQUE (group_id, month_slot) DEFERRABLE INITIALLY DEFERRED;
