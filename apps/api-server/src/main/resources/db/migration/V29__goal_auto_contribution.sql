-- Aporte automático das metas (feature 006): no máximo uma agenda por meta e um registro por dia de
-- ocorrência tentada. Só cria estruturas novas; nenhum saldo, total de meta ou transferência muda.

ALTER TABLE goal_contributions
    ADD CONSTRAINT uq_gc_id_user UNIQUE (id, user_id);

CREATE TABLE goal_schedules (
    goal_id    BIGINT         NOT NULL,
    user_id    BIGINT         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    account_id BIGINT,
    amount     NUMERIC(19, 2) NOT NULL,
    frequency  VARCHAR(10)    NOT NULL,
    start_date DATE           NOT NULL,
    active     BOOLEAN        NOT NULL DEFAULT TRUE,
    version    BIGINT         NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ    NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT pk_goal_schedules PRIMARY KEY (goal_id),
    CONSTRAINT ck_gs_amount CHECK (amount > 0),
    CONSTRAINT ck_gs_frequency CHECK (frequency IN ('DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY')),
    CONSTRAINT fk_gs_goal FOREIGN KEY (goal_id, user_id)
        REFERENCES financial_goals (id, user_id) ON DELETE CASCADE,
    -- Conta excluída pausa o automático (conta nula), sem apagar a agenda.
    CONSTRAINT fk_gs_account FOREIGN KEY (account_id, user_id)
        REFERENCES accounts (id, user_id) ON DELETE SET NULL (account_id)
);

CREATE INDEX ix_gs_due ON goal_schedules (start_date) WHERE active AND account_id IS NOT NULL;
CREATE INDEX ix_gs_user_account ON goal_schedules (user_id, account_id);

-- A FK aponta para a meta, não para a agenda: remover e recriar o automático no mesmo dia não
-- permite um novo débito.
CREATE TABLE goal_schedule_runs (
    goal_id         BIGINT      NOT NULL,
    user_id         BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    occurrence_date DATE        NOT NULL,
    result          VARCHAR(24) NOT NULL,
    contribution_id BIGINT,
    updated_at      TIMESTAMPTZ NOT NULL,
    -- Momento em que o dono descartou o aviso do dia pulado; o job nunca escreve aqui.
    dismissed_at    TIMESTAMPTZ,
    CONSTRAINT pk_goal_schedule_runs PRIMARY KEY (goal_id, occurrence_date),
    CONSTRAINT ck_gsr_result CHECK (result IN ('EXECUTED', 'INSUFFICIENT_BALANCE')),
    CONSTRAINT fk_gsr_goal FOREIGN KEY (goal_id, user_id)
        REFERENCES financial_goals (id, user_id) ON DELETE CASCADE,
    CONSTRAINT fk_gsr_contribution FOREIGN KEY (contribution_id, user_id)
        REFERENCES goal_contributions (id, user_id) ON DELETE SET NULL (contribution_id)
);

CREATE INDEX ix_gsr_user_goal_date ON goal_schedule_runs (user_id, goal_id, occurrence_date);
CREATE INDEX ix_gsr_user_contribution
    ON goal_schedule_runs (user_id, contribution_id)
    WHERE contribution_id IS NOT NULL;
