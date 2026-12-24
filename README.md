<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/gefinc-wordmark-dark-1200.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/brand/gefinc-wordmark-light-1200.png" />
  <img alt="GEFINC — Gestão Financeira Pessoal" src="docs/brand/gefinc-wordmark-1200.png" width="420" />
</picture>

### Gestão Financeira Pessoal — Web & Mobile em Monorepo

Controle completo de contas PF/PJ, cartões com limite, crediário, transferências, faturas, orçamentos, metas com aporte automático, simulador de compras, alertas inteligentes, fluxo de caixa projetado e relatórios CSV/PDF — com modo offline no celular, tema escuro/claro (**Aurora FinTech** + *Liquid Glass*) e painel administrativo pronto para *self-hosting*.

<p>
  <img alt="Java 21" src="https://img.shields.io/badge/Java-21-007396?style=flat-square&logo=openjdk&logoColor=white" />
  <img alt="Spring Boot 3.5" src="https://img.shields.io/badge/Spring_Boot-3.5-6DB33F?style=flat-square&logo=springboot&logoColor=white" />
  <img alt="Angular 22" src="https://img.shields.io/badge/Angular-22-DD0031?style=flat-square&logo=angular&logoColor=white" />
  <img alt="Ionic 9 + Capacitor 8" src="https://img.shields.io/badge/Ionic_9-Capacitor_8-3880FF?style=flat-square&logo=ionic&logoColor=white" />
  <img alt="PostgreSQL 16" src="https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white" />
  <img alt="Nx 24" src="https://img.shields.io/badge/Nx-24-143055?style=flat-square&logo=nx&logoColor=white" />
  <img alt="Licença MIT" src="https://img.shields.io/badge/Licença-MIT-00E599?style=flat-square" />
</p>

<p>
  <a href="https://gefinc.tech">Site Oficial</a> ·
  <a href="https://app.gefinc.tech">App Web</a> ·
  <a href="https://m.gefinc.tech">PWA Mobile</a> ·
  <a href="#-galeria-de-telas">Galeria</a> ·
  <a href="#-funcionalidades-principais">Funcionalidades</a> ·
  <a href="#-arquitetura-do-monorepo">Arquitetura</a> ·
  <a href="#-como-executar-localmente">Como executar</a> ·
  <a href="#-aplicativo-móvel-android--ios">Mobile & APK</a> ·
  <a href="#-deploy--self-hosting">Self-Hosting</a>
</p>

</div>

---

## 💡 Sobre o Projeto

O **GEFINC** é um sistema completo de gestão financeira pessoal construído como monorepo [Nx](https://nx.dev/), compartilhando contrato OpenAPI 3.1, regras utilitárias e componentes de interface entre o **Web App** (desktop/gestão analítica) e o **Mobile App** (Android/iOS via Ionic + Capacitor) — além da **Landing Page** institucional em [gefinc.tech](https://gefinc.tech) — servidos por uma API REST segura em **Java 21 + Spring Boot 3.5** com **PostgreSQL 16**.

A aplicação combina design de alta legibilidade em temas **escuro e claro** (sistema visual **Aurora FinTech** com suporte a superfícies *Liquid Glass*), paridade funcional entre Web e Mobile, operação **offline-first** no celular com sincronização automática sem duplicação, e governança operacional completa (painel administrativo, trilha de auditoria, modo de manutenção e conformidade LGPD).

---

## 📸 Galeria de Telas

### Web — Painel do Mês (Tema Escuro & Tema Claro)

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/web-dashboard-dark.png" alt="Painel do mês Web — Tema escuro" />
      <p align="center"><sub><b>Painel do mês (Dark)</b> — Saldo geral, KPIs, Gastos por categoria, Distribuição por cartão e Distribuição por crediário</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/web-dashboard-light.png" alt="Painel do mês Web — Tema claro" />
      <p align="center"><sub><b>Painel do mês (Light)</b> — Mesma hierarquia visual adaptada para ambientes claros</sub></p>
    </td>
  </tr>
</table>

### Web — Lançamentos, Contas e Cartões & Faturas

<table>
  <tr>
    <td width="33.3%">
      <img src="docs/screenshots/web-transactions.png" alt="Lançamentos Web" />
      <p align="center"><sub><b>Lançamentos</b> — Filtros por natureza, status, conta, categoria e período</sub></p>
    </td>
    <td width="33.3%">
      <img src="docs/screenshots/web-accounts.png" alt="Contas e cartões Web" />
      <p align="center"><sub><b>Contas e cartões</b> — PF/PJ, selo <i>Fora do Saldo Geral</i>, cartões vinculados e crediários</sub></p>
    </td>
    <td width="33.3%">
      <img src="docs/screenshots/web-invoices.png" alt="Faturas Web" />
      <p align="center"><sub><b>Faturas</b> — Detalhamento por cartão, pagamento parcial/quitação e projeção futura</sub></p>
    </td>
  </tr>
</table>

### Mobile — Android & iOS (Ionic + Capacitor)

<table>
  <tr>
    <td width="33.3%" align="center">
      <img src="docs/screenshots/mobile-dashboard.png" alt="Painel do mês Mobile" width="260" />
      <p align="center"><sub><b>Painel Mobile</b> — Saldo, receitas e despesas do mês e atalho de novo lançamento</sub></p>
    </td>
    <td width="33.3%" align="center">
      <img src="docs/screenshots/mobile-transactions.png" alt="Lançamentos Mobile" width="260" />
      <p align="center"><sub><b>Lançamentos Mobile</b> — Cartões de lançamentos com baixa rápida e filtros</sub></p>
    </td>
    <td width="33.3%" align="center">
      <img src="docs/screenshots/mobile-more.png" alt="Menu Mais Mobile" width="260" />
      <p align="center"><sub><b>Menu Mais</b> — Acesso a <i>Contas e cartões</i>, <i>Fluxo de caixa</i>, <i>Transferências</i>, <i>Categorias</i>, <i>Minha conta</i> e <i>Configurações</i></sub></p>
    </td>
  </tr>
</table>

---

## ✨ Funcionalidades Principais

### 🏦 Contas, Cartões de Crédito & Crediário
- **Contas bancárias (PF e PJ) e Dinheiro:** saldo inicial configurável, ícones e cores personalizadas, visão separada **PF vs. PJ** (incluindo dinheiro e crediário com titular e resumo inter-titular no painel e no fluxo de caixa), opção **Fora do Saldo Geral** (`includeInBalance`) para reservas/contas separadas, inativação com **Desfazer** e guarda de integridade antes da exclusão.
- **Cartões de crédito & limite:** vinculados a uma conta bancária pagadora, com **limite de crédito configurável** e cálculo automático de **limite comprometido e disponível**, dia de fechamento e dia de vencimento explícitos, ícone e cor própria presentes em lançamentos, faturas e gráficos.
- **Crediário (`STORE_CREDIT`):** controle dedicado de compras a prazo em lojas/carnês, com titular PF/PJ, antecipação de parcelas com desconto e baixa escolhendo a conta pagadora (`paidFromAccountId`) sem duplicar despesas no painel e sem misturar com faturas de cartão.
- **Transferências entre contas:** movimentações entre contas bancárias/dinheiro com histórico próprio e reflexo imediato nos saldos sem distorcer receitas/despesas.

### 🧾 Lançamentos, Faturas & Fluxo de Caixa
- **Receitas e despesas flexíveis:** avulsas/variáveis, fixas (semanais, quinzenais, mensais, trimestrais, semestrais ou anuais, com reajuste desta ocorrência em diante) e parceladas com geração automática das parcelas futuras. A categoria pode ser trocada na tela de lançamentos, só na ocorrência ou nela e nas próximas.
- **Divisão por categorias, tags e observações:** divida um mesmo lançamento entre múltiplas categorias (*splits*, preservados inclusive em trocas em massa), organize lançamentos com **tags reutilizáveis** e adicione **observações** detalhadas.
- **Faturas, projeção e antecipação com desconto:** consulta consolidada por cartão com limite comprometido, pagamento parcial ou quitação integral da fatura (sem dupla contagem dos itens quitados), **antecipação de parcelas com desconto** (em cartão de crédito e crediário) e projeção de faturas futuras.
- **Implantação:** faça backup do banco antes e suba a API **antes** de os clientes serem publicados: o Cloudflare Pages publica web e mobile a partir da `main` automaticamente e a API sobe manualmente, então suba a API antes do merge ou pause o Pages ([guia](docs/deploy-self-hosted-cloudflare-tunnel.md)). Cliente novo com API antiga tem os campos novos ignorados ("Anual" cria um fixo mensal; trocar a categoria só de uma ocorrência responde sucesso sem mudar nada). Depois da migração `V30`, voltar a versão da API exige restaurar o backup: a API antiga não atualiza `month_slot` (mudar o mês de uma ocorrência viola `ck_tx_month_slot`), trata fixo anual como mensal e grava linhas novas sem a unicidade mensal.
- **Painel analítico do mês (Dashboard):** saldo geral até hoje, filtro por titular (**PF / PJ / Todos**), indicadores mensais (**A pagar**, **Pago**, **Atrasado**, **A receber**), **comparativo mensal**, **comprometimento de renda**, **evolução histórica**, **Gastos por categoria** (gráfico de rosca), **Distribuição por cartão** e **Distribuição por crediário**.
- **Fluxo de caixa projetado:** visão mês a mês de entradas, saídas, valores guardados/resgatados em metas, **saldo projetado acumulado** e **curva diária de caixa**, com filtro PF/PJ e resumo inter-titular.
- **Exportação (CSV e PDF):** botão **Exportar** no Painel e em Lançamentos. CSV de lançamentos (com os filtros da tela), resumo por categoria e transferências, com separador `;` (pt-BR) ou `,` e UTF-8 com BOM; relatório mensal ou anual em PDF com os mesmos totais do Painel (com conta, categoria ou tags sai como recorte filtrado, sem saldo e faturas). Gerado sob demanda, sem gravar arquivo no servidor, com textos protegidos contra fórmula de planilha; limites de 20.000 linhas no CSV, 5.000 lançamentos no PDF, uma exportação em andamento por usuário (CSV e PDF juntos), 20 CSVs e 5 PDFs por minuto por usuário, e no servidor inteiro 3 CSVs e 2 PDFs gerados ao mesmo tempo, com mensagens distintas para exportação em andamento, servidor ocupado e cota por minuto. No app, o arquivo vai para o compartilhamento do sistema e exige conexão.

### 📊 Orçamentos, Simulador de Compra & Alertas Inteligentes
- **Orçamento mensal por categoria:** defina tetos mensais por categoria, acompanhe o consumo realizado e projetado em tempo real e receba aviso diretamente no formulário de lançamento quando um gasto se aproxima ou ultrapassa o orçamento planejado.
- **Simulador de compra ("Posso comprar isso?"):** simule compras à vista ou parceladas visualizando imediatamente o impacto no **limite disponível do cartão** e no **fluxo de caixa projetado** dos próximos meses.
- **Alertas inteligentes:** monitoramento configurável com alertas de orçamento por categoria, fatura próxima do vencimento ou acima do habitual e **gastos atípicos**, acessíveis tanto no Web quanto no Mobile.

### 🎯 Metas financeiras
- **Aporte e resgate movimentam contas:** o aporte sai de uma conta bancária ou em dinheiro (exige saldo realizado) e o resgate volta para ela ou outra, sem criar transferência, receita ou despesa. O que está guardado em metas não soma no Saldo Geral.
- **Aporte automático:** um por meta, diário, semanal, a cada 15 dias ou mensal (dias 29 a 31 usam o último dia do mês mais curto). Início hoje aporta ao salvar. Só executa no próprio dia e com saldo, tentando de hora em hora (:05, até 23:05, horário de São Paulo); sem saldo até lá, a ocorrência é pulada, sem acúmulo nem aporte parcial. Com a conta excluída ou inativa o automático não executa (inativa: dá para pausar, e sem pausa ele volta a executar na reativação); concluir ou arquivar a meta o desliga. Ocorrência pulada por falta de saldo gera um toast no painel do mês e um aviso na tela de Metas até ser descartado, só dentro do app (sem notificação push). Enquanto houver automático com conta utilizável, o resgate vai para ela. O horário do job é configurável em `app.goals.auto-contribution-cron` (`-` desliga).
- **Implantação:** faça backup do banco antes e pare a instância anterior (instância única). Depois da migração `V28`, voltar a versão da API exige restaurar o backup (`funding` e `origin` são `NOT NULL` sem padrão).

### 🔐 Autenticação, Segurança & Experiência
- **Cadastro com nome de exibição:** o usuário já informa seu nome na criação de conta (com atualização posterior em *Minha conta* e exibição imediata no cabeçalho).
- **Sessões seguras:** JWT com *refresh token* em cookie `HttpOnly` no web e armazenamento seguro no mobile, rotação de tokens, encerramento das outras sessões ao trocar a senha e recuperação de senha por e-mail.
- **Tema Escuro, Tema Claro & Liquid Glass:** alternância instantânea de tema e modo translúcido respeitando acessibilidade (WCAG 2 A/AA) e preferências do sistema.

### 🛡️ Painel Administrativo & Governança (Web)
- **Papel `ROOT` e administradores:** promoção controlada no banco (`gefinc.allow_root_change`), gestão de usuários, suspensão/reativação, convites de acesso e revogação global de sessões.
- **Parâmetros do sistema:** abertura/fechamento de novos cadastros e **modo de manutenção** com aviso nas telas.
- **Auditoria & LGPD:** trilha de auditoria pseudonimizada, agendamento e cancelamento de exclusão de conta (autoatendimento ou administrativa com motivos e avisos de entrega única).

---

## 🏗️ Arquitetura do Monorepo

```text
gefinc/
├── apps/
│   ├── api-server/          # Backend Java 21 + Spring Boot 3.5 + Flyway + PostgreSQL (+ loadtest/ k6)
│   ├── web-app/             # Frontend Angular 22 (Desktop, gestão analítica e painel admin)
│   ├── web-app-e2e/         # Testes ponta a ponta Web (Playwright + axe-core WCAG)
│   ├── mobile-app/          # App Android & iOS (Ionic 9 + Capacitor 8 + Angular 22 + modo offline)
│   ├── mobile-app-e2e/      # Testes ponta a ponta Mobile em viewport de celular + smoke Android
│   └── landing/             # Landing page institucional estática (gefinc.tech) para Cloudflare Pages
│
├── packages/
│   ├── core-models/         # Contrato OpenAPI 3.1 (gefinc.openapi.yaml) e tipos TS gerados
│   ├── ui-shared/           # Componentes Angular compartilhados, cliente HTTP, tema e gráficos
│   └── utils/               # Utilitários puros (parcelas, vencimento de cartão, moeda BRL)
│
├── docs/                    # Identidade visual, convenções de interface, screenshots, operação e guias de deploy self-hosted
├── specs/                   # Especificações, planos e contratos de domínio (Spec Kit)
├── tools/                   # Gerador de assets da marca, build da landing e verificador de bundle de produção
├── docker-compose.yml       # PostgreSQL 16 e Mailpit para desenvolvimento local
└── docker-compose.selfhost.yml # Stack pronta para produção self-hosted (API, Web, Postgres, Tunnel)
```

---

## 🛠️ Stack Tecnológica

| Camada | Tecnologias |
|---|---|
| **Orquestração** | [Nx 24](https://nx.dev/), TypeScript 6 |
| **Backend** | Java 21, Spring Boot 3.5, Spring Data JPA, Spring Security (JWT), Flyway (33 migrations), Maven Wrapper (`./mvnw`) |
| **Banco de Dados** | PostgreSQL 16 |
| **Relatórios** | [OpenPDF 3](https://github.com/LibrePDF/OpenPDF) (usado sob MPL 2.0) com as fontes DejaVu Sans embutidas ([licença](apps/api-server/src/main/resources/fonts/LICENSE-DejaVu.txt)) |
| **Frontend Web** | Angular 22 (Standalone Components, Signals, `@defer`), Tailwind CSS 4, Chart.js |
| **Mobile** | Ionic 9, Capacitor 8 (Biometria, Secure Storage, Local Notifications, Network, Haptics, Filesystem, Share) |
| **Landing Page** | HTML/JS estático, Tailwind CSS 4, fontes self-hosted (`@fontsource-variable/plus-jakarta-sans`), CSP com hash SHA-256 gerado no build, imagens publicadas com o hash do conteúdo no nome |
| **Contrato & Qualidade** | OpenAPI 3.1 (`openapi-typescript` + `openapi-request-validator-mockmvc`), Jest, JUnit 5, Testcontainers, Playwright, axe-core, Spotless, k6 |

**Dependências da exportação:** o JDK não gera PDF, e o OpenPDF traz tabelas paginadas com cabeçalho repetido sem a diagramação manual do PDFBox; o `brotli4j` que ele declara (só para fontes WOFF2, com binários nativos) é excluído. No app, a WebView não baixa arquivos: `@capacitor/filesystem` grava o arquivo no cache e `@capacitor/share` abre o compartilhamento do sistema (ambos oficiais do Capacitor).

---

## ▶️ Como Executar Localmente

**Pré-requisitos:** Node.js LTS, JDK 21 e Docker (PostgreSQL, Mailpit e Testcontainers). O Maven não precisa estar instalado (`./mvnw`).

1. Copie o arquivo de ambiente de exemplo (ajuste `DB_PORT=5433` caso a porta `5432` já esteja em uso no host):

```bash
cp .env.example .env
```

2. Instale as dependências e inicie todos os serviços em paralelo:

```bash
npm install
npm run dev
```

O comando `npm run dev` sobe **PostgreSQL** e **Mailpit** via Docker Compose e inicia em paralelo:

| Serviço | Endereço |
|---|---|
| **Web App** | http://localhost:4200 |
| **Mobile App (navegador)** | http://localhost:8100 |
| **API REST** | http://localhost:8080/api/v1 |
| **Healthcheck da API** | http://localhost:8080/api/v1/actuator/health |
| **Mailpit (e-mails locais)** | http://localhost:8025 |

---

## 🧪 Testes e Qualidade

```bash
# Lint, testes unitários/integração e build de todo o monorepo
npx nx run-many -t lint test build

# Backend (Testcontainers sobe PostgreSQL 16 automaticamente)
npx nx run api-server:test
npx nx run api-server:format            # Spotless (Google Java Format)

# Frontend compartilhado e Mobile
npx nx test ui-shared
npx nx test mobile-app

# Testes ponta a ponta (Playwright + acessibilidade axe-core)
npx nx e2e web-app-e2e
npx nx e2e mobile-app-e2e

# Contrato OpenAPI -> tipos TypeScript
npx nx run core-models:generate

# Validação de ferramentas, landing page e bundle de produção
npm run brand:test
npm run tools:test
npx nx run-many -t lint test build -p landing
npx nx run mobile-app:check-prod-bundle
npx nx run web-app:check-prod-bundle
```

> O teste de carga (1.000 usuários simultâneos em k6) fica em `apps/api-server/loadtest/concurrent-users.js` e está documentado em [docs/operations.md](docs/operations.md).

---

## 🎨 Identidade Visual (Aurora FinTech)

O GEFINC segue o design system **Aurora FinTech** ([docs/gefinc_identidade_visual_design_system.md](docs/gefinc_identidade_visual_design_system.md)):
- **Paleta:** fundo escuro `#090D16`, superfície `#131B2E`, verde-esmeralda `#00E599`, ciano `#00B4D8`, violeta `#7C3AED` e paleta clara equivalente.
- **Tipografia & Ícones:** fonte *Plus Jakarta Sans Variable* e conjunto unificado de ícones (`gef-icon`).
- **Assets gerados automaticamente:** a partir do SVG-fonte (`packages/ui-shared/src/brand/gefinc-symbol.svg`), todos os favicons, manifesto PWA, ícones Android/iOS, telas de abertura e wordmarks (claro/escuro) são gerados com:

```bash
npm run brand:generate
npm run brand:test
```

**Antes de criar ou alterar uma tela**, siga as [convenções de interface](docs/convencoes_ui.md): tokens de tema, escala de texto, componentes compartilhados e acessibilidade. O Tailwind CSS 4 é configurado em CSS, em [`theme.css`](packages/ui-shared/src/styles/theme.css) (não há `tailwind.config.js`), e os testes de `ui-shared` recusam cores da paleta padrão do Tailwind e tamanhos de texto fora da escala.

**Para trocar um print**, substitua o arquivo em `apps/landing/public/images/` (site) e a cópia de mesmo nome em `docs/screenshots/` (este README). No site, o build muda a URL da imagem quando o conteúdo muda; não use `?v=`.

---

## 📱 Aplicativo Móvel (Android & iOS)

O app móvel oferece **paridade funcional com o Web** (incluindo orçamentos, metas, simulador de compras, alertas inteligentes e compartilhamento de relatórios CSV/PDF) em uma experiência mobile-first com barra de abas:
- **Modo Offline-First:** consulta os últimos dados sincronizados em cache cifrado e enfileira lançamentos e pagamentos offline, sincronizando automaticamente ao reconectar sem duplicação.
- **PWA sem internet:** depois de um acesso com conexão, `m.gefinc.tech` abre e recarrega sem rede. Uma publicação nova é avisada na tela, com o botão *Atualizar*. Para testar: `npx nx run mobile-app-e2e:e2e-pwa` (no Windows, suba a API antes).
- **Bloqueio por biometria** (opcional), **lembretes locais de vencimento** em *Configurações* (acessível pelo menu *Mais*) e **compartilhamento nativo** de relatórios exportados.

### Gerar APK Android (Produção)

Requer Android SDK configurado (`ANDROID_HOME`):

```bash
# 1. Build de produção (usa environment.prod.ts) + sincroniza Capacitor Android/iOS
npx nx run mobile-app:sync

# 2. Conferir que o bundle aponta para a API de produção
npx nx run mobile-app:check-prod-bundle

# 3. Gerar APK de produção assinado (requer as 4 variáveis de keystore abaixo)
export ANDROID_KEYSTORE_PATH=/caminho/seguro/gefinc-release.keystore
export ANDROID_KEYSTORE_PASSWORD='...'
export ANDROID_KEY_ALIAS='gefinc-release'
export ANDROID_KEY_PASSWORD='...'
cd apps/mobile-app/android && ./gradlew assembleRelease -PappVersionCode=1008002 -PappVersionName=1.8.2
```

O APK de produção assinado é gerado em `apps/mobile-app/android/app/build/outputs/apk/release/app-release.apk`. Para instalação rápida de desenvolvimento sem keystore de release, ainda é possível usar `./gradlew assembleDebug` (saída em `app/build/outputs/apk/debug/app-debug.apk`).

#### Release automatizado do APK de produção (GitHub Actions)

O workflow [`.github/workflows/release-android.yml`](.github/workflows/release-android.yml) compila, valida (`check-prod-bundle`, `apksigner verify` e verificação de APK não-debuggable) e publica automaticamente uma **GitHub Release** (`--latest`) com `gefinc-<tag>-android.apk` e `SHA256SUMS.txt` sempre que `main` receber alterações que afetem o `mobile-app` ou seus pacotes compartilhados (`packages/`). Consulte o [Guia operacional passo a passo de release do APK Android](docs/release-android-apk.md) para o checklist completo de implantação, validação em `dry_run` e troubleshooting.

- **Somente produção assinada (`assembleRelease`):** o workflow não faz fallback para `assembleDebug`. Se qualquer segredo da keystore estiver ausente, o job falha imediatamente.
- **Disparo manual (`workflow_dispatch`):** em *Actions > Release Android APK > Run workflow* é possível escolher o incremento SemVer (`patch`/`minor`/`major`), informar uma versão explícita (`version`) ou ativar `dry_run` (gera o APK e salva como artifact por 7 dias sem criar tag/release).
- **Escape hatch:** inclua `[skip release]` ou `[skip mobile-release]` na mensagem do commit na `main` para pular a geração de release naquele push.
- **Migração a partir da `v1.8.1` ou anterior:** versões até `v1.8.1` usavam chave `debug`; quem tiver uma delas instalada precisa desinstalar o app uma única vez antes de migrar para a release assinada de produção. Depois disso, todas as atualizações instalam diretamente por cima.

**Configuração única da keystore de produção (4 GitHub Secrets obrigatórios):**

```bash
# 1. Gerar a keystore definitiva de produção fora do repositório (PKCS12, RSA 4096, validade ~25 anos)
keytool -genkeypair -v \
  -storetype PKCS12 \
  -keystore ~/gefinc-release.keystore \
  -alias gefinc-release \
  -keyalg RSA \
  -keysize 4096 \
  -validity 10000 \
  -dname "CN=GEFINC, OU=Mobile, O=JVTech, L=Sao Paulo, ST=SP, C=BR"

# 2. Codificar a keystore em Base64 em uma única linha (sem quebras)
base64 -w 0 ~/gefinc-release.keystore > ~/gefinc-release.keystore.b64

# 3. Cadastrar os 4 segredos no repositório (ou via Settings > Secrets and variables > Actions)
gh secret set ANDROID_KEYSTORE_BASE64 < ~/gefinc-release.keystore.b64
gh secret set ANDROID_KEYSTORE_PASSWORD
gh secret set ANDROID_KEY_ALIAS --body "gefinc-release"
gh secret set ANDROID_KEY_PASSWORD

# 4. Remover o arquivo .b64 temporário após cadastrar os secrets
rm -f ~/gefinc-release.keystore.b64
```

> **Backup obrigatório:** nunca versione a keystore nem as senhas no Git. Guarde uma cópia cifrada de `gefinc-release.keystore` e das senhas em um cofre de senhas/backup seguro — se a chave de assinatura for perdida, os usuários não conseguirão atualizar o aplicativo por cima sem desinstalar.

> Para desenvolver o app no aparelho contra a API local, gere o build com `npx nx build mobile-app --configuration=development`, sincronize (`cd apps/mobile-app && npx cap sync android`), exponha a API via `adb reverse tcp:8080 tcp:8080` e depois retorne ao build de produção com `npx nx run mobile-app:sync --skip-nx-cache`. O projeto iOS pode ser aberto no Xcode via `npx nx run mobile-app:open -- ios`.

---

## 🚀 Deploy & Self-Hosting

O repositório inclui a stack completa de produção em [`docker-compose.selfhost.yml`](docker-compose.selfhost.yml) e guias detalhados passo a passo:

- [Deploy Self-Hosted com Docker Compose + Cloudflare Tunnel](docs/deploy-self-hosted-cloudflare-tunnel.md)
- [Deploy em Oracle Cloud Always Free (ARM A1 Flex)](docs/deploy-oracle-a1-flex.md)
- [Release Automatizada do APK Android de Produção](docs/release-android-apk.md)
- [Operação: backups, logs, limites de login, offline e teste de carga](docs/operations.md)

---

## 📚 Documentação & Modelo de Dados

### Interface
- [Convenções de interface](docs/convencoes_ui.md)
- [Identidade visual e design system](docs/gefinc_identidade_visual_design_system.md)

### Especificações (Spec Kit)
- [001 — Gestão Financeira Pessoal](specs/001-personal-finance-management/) (`spec.md`, `plan.md`, `data-model.md`, `quickstart.md`)
- [002 — Paridade Mobile & Offline](specs/002-mobile-feature-parity/)
- [003 — Redesign de Contas Bancárias](specs/003-bank-accounts-ui-redesign/)
- [004 — Transferências entre Contas](specs/004-account-transfers/)
- [005 — Painel Administrativo, Auditoria e LGPD](specs/005-admin-panel/)
- [006 — Metas que movimentam contas e aporte automático](specs/006-goal-auto-contribution/)
- [007 — Recorrência flexível de lançamentos fixos](specs/007-flexible-recurrence/)

### Entidades Principais
- `users`, `auth_sessions`, `refresh_tokens`, `user_notices`, `account_deletion_requests`: autenticação, sessões, papéis (`USER`/`ADMIN`/`ROOT`) e ciclo LGPD.
- `accounts`: contas bancárias (PF/PJ, `include_in_balance`), dinheiro, cartões de crédito vinculados (com limite de crédito) e crediários (`STORE_CREDIT`).
- `categories` & `category_budgets`: categorias de receitas e despesas com cores personalizadas e orçamentos mensais por categoria.
- `transaction_groups`, `transactions`, `transaction_splits`, `tags` & `transaction_group_tags`: lançamentos avulsos, fixos (6 frequências) e parcelados, divisão por múltiplas categorias, tags reutilizáveis, observações, vencimento, liquidação e conta pagadora (`paid_from_account_id`).
- `invoice_payments` & `account_transfers`: pagamentos/quitação de faturas de cartão e transferências entre contas.
- `financial_goals`, `goal_contributions`, `goal_schedules`, `goal_schedule_runs`: metas, razão de aportes e resgates, agenda do aporte automático e resultado de cada ocorrência.
- `financial_alerts` & `alert_preferences`: alertas inteligentes de orçamento, fatura e gastos atípicos e preferências do usuário.
- `audit_log`, `audit_log_client`, `system_parameters`, `invitations`: governança administrativa e auditoria.

---

## 📄 Licença

Este projeto está licenciado sob a **Licença MIT** — consulte o arquivo [LICENSE](LICENSE) para mais detalhes.
