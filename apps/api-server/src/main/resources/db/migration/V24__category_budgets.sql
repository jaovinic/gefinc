-- Orçamentos mensais (tetos de gasto) por categoria de despesa.
-- reference_month NULL representa o orçamento recorrente padrão da categoria;
-- quando preenchido (sempre primeiro dia do mês), sobrescreve o padrão apenas naquele mês.
CREATE TABLE category_budgets (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id         BIGINT         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    category_id     BIGINT         NOT NULL,
    reference_month DATE,
    limit_amount    NUMERIC(19, 2) NOT NULL,
    version         BIGINT         NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ    NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT ck_cb_limit_amount CHECK (limit_amount > 0),
    CONSTRAINT ck_cb_reference_month CHECK (
        reference_month IS NULL OR EXTRACT(DAY FROM reference_month) = 1),
    CONSTRAINT fk_cb_category FOREIGN KEY (category_id, user_id)
        REFERENCES categories (id, user_id) ON DELETE CASCADE
);

-- Unicidade separada para orçamento padrão (NULL) e override mensal (não nulo).
CREATE UNIQUE INDEX ux_cb_user_category_default
    ON category_budgets (user_id, category_id)
    WHERE reference_month IS NULL;

CREATE UNIQUE INDEX ux_cb_user_category_month
    ON category_budgets (user_id, category_id, reference_month)
    WHERE reference_month IS NOT NULL;

CREATE INDEX ix_cb_user_month ON category_budgets (user_id, reference_month);
