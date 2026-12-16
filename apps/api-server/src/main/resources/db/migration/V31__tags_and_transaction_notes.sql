-- Observações livres nos grupos de lançamento e tags transversais reutilizáveis por usuário.
-- Chaves estrangeiras compostas (id, user_id) garantem no banco que toda associação pertence ao mesmo usuário (Princípio III).

ALTER TABLE transaction_groups
    ADD COLUMN notes VARCHAR(500);

CREATE TABLE tags (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       VARCHAR(50) NOT NULL,
    color_hex  VARCHAR(7)  NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_tags_color CHECK (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
    CONSTRAINT uq_tags_id_user UNIQUE (id, user_id)
);

CREATE UNIQUE INDEX ux_tags_user_name ON tags (user_id, lower(name));
CREATE INDEX ix_tags_user ON tags (user_id);

CREATE TABLE transaction_group_tags (
    group_id BIGINT NOT NULL,
    tag_id   BIGINT NOT NULL,
    user_id  BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    PRIMARY KEY (group_id, tag_id),
    CONSTRAINT fk_group_tags_group FOREIGN KEY (group_id, user_id)
        REFERENCES transaction_groups (id, user_id) ON DELETE CASCADE,
    CONSTRAINT fk_group_tags_tag FOREIGN KEY (tag_id, user_id)
        REFERENCES tags (id, user_id) ON DELETE CASCADE
);

CREATE INDEX ix_group_tags_user_tag ON transaction_group_tags (user_id, tag_id);
