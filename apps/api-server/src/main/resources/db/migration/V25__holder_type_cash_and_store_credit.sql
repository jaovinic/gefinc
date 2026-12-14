-- Dinheiro e crediário passam a ter titular (PF/PJ), como a conta bancária. Só o cartão segue sem
-- titular próprio: ele herda o da conta bancária vinculada.
ALTER TABLE accounts DROP CONSTRAINT ck_accounts_holder;

-- Contas existentes passam a ser pessoa física, o mesmo padrão adotado na V7 para as bancárias.
UPDATE accounts SET holder_type = 'PF' WHERE type IN ('CASH', 'STORE_CREDIT');

ALTER TABLE accounts
    ADD CONSTRAINT ck_accounts_holder CHECK (
        (type = 'CREDIT_CARD' AND holder_type IS NULL)
        OR (type <> 'CREDIT_CARD' AND holder_type IS NOT NULL));
