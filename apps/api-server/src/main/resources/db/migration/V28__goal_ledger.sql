-- Metas que movimentam contas: goal_contributions passa a ser uma razão lida pelo saldo (spec 006).
-- Linha ACCOUNT debita (aporte) ou credita (resgate) a conta; linha EXTERNAL (saldo inicial) nunca
-- saiu de conta. Todas as linhas existentes (só podem ser dados de teste ou de desenvolvimento)
-- viram anotação sem efeito em saldo: EXTERNAL/LEGACY, sem conta. Esta migração não muda saldo de
-- conta, total de meta nem transferência, e não apaga coluna nem dado: transfer_id e
-- linked_account_id permanecem na tabela, sem uso pela aplicação (as FKs com SET NULL não bloqueiam
-- a exclusão de transferências nem de contas antigas).

ALTER TABLE financial_goals
    ADD COLUMN deleted_at TIMESTAMPTZ;

ALTER TABLE goal_contributions
    ADD COLUMN funding    VARCHAR(10),
    ADD COLUMN account_id BIGINT,
    ADD COLUMN origin     VARCHAR(10);

UPDATE goal_contributions
SET funding = 'EXTERNAL',
    origin  = 'LEGACY';

ALTER TABLE goal_contributions
    ALTER COLUMN funding SET NOT NULL,
    ALTER COLUMN origin SET NOT NULL;

ALTER TABLE goal_contributions
    ADD CONSTRAINT ck_gc_funding CHECK (funding IN ('ACCOUNT', 'EXTERNAL')),
    ADD CONSTRAINT ck_gc_origin CHECK (origin IN ('MANUAL', 'AUTOMATIC', 'INITIAL', 'LEGACY')),
    ADD CONSTRAINT ck_gc_funding_account CHECK ((funding = 'EXTERNAL') = (account_id IS NULL)),
    ADD CONSTRAINT ck_gc_origin_funding CHECK (
        ((origin IN ('MANUAL', 'AUTOMATIC') AND funding = 'ACCOUNT')
            OR (origin IN ('INITIAL', 'LEGACY') AND funding = 'EXTERNAL'))
            AND (origin <> 'AUTOMATIC' OR amount > 0)),
    -- Sem cascata: conta com movimentação de meta não é excluída, só inativada.
    ADD CONSTRAINT fk_gc_account FOREIGN KEY (account_id, user_id)
        REFERENCES accounts (id, user_id);

CREATE INDEX ix_gc_user_account_date
    ON goal_contributions (user_id, account_id, contribution_date)
    WHERE funding = 'ACCOUNT';
