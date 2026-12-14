ALTER TABLE accounts
  ADD COLUMN credit_limit NUMERIC(19, 2);

ALTER TABLE accounts
  ADD CONSTRAINT ck_accounts_credit_limit
  CHECK (credit_limit IS NULL OR (type = 'CREDIT_CARD' AND credit_limit > 0));
