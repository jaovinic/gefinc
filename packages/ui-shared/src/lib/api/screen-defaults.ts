/**
 * Parâmetros das consultas que as telas fazem ao abrir. Ficam aqui para que o aquecimento da cópia local do
 * app móvel peça exatamente as mesmas URLs que a tela pedirá depois (a chave da cópia é a URL completa).
 */

/** Lançamentos por página na tela de lançamentos. */
export const TRANSACTIONS_PAGE_SIZE = 25;

/** Meses do fluxo de caixa. */
export const CASHFLOW_MONTHS = 12;

/** Meses da projeção de faturas. */
export const PROJECTION_MONTHS = 12;

/** Transferências por página na tela de transferências. */
export const TRANSFERS_PAGE_SIZE = 25;

/** Meses da série histórica exibida por padrão no painel. */
export const DASHBOARD_HISTORY_MONTHS = 6;
