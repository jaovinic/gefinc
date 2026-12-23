# Convenções de interface do GEFINC

Leitura obrigatória antes de planejar, implementar ou revisar qualquer mudança visual em `web-app`, `mobile-app` ou `ui-shared`. O objetivo é que toda tela nova pareça parte do mesmo produto.

## Fontes, em ordem de autoridade

1. `.specify/memory/constitution.md`, Princípio VI.
2. `packages/ui-shared/src/styles/theme.css`: tokens e classes `gef-*` em vigor, travados por `theme.spec.ts`. O que é só do web fica em `web.css`; o que é só do app, em `apps/mobile-app/src/styles.css`.
3. Este documento.
4. `docs/gefinc_identidade_visual_design_system.md`: conceito da marca, significado das cores e escala tipográfica. A seção 6 resume a configuração do Tailwind e os valores dos dois temas; se divergir do `theme.css`, vale o `theme.css`.

O `theme.spec.ts` barra cor da paleta padrão do Tailwind e tamanho de texto fora da escala nos templates. Se encontrar outro desvio antigo, ele não é precedente: não o copie, e só o corrija se a tarefa pedir.

## Antes de criar algo visual

1. Abra uma tela parecida e siga a estrutura dela. Boas referências em `packages/ui-shared/src/lib/`: `categories/categories-page.ts` (lista, formulário em painel e exclusão) e `transfers/transfers-page.ts` (cartões no celular e tabela no desktop).
2. Procure o componente em `packages/ui-shared/src/lib/` e a classe `gef-*` no `theme.css`.
3. Só crie componente, classe, token ou ícone novo se nada existente servir, com o motivo escrito no plano. Classe e token novos entram no `theme.css`, com valor para os dois temas e teste no `theme.spec.ts`.

O projeto usa Tailwind 4, configurado em CSS: não crie `tailwind.config.js`. No web e no app, ele só lê o código do próprio app e o `ui-shared` (`source(none)` e `@source` no `styles.css`): não religue a varredura automática.

Não use biblioteca de componentes, de ícones ou fonte de terceiros, nem componentes visuais do Ionic (`ion-button`, `ion-input`, `ion-modal`, `ion-card`) no lugar dos `gef-*`.

## Cores

Só tokens (`text-gefinc-*`, `bg-gefinc-*`, `border-gefinc-*`). Sem hexadecimal, `rgb()`, paleta padrão do Tailwind (vermelho, cinza, branco e afins) ou variante `dark:` em componente: o tema troca as variáveis por `data-theme`.

| Token | Significado |
| --- | --- |
| `primary` | Receita, saldo positivo, pago, ação principal |
| `secondary` | Links, foco de botões, ação de aviso |
| `accent` | Planejamento futuro, recorrência, metas |
| `danger` | Despesa, vencido, erro, ação destrutiva |
| `warning` | A vencer, pendente, atenção |
| `muted` | Texto secundário e rótulos |
| `bg`, `surface`, `border` | Estrutura |

- Fundo cheio de marca usa `primary-fill` ou `danger-fill` com texto `on-accent`. Prefira os botões prontos.
- `danger-soft` é cor de texto, nunca de fundo.
- Foco de campo é neutro (`focus`), nunca verde ou ciano.
- Cor escolhida pelo usuário (conta, categoria, tag) vem dos dados e das paletas existentes; é a exceção ao uso de tokens, junto do logo.
- Cor nunca é o único sinal: acompanhe de ícone, texto ou sinal (+/−).

## Tipografia e valores

- Só a escala do projeto: `text-display-1`, `title-lg`, `title-md`, `title-sm`, `body-base`, `caption`, `micro`. Sem os tamanhos padrão do Tailwind (sm, lg, xl) nem valor arbitrário entre colchetes.
- Título da tela: `<h1 class="text-title-lg font-bold">`. Seção: `<h2 class="text-title-md font-semibold">`.
- Dinheiro: `formatBRL` de `@gefinc/utils`, com `financial-value` e `whitespace-nowrap`; em tabela, alinhado à direita.

## Componentes a usar

| Necessidade | Use | Não use |
| --- | --- | --- |
| Lista de escolha | `gef-select` | `<select>` |
| Data, mês | `gef-date-field`, `gef-month-picker` | `type="date"`, `type="month"` |
| Dinheiro, número inteiro | `gef-money-input`, `gef-number-input` | `type="number"` |
| Senha | `gef-password-field` | `type="password"` solto |
| Conta ou cartão | `gef-account-picker`, `gef-account-badge` | nome em texto solto |
| Tags, cor, ícone da conta | `gef-tag-picker`, `gef-color-swatch`, `gef-icon-picker` | `type="color"` |
| Texto | `gef-label` + `gef-input`; erro em `gef-field-error` | estilo próprio |
| Liga/desliga | `gef-switch-row` + `gef-switch` | checkbox com aparência nativa |
| Poucas opções | `gef-segment` ou `gef-seg-track` + `gef-seg-btn` | botões avulsos |
| Formulário ou detalhe sobreposto | `gef-sheet`, com ações em `gef-sheet-actions` | modal próprio |
| Ação destrutiva | `gef-confirm-dialog` antes de chamar a API | `confirm()` ou ação direta |
| Ações de um item | `gef-action-menu` | fila de botões |
| Carregando, vazio, erro ou sem conexão | `gef-loading`, `gef-empty`, `gef-error` | texto solto |
| Confirmação de sucesso | `NoticeService.toast`, com `undo` quando for reversível | alerta fixo |
| Mensagem na tela | `gef-alert-error`, `-success`, `-warning` | caixa própria |
| Ícone | `gef-icon`, com desenho em `icons/icon-set.ts` | emoji, SVG solto |
| Selo de situação | `gef-badge` com ícone e texto | só cor |
| Cartão | `gef-card` | sombra e borda próprias |

**Botões:** `gef-btn-primary` (uma ação principal por contexto), `gef-btn-secondary`, `gef-btn-danger`, `gef-btn-sm` nas linhas e `gef-icon-btn` só com ícone e `aria-label`. Os de marca ocupam a linha toda; no desktop, use `sm:w-auto` ou `gef-btn-inline`. Em formulário, as ações ficam à direita, com Cancelar antes de Salvar.

## Estrutura das telas

- Página: `<section class="space-y-6">`, com `<header class="flex flex-wrap items-center justify-between gap-3">` contendo o título e a ação principal.
- Lista densa: cartões no celular e tabela no desktop, pelo serviço `Viewport`. Tabela em moldura `overflow-x-auto rounded-xl border border-gefinc-border`, com cabeçalho `bg-gefinc-surface text-caption uppercase text-gefinc-muted`. As classes `gef-table-wrap` e `gef-table` existem só no web (`web.css`), para o painel administrativo; não as use em `ui-shared`.
- Web: menu lateral à esquerda, com ícone e nome. Mobile: ilha com Painel, Lançamentos, Faturas e Mais. "Mais" é uma tela, não um painel. Despesa e receita rápidas em até 3 toques.
- Item de menu novo entra em `nav/nav-items.ts`; do painel administrativo, em `apps/web-app/src/app/admin/admin-nav.ts`.

## Liquid Glass

- O vidro vem das variáveis `--glass-*` e das classes prontas. Nunca escreva `blur()` fixo nem redeclare `backdrop-filter`.
- Desfoque só na ilha, no botão flutuante, nas barras, nos avisos e no véu dos painéis. Cartões, listas e o próprio painel não desfocam.
- Nunca ponha `filter`, `backdrop-filter`, `transform` ou opacidade animada em ancestral de elemento `fixed`: quebra os painéis.
- O efeito é discreto: sem brilhos, reflexos ou gradientes novos. O gradiente Aurora fica nos destaques de marca que já existem.

## Acessibilidade e responsividade

- Contraste AA nos dois temas: 4,5:1 em texto e 3:1 em borda de campo.
- Alvo de toque de 44 px em todas as larguras (`min-h-11`, `gef-hit-area`), sem reduzir no desktop.
- Sem rolagem horizontal da página em 360 px.
- Rótulo em todo campo, `aria-label` em botão de ícone, `role="alert"` em erro, foco visível e uso completo por teclado.
- Respeite movimento reduzido, contraste alto e o modo sem desfoque: as classes prontas já fazem isso.

## Textos

Português do Brasil, frases curtas e diretas, só a primeira letra maiúscula. Botão diz a ação ("Nova categoria", "Excluir"); durante o envio, "Salvando…". Estado vazio explica o próximo passo. Erro da API passa por `messageFor`.

## Conferência antes de entregar

- [ ] Reaproveita componentes, classes e tokens; nada novo sem justificativa.
- [ ] Nenhum hexadecimal, cor padrão do Tailwind, `dark:` ou tamanho de texto fora da escala.
- [ ] Temas claro e escuro, com e sem desfoque.
- [ ] 360 px e desktop; web e mobile, se a tela é compartilhada.
- [ ] Carregamento, vazio, erro e sem conexão.
- [ ] Teclado, foco, rótulos e alvo de 44 px.
- [ ] `npx nx test ui-shared` passa, incluindo `theme.spec.ts`. No mobile, também `apps/mobile-app/src/styles.spec.ts`.
