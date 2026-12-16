-- Divisão de lançamentos entre múltiplas categorias (Issue #45).
-- Chaves estrangeiras compostas (id, user_id) garantem no banco que toda fatia pertence ao mesmo usuário (Princípio III).

ALTER TABLE transactions
    ADD CONSTRAINT uq_tx_id_user UNIQUE (id, user_id);

CREATE TABLE transaction_splits (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    transaction_id BIGINT         NOT NULL,
    user_id        BIGINT         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    category_id    BIGINT         NOT NULL,
    amount         NUMERIC(19, 2) NOT NULL,
    note           VARCHAR(120),
    position       SMALLINT       NOT NULL DEFAULT 0,
    CONSTRAINT ck_tx_splits_amount CHECK (amount > 0),
    CONSTRAINT uq_tx_splits_tx_category UNIQUE (transaction_id, category_id),
    CONSTRAINT fk_tx_splits_tx FOREIGN KEY (transaction_id, user_id)
        REFERENCES transactions (id, user_id) ON DELETE CASCADE,
    CONSTRAINT fk_tx_splits_category FOREIGN KEY (category_id, user_id)
        REFERENCES categories (id, user_id)
);

CREATE INDEX ix_tx_splits_user_tx ON transaction_splits (user_id, transaction_id);
CREATE INDEX ix_tx_splits_user_category ON transaction_splits (user_id, category_id);
