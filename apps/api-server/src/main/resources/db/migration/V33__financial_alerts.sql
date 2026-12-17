-- Alertas financeiros inteligentes e preferências por usuário (Issue #48).
-- Ambas as tabelas têm ON DELETE CASCADE em users(id) para conformidade LGPD.

CREATE TABLE alert_preferences (
    user_id                          BIGINT      PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    budget_alerts_enabled            BOOLEAN     NOT NULL DEFAULT TRUE,
    card_closing_alerts_enabled      BOOLEAN     NOT NULL DEFAULT TRUE,
    card_closing_days_before         SMALLINT    NOT NULL DEFAULT 3,
    low_limit_alerts_enabled         BOOLEAN     NOT NULL DEFAULT TRUE,
    cashflow_alerts_enabled          BOOLEAN     NOT NULL DEFAULT TRUE,
    atypical_spending_alerts_enabled BOOLEAN     NOT NULL DEFAULT TRUE,
    updated_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_alert_preferences_closing_days CHECK (card_closing_days_before BETWEEN 1 AND 15)
);

CREATE TABLE financial_alerts (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id         BIGINT       NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    type            VARCHAR(40)  NOT NULL,
    severity        VARCHAR(16)  NOT NULL,
    title           VARCHAR(160) NOT NULL,
    message         TEXT         NOT NULL,
    reference_key   VARCHAR(120) NOT NULL,
    resource_type   VARCHAR(32),
    resource_id     BIGINT,
    reference_month DATE,
    read_at         TIMESTAMPTZ,
    dismissed_at    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_financial_alerts_user_ref UNIQUE (user_id, reference_key)
);

CREATE INDEX ix_financial_alerts_user_active
    ON financial_alerts (user_id, created_at DESC)
    WHERE dismissed_at IS NULL;

CREATE INDEX ix_financial_alerts_user_unread
    ON financial_alerts (user_id)
    WHERE read_at IS NULL AND dismissed_at IS NULL;
