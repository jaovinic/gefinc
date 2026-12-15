-- Metas financeiras e Caixinhas / Reservas (Issue #41).
-- Cada meta pertence a um usuário e acumula aportes (amount > 0) e resgates (amount < 0) em
-- goal_contributions. O vínculo com uma conta de reserva (linked_account_id) e com transferências
-- entre contas (transfer_id) é opcional e protegido por chaves estrangeiras compostas (id, user_id).
CREATE TABLE financial_goals (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id           BIGINT         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name              VARCHAR(80)    NOT NULL,
    target_amount     NUMERIC(19, 2) NOT NULL,
    target_date       DATE,
    linked_account_id BIGINT,
    icon              VARCHAR(32)    NOT NULL DEFAULT 'piggy',
    color_hex         VARCHAR(7),
    status            VARCHAR(16)    NOT NULL DEFAULT 'ACTIVE',
    version           BIGINT         NOT NULL DEFAULT 0,
    created_at        TIMESTAMPTZ    NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT ck_fg_target_amount CHECK (target_amount > 0),
    CONSTRAINT ck_fg_color_hex CHECK (color_hex IS NULL OR color_hex ~ '^#[0-9A-Fa-f]{6}$'),
    CONSTRAINT ck_fg_status CHECK (status IN ('ACTIVE', 'COMPLETED', 'ARCHIVED')),
    CONSTRAINT uq_fg_id_user UNIQUE (id, user_id),
    CONSTRAINT fk_fg_linked_account FOREIGN KEY (linked_account_id, user_id)
        REFERENCES accounts (id, user_id) ON DELETE SET NULL (linked_account_id)
);

CREATE TABLE goal_contributions (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    goal_id           BIGINT         NOT NULL,
    user_id           BIGINT         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    amount            NUMERIC(19, 2) NOT NULL,
    contribution_date DATE           NOT NULL,
    note              VARCHAR(120),
    transfer_id       BIGINT,
    created_at        TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT ck_gc_amount CHECK (amount <> 0),
    CONSTRAINT fk_gc_goal FOREIGN KEY (goal_id, user_id)
        REFERENCES financial_goals (id, user_id) ON DELETE CASCADE,
    CONSTRAINT fk_gc_transfer FOREIGN KEY (transfer_id, user_id)
        REFERENCES account_transfers (id, user_id) ON DELETE SET NULL (transfer_id)
);

CREATE INDEX ix_fg_user_status ON financial_goals (user_id, status);
CREATE INDEX ix_fg_user_linked_account
    ON financial_goals (user_id, linked_account_id)
    WHERE linked_account_id IS NOT NULL;
CREATE INDEX ix_gc_goal_date ON goal_contributions (user_id, goal_id, contribution_date DESC, id DESC);
