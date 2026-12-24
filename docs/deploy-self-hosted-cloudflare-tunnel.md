# Guia de Hospedagem Self-Hosted: PC Sobressalente + Cloudflare Tunnel + Cloudflare Pages

Este documento estabelece o guia de arquitetura e operação para executar a infraestrutura completa do **GEFINC** aproveitando um computador sobressalente (desktop ou notebook em ambiente local/caseiro) em conjunto com a rede de borda da **Cloudflare**.

Essa abordagem adota a **Arquitetura Híbrida (Opção 1)**: a interface web estática roda na CDN global da Cloudflare (alta disponibilidade e baixa latência), enquanto o processamento do backend Spring Boot e a soberania dos dados no PostgreSQL 16 permanecem sob seu controle absoluto no hardware local, expostos com segurança por meio de um **Cloudflare Tunnel (`cloudflared`)**.

---

## 1. Topologia da Arquitetura Híbrida

### 1.1. Por que a Arquitetura Híbrida foi Escolhida?

Hospedar todas as camadas em um computador caseiro tradicionalmente enfrenta gargalos: banda de upload residencial limitada, conexões sob **CGNAT** (sem IPv4 público dedicado) e lentidão na entrega de assets estáticos da aplicação web.

A arquitetura híbrida resolve cada um desses pontos:

1. **Frontend no Cloudflare Pages:**
   - Os arquivos estáticos compilados da aplicação Angular (HTML, JS, CSS, fontes e ícones) são distribuídos em mais de 300 data centers ao redor do mundo.
   - O tráfego de navegação web comum não consome a largura de banda de upload residencial.
   - Se o computador sobressalente for desligado ou reiniciar para manutenção, a página web continua respondendo instantaneamente (apenas exibindo estado desconectado ou aguardando reconexão da API).
2. **Backend e Banco de Dados no Computador Sobressalente:**
   - O **Java 21**, o **Spring Boot 3.5** e o **PostgreSQL 16** contam com os recursos brutos do hardware (CPU e memória RAM física), sem restrições de planos gratuitos em nuvem e sem custos de instâncias pagas.
   - Os dados financeiros ficam armazenados exclusivamente no disco do seu dispositivo.
3. **Cloudflare Tunnel (`cloudflared`):**
   - Conecta o backend caseiro à rede mundial de forma direta e criptografada sem a necessidade de expor o IP da residência ou realizar configurações arriscadas de *port forwarding* no roteador.

### 1.2. Diagrama de Comunicação

```text
                                       +-------------------------------------------------------+
                                       |                Borda Global Cloudflare                |
                                       +-------------------------------------------------------+
                                          |                         |                        |
       Acesso Desktop                     | Redirecionamento Mobile | Acesso Mobile          | Requisições de API
     (app.gefinc.tech)                    | (User-Agent na Borda)   | (m.gefinc.tech)        | (api.gefinc.tech)
          |                               | (302 -> m.gefinc.tech)  |                        |
          v                               v                         v                        v
+-------------------+           +-------------------+     +-------------------+    +-------------------+
|   Navegador Web   | --------> | Cloudflare Pages  |     | Cloudflare Pages  |    |  Cloudflare Edge  |
|     (Desktop)     |           |   (gefinc-web)    |     |  (gefinc-mobile)  |    | (Terminação TLS)  |
+-------------------+           +-------------------+     +-------------------+    +-------------------+
          |                               |                         |                        |
          |                               v                         v                        |
          +---------------------> Chamadas Diretas a api.gefinc.tech (CORS + Cookies) <-------+
                                                                                             | Túnel Seguro Outbound
                                                                                             | (HTTP/2 ou QUIC)
                                                                                             v
================================================================================ | =======================
REDE LOCAL RESIDENCIAL (Atrás de CGNAT / Roteador Doméstico)                     |  Túnel Criptografado
================================================================================ v
                                                                   +---------------------------+
                                                                   |   Container cloudflared   |
                                                                   +---------------------------+
                                                                                 | Rede Docker interna
                                                                                 v (gefinc-net)
                                                                   +---------------------------+
                                                                   |   Container api-server    |
                                                                   |     (Spring Boot 3.5)     |
                                                                   +---------------------------+
                                                                                 |
                                                                                 v Porta 5432 interna
                                                                   +---------------------------+
                                                                   |    Container postgres     |
                                                                   |      (PostgreSQL 16)      |
                                                                   +---------------------------+
```

---

## 2. Como Funciona o Cloudflare Tunnel

O **Cloudflare Tunnel** (executado pelo daemon leve `cloudflared`) revoluciona a hospedagem self-hosted:

- **Conexões Apenas de Saída (*Outbound-only*):** O daemon `cloudflared` inicia conexões seguras de dentro da sua rede local em direção aos servidores da Cloudflare via portas 7844 (UDP/QUIC) ou 443 (TCP/HTTP2).
- **Sem Port Forwarding:** Nenhuma porta precisa ser aberta no roteador residencial (dispensando DMZ, UPnP ou NAT redirection).
- **Transposição Completa de CGNAT:** Funciona perfeitamente em conexões de banda larga com IP dinâmico ou sob redes CGNAT (*Carrier-Grade NAT*), onde a operadora compartilha um mesmo IPv4 público entre múltiplos clientes e impede a abertura de portas convencionais.
- **Terminação TLS Automática:** Os certificados HTTPS válidos são emitidos e gerenciados pela própria Cloudflare na borda. Clientes web e móveis comunicam-se via TLS moderno sem você precisar rodar servidores ACME ou se preocupar com renovação de certificados.
- **Proteção de IP e Mitigação de Ataques:** O endereço de IP residencial nunca é revelado nos registros DNS públicos, protegendo a rede doméstica contra varreduras de portas e ataques de negação de serviço (DDoS).

---

## 3. Preparação do Computador Sobressalente

### 3.1. Ajustes de Hardware na BIOS/UEFI

Para garantir que o computador funcione como um servidor autônomo (*headless*), acesse a BIOS/UEFI durante a inicialização (teclas `F2`, `Del` ou `F10` dependendo do fabricante):

1. **Recuperação de Energia (*AC Power Loss Recovery*):**
   - Procure por *Restore AC Power Loss*, *After Power Loss* ou *State After G3*.
   - Altere para **Power On** (ou **Always On**). Caso ocorra uma falta de energia elétrica no local, o computador ligará automaticamente assim que a eletricidade retornar.
2. **Desativar Suspensão Automática de Hardware:**
   - Desative recursos de economia de energia agressivos como *Deep Sleep (C-States)* excessivos se causarem instabilidade em interfaces de rede.
3. **Boot Headless:**
   - Certifique-se de que a opção *Halt on Errors* não esteja configurada para travar caso não haja monitor ou teclado conectados.

### 3.2. Preparação do Sistema Operacional (Ubuntu Server / Debian)

Recomenda-se a instalação de **Ubuntu 24.04 LTS**, **Ubuntu 22.04 LTS** ou **Debian 12** (versões Server, sem interface gráfica de desktop, para economizar recursos).

#### Desativar Hibernação e Suspensão no systemd

Servidores nunca devem entrar em estado de suspensão ou espera:

```bash
sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target
```

#### Se o hardware for um Notebook sobressalente (Tampa Fechada)

Caso esteja reaproveitando um notebook, configure o sistema para ignorar o fechamento da tampa:

Edite `/etc/systemd/logind.conf`:

```bash
sudo sed -i 's/#HandleLidSwitch=suspend/HandleLidSwitch=ignore/' /etc/systemd/logind.conf
sudo sed -i 's/#HandleLidSwitchExternalPower=suspend/HandleLidSwitchExternalPower=ignore/' /etc/systemd/logind.conf
sudo systemctl restart systemd-logind
```

#### Fixação de IP Local na LAN

Defina um endereço IP estático para o servidor local (exemplo: `192.168.1.150`). A maneira mais simples e recomendada é via **reserva de endereço MAC no servidor DHCP do seu roteador residencial**.

### 3.3. Instalação do Docker e Docker Compose

Instale a versão oficial do Docker Engine:

```bash
# 1. Atualizar repositórios e instalar pacotes básicos
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl ca-certificates gnupg lsb-release

# 2. Configurar a chave GPG do repositório Docker
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

# 3. Adicionar repositório estável
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(lsb_release -cs) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

# 4. Instalar Docker e plugins
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# 5. Adicionar o usuário atual ao grupo docker (dispensa uso de sudo no dia a dia)
sudo usermod -aG docker $USER
newgrp docker
```

---

## 4. Configuração do Cloudflare Tunnel no Dashboard

Antes de subir os containers no computador local, crie o túnel na Cloudflare:

1. Acesse o **Cloudflare Zero Trust Dashboard**: [https://one.dash.cloudflare.com](https://one.dash.cloudflare.com).
2. Vá em **Networks** > **Tunnels** > clique em **Create a Tunnel**.
3. Selecione o tipo de conector **Cloudflare (`cloudflared`)** e clique em **Next**.
4. Dê um nome ao túnel (exemplo: `gefinc-selfhost-tunnel`).
5. Na tela seguinte (*Install and run a connector*), localize a seção **Docker**. Você verá um comando contendo um token longo:

   ```bash
   docker run cloudflare/cloudflared:latest tunnel --no-autoupdate run --token <SEU_TUNNEL_TOKEN>
   ```

   **Copie apenas o token** (a sequência alfanumérica longa após `--token`). Guarde-o para o arquivo `.env`.
6. Na aba **Public Hostnames** do túnel:
   - Clique em **Add a public hostname**.
   - **Subdomain:** `api`
   - **Domain:** selecione seu domínio registrado na Cloudflare (ex: `gefinc.tech`).
   - **Path:** deixe vazio.
   - **Service:**
     - **Type:** `HTTP`
     - **URL:** `api-server:8080` *(este é o nome do container da API e sua porta dentro da rede Docker)*.
7. Salve o hostname. A Cloudflare criará automaticamente a entrada CNAME necessária no seu DNS apontando `api.gefinc.tech` para a rota interna do túnel.

---

## 5. Preparação da Aplicação e Docker Compose Local

No computador local sobressalente, clone o repositório do GEFINC:

```bash
cd ~
git clone https://github.com/seu-usuario/gefinc.git
cd gefinc
```

### 5.1. Dockerfile Otimizado Multi-Stage (Java 21 / Spring Boot)

Antes de executar a compilação dos containers, certifique-se de que o arquivo `apps/api-server/Dockerfile` existe na sua árvore de código. Caso ainda não tenha sido criado, crie-o com a estrutura multi-stage baseada na imagem oficial Eclipse Temurin:

```dockerfile
# Estágio 1: Build da aplicação com Maven e JDK 21
FROM eclipse-temurin:21-jdk-jammy AS builder
WORKDIR /workspace

# Instalar Maven nativo para evitar timeouts do wrapper
RUN apt-get update && apt-get install -y maven && rm -rf /var/lib/apt/lists/*

# Copiar apenas o descritor de dependências primeiro (otimização de cache)
COPY apps/api-server/pom.xml .

# Baixar dependências
RUN mvn dependency:go-offline -B

# Copiar o código-fonte e compilar o .jar
COPY apps/api-server/src src
RUN mvn clean package -DskipTests -B

# Estágio 2: Imagem final enxuta com JRE 21
FROM eclipse-temurin:21-jre-jammy
WORKDIR /app

# Usuário de sistema não privilegiado
RUN groupadd -r gefinc && useradd -r -g gefinc gefinc

COPY --from=builder /workspace/target/*.jar app.jar
RUN chown -R gefinc:gefinc /app

USER gefinc

EXPOSE 8080

ENTRYPOINT ["java", "-jar", "app.jar"]
```

### 5.2. Arquivo `docker-compose.selfhost.yml`

Crie o arquivo `docker-compose.selfhost.yml` na raiz do repositório:

```yaml
name: gefinc-selfhost

services:
  postgres:
    image: postgres:16-alpine
    container_name: gefinc-postgres
    restart: unless-stopped
    environment:
      POSTGRES_DB: ${POSTGRES_DB:-gefinc}
      POSTGRES_USER: ${DB_USER:-gefinc}
      POSTGRES_PASSWORD: ${DB_PASSWORD}
    volumes:
      - gefinc-pgdata:/var/lib/postgresql/data
    healthcheck:
      test:
        ['CMD-SHELL', 'pg_isready -U ${DB_USER:-gefinc} -d ${POSTGRES_DB:-gefinc}']
      interval: 5s
      timeout: 5s
      retries: 10
    networks:
      - gefinc-net

  api-server:
    build:
      context: .
      dockerfile: apps/api-server/Dockerfile
    container_name: gefinc-api
    restart: unless-stopped
    # Dá tempo de a fila de e-mails (até 30 s) terminar antes do SIGKILL em reinício/deploy.
    stop_grace_period: 40s
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      DB_URL: jdbc:postgresql://postgres:5432/${POSTGRES_DB:-gefinc}
      DB_USER: ${DB_USER:-gefinc}
      DB_PASSWORD: ${DB_PASSWORD}
      JWT_SECRET: ${JWT_SECRET}
      # Obrigatórias em produção: URL pública do front (sem barra final) e remetente validado no provedor.
      APP_BASE_URL: '${APP_BASE_URL:?defina APP_BASE_URL com a URL pública do front, sem barra final}'
      # Origens autorizadas no CORS (front desktop, front mobile na web e esquemas nativos do Capacitor).
      APP_SECURITY_CORS_ORIGINS: '${APP_SECURITY_CORS_ORIGINS:-${APP_BASE_URL},https://m.gefinc.tech,capacitor://localhost,https://localhost}'
      # Obrigatório e distinto do JWT_SECRET: chave HMAC dos identificadores pseudonimizados (auditoria,
      # histórico de envios). Mínimo de 32 bytes; gere com `openssl rand -base64 48`. Não rotacione.
      PSEUDONYM_SECRET: '${PSEUDONYM_SECRET:?defina PSEUDONYM_SECRET (>= 32 bytes; gere com: openssl rand -base64 48)}'
      # IP real do cliente: a API NÃO confia em X-Forwarded-For (FORWARD_HEADERS_STRATEGY=none). Só lê o
      # cabeçalho CF-Connecting-IP quando a conexão vem de um proxy listado em TRUSTED_PROXY_CIDRS, que
      # aqui é o IP fixo do cloudflared nesta rede. Se TRUSTED_PROXY_CIDRS não incluir o túnel, todos os
      # usuários passam a compartilhar o IP do túnel e o limite de login por IP vira global.
      FORWARD_HEADERS_STRATEGY: none
      TRUSTED_PROXY_CIDRS: ${TRUSTED_PROXY_CIDRS:-172.28.0.10/32}
      # E-mail de redefinição de senha. Brevo: smtp-relay.brevo.com, porta 587, SMTP_AUTH e SMTP_STARTTLS=true.
      SMTP_HOST: '${SMTP_HOST:?defina SMTP_HOST (ex.: smtp-relay.brevo.com)}'
      SMTP_PORT: ${SMTP_PORT:-587}
      SMTP_USER: ${SMTP_USER:-}
      SMTP_PASSWORD: ${SMTP_PASSWORD:-}
      SMTP_AUTH: ${SMTP_AUTH:-true}
      SMTP_STARTTLS: ${SMTP_STARTTLS:-true}
      MAIL_FROM: '${MAIL_FROM:?defina MAIL_FROM com um remetente validado no provedor de e-mail}'
      JAVA_TOOL_OPTIONS: '-Xms512m -Xmx1536m -XX:+UseG1GC'
    expose:
      - '8080'
    networks:
      - gefinc-net

  cloudflared:
    image: cloudflare/cloudflared:latest
    container_name: gefinc-tunnel
    restart: unless-stopped
    command: tunnel --no-autoupdate run
    environment:
      TUNNEL_TOKEN: ${CLOUDFLARE_TUNNEL_TOKEN}
    depends_on:
      - api-server
    networks:
      gefinc-net:
        # IP fixo: é o único proxy em que a API confia para ler o IP real do cliente.
        ipv4_address: 172.28.0.10

volumes:
  gefinc-pgdata:

networks:
  gefinc-net:
    driver: bridge
    ipam:
      config:
        # Se esta sub-rede colidir com a LAN do host, troque-a junto com o ipv4_address do cloudflared
        # e com TRUSTED_PROXY_CIDRS.
        - subnet: 172.28.0.0/24
```

> [!IMPORTANT]
> **Segurança de Rede:** Observe que nenhum serviço mapeia portas para o host (`ports:` foi intencionalmente omitido). O banco de dados e a API comunicam-se exclusivamente na rede isolada `gefinc-net`. Nem mesmo outros dispositivos na rede Wi-Fi local conseguem conectar diretamente na porta 5432 ou 8080; todo o tráfego externo passa obrigatoriamente autenticado através da borda da Cloudflare pelo container `cloudflared`.

> [!NOTE]
> **Preservação Segura do IP Real e Isolamento:** A combinação de `FORWARD_HEADERS_STRATEGY=none`, IP fixo do `cloudflared` (`172.28.0.10`) e `TRUSTED_PROXY_CIDRS=172.28.0.10/32` garante que a API só aceite o cabeçalho `CF-Connecting-IP` repassado diretamente pelo túnel da Cloudflare. Nenhuma requisição forjada direta ou interna consegue manipular o IP do cliente. Isso garante que o limitador de tentativas de login contra ataques de força bruta (máximo de 20 falhas por IP) e as trilhas de auditoria operem com precisão para cada visitante real.

### 5.3. Arquivo de Variáveis de Ambiente (`.env`)

Gere senhas e segredos criptograficamente seguros e monte seu arquivo `.env`:

```bash
# Gerar segredos seguros
JWT_KEY=$(openssl rand -hex 32)
PSEUDO_KEY=$(openssl rand -base64 48)
DB_PASS=$(openssl rand -hex 16)

cat <<EOF > .env
# Configurações do Banco de Dados
POSTGRES_DB=gefinc
DB_USER=gefinc_admin
DB_PASSWORD=${DB_PASS}

# Segurança da API
JWT_SECRET=${JWT_KEY}
PSEUDONYM_SECRET=${PSEUDO_KEY}
TRUSTED_PROXY_CIDRS=172.28.0.10/32
APP_BASE_URL=https://app.gefinc.tech
# APP_SECURITY_CORS_ORIGINS=https://app.gefinc.tech,https://m.gefinc.tech,capacitor://localhost,https://localhost

# Token de autenticação do Cloudflare Tunnel
CLOUDFLARE_TUNNEL_TOKEN=eyJhIjoi...seu_token_gerado_no_painel_aqui...

# Cloudflare R2 - Backups Offsite
R2_ACCOUNT_ID=seu_account_id_cloudflare_aqui
R2_BUCKET_NAME=gefinc-db-backups

# E-mail da redefinição de senha (obrigatório em produção; exemplo com Brevo).
# Login e chave SMTP são gerados no painel do provedor (SMTP & API > SMTP).
# O domínio do remetente precisa estar autenticado (SPF/DKIM/DMARC) e o remetente validado.
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_USER=seu_login_smtp_do_provedor
SMTP_PASSWORD=sua_chave_smtp_do_provedor
SMTP_AUTH=true
SMTP_STARTTLS=true
MAIL_FROM=no-reply@gefinc.tech
EOF

# Proteger leitura do arquivo
chmod 600 .env
```

### 5.4. Inicialização e Monitoramento dos Containers

Inicie a pilha local:

```bash
docker compose -f docker-compose.selfhost.yml up -d --build
```

Acompanhe os logs da conexão do túnel e inicialização da API:

```bash
# Verificar conexão do túnel Cloudflare
docker compose -f docker-compose.selfhost.yml logs -f cloudflared

# Verificar logs do Spring Boot
docker compose -f docker-compose.selfhost.yml logs -f api-server
```

Assim que o container `cloudflared` registrar mensagens como `Connection registered`, a API estará acessível mundialmente em `https://api.gefinc.tech`.

### 5.5. Passo de Verificação do IP Real e Imutabilidade

Com a API e o túnel ativos, valide a correta captura do IP e a barreira de isolamento:
1. Faça uma tentativa de login incorreta ou acesse a API pelo domínio público (`https://api.gefinc.tech`).
2. Como administrador no painel em `/admin/audit`, confira que o registro de auditoria capturou exatamente o seu **IP público real** (repassado pelo Cloudflare Tunnel via `CF-Connecting-IP`).
3. Comprove que a API ignora cabeçalhos forjados executando uma chamada interna a partir de outro container na rede Docker:
   ```bash
   docker compose -f docker-compose.selfhost.yml exec -T postgres curl -s -H 'CF-Connecting-IP: 203.0.113.199' http://api-server:8080/api/v1/system/status
   ```
   Como a requisição interna parte do container `postgres` (cujo IP difere de `172.28.0.10`), o cabeçalho forjado é sumariamente descartado e a API registra o IP físico da conexão interna.

---

## 6. Deploy do Frontend Web Desktop no Cloudflare Pages (app.gefinc.tech)

A aplicação web Angular (`apps/web-app`) será hospedada de forma estática no Cloudflare Pages.

### 6.1. Configuração do Projeto no Cloudflare Dashboard

1. No painel da Cloudflare, navegue até **Workers & Pages** > **Overview** > **Create application** > **Pages** > **Connect to Git**.
2. Selecione o repositório do GEFINC no GitHub/GitLab.
3. Defina as configurações de compilação:
   - **Project name:** `gefinc-web`
   - **Production branch:** `main` (ou a sua branch padrão)
   - **Framework preset:** `None`
   - **Build command:** `npx nx build web-app --configuration=production`
   - **Build output directory:** `dist/apps/web-app/browser`
4. Em **Environment variables** (Variáveis de ambiente do build):
   - Adicione: `NODE_VERSION` = `22`
5. Clique em **Save and Deploy**.

### 6.2. Fallback SPA (`_redirects`), Headers (`_headers`) e CORS

Os arquivos colocados na pasta `apps/web-app/public/` são copiados diretamente para a raiz do pacote de build final.

#### Arquivo `apps/web-app/public/_redirects`

Crie o arquivo `apps/web-app/public/_redirects` apenas com o fallback das rotas internas do Angular:

```text
/*  /index.html  200
```

> [!NOTE]
> O Cloudflare Pages **não** faz proxy para outro host: a regra de status `200` (rewrite) só vale para caminhos do mesmo site, e uma regra como `/api/* https://api.gefinc.tech/... 200` é ignorada (a rota cai no fallback e devolve o `index.html`; um `POST` de login retorna 405). Por isso o web chama a API **diretamente** em `https://api.gefinc.tech/api/v1`.
>
> - O build de produção (`--configuration=production`) troca `environment.ts` por `apps/web-app/src/environments/environment.prod.ts`, que contém `apiUrl: 'https://api.gefinc.tech/api/v1'`. Ajuste esse valor para o seu domínio. Em desenvolvimento, `environment.ts` mantém `/api/v1` e o `proxy.conf.json` encaminha `/api` para `localhost:8080`.
> - `APP_BASE_URL` no backend deve ser exatamente `https://app.gefinc.tech`, **sem barra final**: é a origem liberada no CORS e a base dos links enviados por e-mail.
> - O cookie `gefinc_refresh` (`Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`) funciona porque `app.` e `api.` pertencem ao mesmo *site* (mesmo domínio registrável); o front usa `withCredentials`.
> - Não funcionam contra a API de produção: previews `*.pages.dev` e `localhost:4200` (o CORS responde 403 e o cookie seria cross-site).

#### Origens autorizadas no CORS (`APP_SECURITY_CORS_ORIGINS`)

A lista padrão configurada em `docker-compose.selfhost.yml` (espelhando `app.security.cors-origins` em `apps/api-server/src/main/resources/application.yml`) autoriza quatro origens, cada uma para um cliente oficial:

- **`${APP_BASE_URL}`** (ex.: `https://app.gefinc.tech`): aplicativo web desktop servido no Cloudflare Pages.
- **`https://m.gefinc.tech`**: aplicativo mobile na web (PWA) servido no Cloudflare Pages.
- **`capacitor://localhost`**: aplicativo nativo iOS (esquema padrão da WebView do Capacitor no iOS).
- **`https://localhost`**: aplicativo nativo Android (esquema padrão da WebView do Capacitor no Android quando `server.androidScheme` não é alterado).

> [!NOTE]
> **Por que `https://localhost` no CORS não compromete o refresh token do web:** o cookie `gefinc_refresh` é emitido com `HttpOnly`, `Secure` e `SameSite=Strict` (em `Path=/api/v1/auth`). Por causa do `SameSite=Strict`, navegadores nunca anexam esse cookie em requisições *cross-site* vindas de `https://localhost` (domínio registrável distinto de `gefinc.tech`). Já o app Android nativo não usa cookie — ele trafega o token de acesso via `Authorization: Bearer` e o refresh token no armazenamento seguro do aparelho.

#### Arquivo `apps/web-app/public/_headers`

Crie o arquivo `apps/web-app/public/_headers` para aplicar cabeçalhos defensivos de HTTP e regras de cache. Os arquivos gerados pelo build (`main-*.js`, `chunk-*.js`, `polyfills-*.js`, `styles-*.css` e as fontes em `media/`) têm hash no nome e podem ser cacheados por um ano; o `index.html` deve sempre ser revalidado. O Cloudflare Pages aceita apenas um `*` (splat) por regra, por isso as regras são por prefixo:

```text
/*
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload

/main-*.js
  Cache-Control: public, max-age=31536000, immutable

/chunk-*.js
  Cache-Control: public, max-age=31536000, immutable

/polyfills-*.js
  Cache-Control: public, max-age=31536000, immutable

/styles-*.css
  Cache-Control: public, max-age=31536000, immutable

/media/*
  Cache-Control: public, max-age=31536000, immutable

/index.html
  Cache-Control: no-cache

/
  Cache-Control: no-cache
```

> [!NOTE]
> Por causa do fallback SPA, um `.js` inexistente devolve o `index.html` com status 200 (*soft 404*) em vez de 404. Após o deploy, confirme no painel/`curl -I` que os cabeçalhos de cache foram aplicados aos arquivos `.js` e `.css`.

### 6.3. Associação de Domínio Personalizado

No Cloudflare Pages, vá na aba **Custom domains** do projeto e associe o subdomínio: `app.gefinc.tech`. A Cloudflare gerará os apontamentos de DNS e certificados SSL automaticamente.

---

## 7. Deploy do Frontend Mobile no Cloudflare Pages (m.gefinc.tech)

O aplicativo móvel (`apps/mobile-app`) do GEFINC foi construído com Angular e Capacitor. Graças à abstração de portas e aos fallbacks do ecossistema Capacitor (como o `@aparajita/capacitor-secure-storage`, que degrada transparentemente para o `localStorage` no navegador), a mesma base de código funciona tanto como aplicativo nativo (APK) quanto como **Web App / PWA responsivo para celulares**.

Hospedar essa versão no Cloudflare Pages sob `m.gefinc.tech` oferece aos usuários de smartphones uma experiência rápida e fluida sem exigir instalação de loja de aplicativos.

### 7.1. Configuração do Projeto no Cloudflare Dashboard

1. No painel da Cloudflare, navegue até **Workers & Pages** > **Overview** > **Create application** > **Pages** > **Connect to Git**.
2. Conecte ao mesmo repositório do GEFINC no GitHub/GitLab.
3. Defina as configurações de compilação:
   - **Project name:** `gefinc-mobile`
   - **Production branch:** `main` (ou a sua branch padrão)
   - **Framework preset:** `None`
   - **Build command:** `npx nx build mobile-app --configuration=production`
   - **Build output directory:** `dist/apps/mobile-app/browser`
4. Em **Environment variables** (Variáveis de ambiente do build):
   - Adicione: `NODE_VERSION` = `22`
5. Clique em **Save and Deploy**.

### 7.2. Fallback SPA (`_redirects`), Headers (`_headers`) e Comunicação

Os arquivos de infraestrutura web em `apps/mobile-app/public/` são automaticamente copiados para a raiz do pacote de build:

- **`apps/mobile-app/public/_redirects`**:
  ```text
  /*  /index.html  200
  ```
  Garante que qualquer recarregamento de página ou rota interna do Angular (ex.: `/carteira`, `/login`, `/lancamentos`) receba `200` e seja atendida pelo roteador SPA do front, evitando erros `404 Not Found`.

- **`apps/mobile-app/public/_headers`**:
  Configura cabeçalhos de segurança HSTS, `nosniff`, `DENY` de frames e políticas de revalidação de bundles JS/CSS (`no-cache` para revalidação atômica e cache imutável para assets em `media/`).

- **Endpoint da API (`apiUrl`):**
  O build de produção (`--configuration=production`) substitui `environment.ts` por `apps/mobile-app/src/environments/environment.prod.ts`, que aponta diretamente para `https://api.gefinc.tech/api/v1`.

- **CORS e Cookies:**
  O backend Spring Boot em `docker-compose.selfhost.yml` autoriza a origem `https://m.gefinc.tech` via `APP_SECURITY_CORS_ORIGINS`. Como `app.gefinc.tech`, `m.gefinc.tech` e `api.gefinc.tech` pertencem ao mesmo domínio registrável (`gefinc.tech`), as requisições autenticadas funcionam com credenciais de sessão completas.

### 7.3. Associação de Domínio Personalizado

No Cloudflare Pages, acesse a aba **Custom domains** do projeto `gefinc-mobile` e associe o subdomínio: `m.gefinc.tech`.

### 7.4. Abertura sem internet (service worker)

O build de produção do `mobile-app` inclui um service worker que guarda os arquivos do aplicativo (HTML, JavaScript, CSS, fontes e ícones). Depois de um acesso com conexão, o PWA abre e recarrega sem rede. O registro é `gefinc-sw.js`, um filtro na frente do `ngsw-worker.js` do Angular que deixa a API e as outras origens fora do worker: sem ele, uma falha de rede viraria um `504` e o app deixaria de usar a cópia local e a fila. Respostas da API não são guardadas pelo worker. O APK não registra service worker.

**Depois de publicar**, confira:

```bash
curl -I https://m.gefinc.tech/gefinc-sw.js
curl -I https://m.gefinc.tech/ngsw.json
curl -I https://m.gefinc.tech/
# Os três com Cache-Control: no-cache. Veja também se a borda injetou algum Content-Security-Policy.
```

A Cloudflare **não pode alterar o HTML nem os bundles** de `m.gefinc.tech`: o `ngsw.json` leva o hash de cada arquivo, e um arquivo modificado na borda impede a instalação da versão. Mantenha desligados para esse host o Web Analytics automático (injeta script), o Rocket Loader e a ofuscação de e-mail.

**Comportamentos a conhecer:**

- O aplicativo abre pela cópia guardada. Por isso a Regra 2 da Seção 8 ("Para computador") **deixa de redirecionar quem já tem o worker**; o link "Versão Desktop" do menu Mais continua funcionando.
- O navegador não tem o bloqueio por biometria: quem estiver com o aparelho desbloqueado vê, sem rede, os dados já sincronizados. Sair da conta apaga a cópia.
- Uma versão nova é baixada em segundo plano e aplicada quando a pessoa toca em "Atualizar" (ou numa abertura posterior).

### 7.5. Desativar o service worker (emergência)

**Não** use o rollback do Cloudflare Pages para uma versão anterior ao worker: o `_redirects` devolve `index.html` na URL do worker e o worker antigo continua ativo nos aparelhos. O caminho é publicar o worker de desativação:

1. Copie `tools/pwa/kill-sw.js` sobre `apps/mobile-app/public/gefinc-sw.js`.
2. Em `apps/mobile-app/src/environments/environment.prod.ts`, ponha `serviceWorker: false`.
3. Publique e **mantenha assim por meses**: cada aparelho só se desativa quando voltar a acessar.

Ele remove o registro e os caches de arquivos, não recarrega as abas abertas à força e não toca em `localStorage` nem IndexedDB (sessão, cópia local e fila continuam).

> [!NOTE]
> Ao publicar o worker de desativação, o job de CI `e2e-pwa` deve falhar, e isso é **esperado**: os testes aguardam o worker assumir a página e guardar os arquivos (`waitForPrecache`), o que nunca se completa com o worker de desativação. Essa falha não significa que a correção de emergência deu errado.

---

## 8. Redirecionamento Automático Bidirecional (Cloudflare Redirect Rules)

Para oferecer uma experiência completa e contínua, o redirecionamento entre a versão desktop (`app.gefinc.tech`) e a versão móvel (`m.gefinc.tech`) deve ser **bidirecional**:
1. Quando um smartphone abre `app.gefinc.tech`, vai para `m.gefinc.tech`.
2. Quando o usuário ativa a opção **"Para computador" / "Versão para desktop"** no navegador do celular (ou abre `m.gefinc.tech` pelo computador), o navegador recarrega a página enviando um User-Agent de desktop e deve ser redirecionado automaticamente para `app.gefinc.tech`.

Fazer isso na **Borda da Cloudflare (CDN Edge)** via **Redirect Rules** garante troca instantânea com preservação integral de parâmetros de URL e rotas profundas.

### 8.1. Regra 1: Celular para m.gefinc.tech

1. No **Cloudflare Dashboard**, selecione o domínio `gefinc.tech`.
2. No menu lateral, acesse **Rules** (Regras) > **Redirect Rules** (Regras de Redirecionamento).
3. Clique em **Create rule** (Criar regra).
4. Configure os campos:
   - **Rule name:** `Redirecionar Celular para m.gefinc.tech`
   - Em **When incoming requests match...**, selecione **Custom filter expression** e clique em **Edit expression**:
     ```text
     http.host eq "app.gefinc.tech" and (lower(http.user_agent) contains "mobile" or lower(http.user_agent) contains "android" or lower(http.user_agent) contains "iphone") and not (http.request.uri.query contains "view=desktop" or http.cookie contains "gefinc_view=desktop" or http.request.uri.path contains "." or http.request.uri.path eq "/google3c65df6779d5595f")
     ```
   - Em **Then... (URL Redirect)**:
     - **Type:** `Dynamic`
     - **Expression:**
       ```text
       concat("https://m.gefinc.tech", http.request.uri.path)
       ```
     - **Status code:** `302` (*Temporary Redirect*).
     - Marque a caixa **Preserve query string**.
5. Clique em **Deploy**.

> [!IMPORTANT]
> A regra só pode redirecionar páginas, nunca arquivos:
>
> - `http.request.uri.path contains "."` libera JavaScript, CSS, imagens, fontes, manifesto, `robots.txt`, `sitemap.xml` e o arquivo de verificação do Google. A exceção `view=desktop` vale só para o endereço da página: sem esta, os arquivos que ela pede em seguida recebem `302` para `m.gefinc.tech`, que devolve HTML no lugar deles, e a tela fica em branco.
> - `/google3c65df6779d5595f` (sem `.html`) precisa de exceção própria porque o Cloudflare Pages responde `308` retirando o `.html` do arquivo de verificação do Google.

### 8.2. Regra 2: Desktop / "Site para Computador" para app.gefinc.tech

Quando o usuário toca em "Para computador" no Chrome ou Safari, o navegador não altera a URL sozinho — ele apenas recarrega `m.gefinc.tech` com o cabeçalho User-Agent de um computador. Esta segunda regra intercepta esse evento e redireciona para a versão desktop:

1. Ainda em **Redirect Rules**, clique novamente em **Create rule**.
2. Configure os campos:
   - **Rule name:** `Redirecionar Desktop para app.gefinc.tech`
   - Em **When incoming requests match...**, selecione **Custom filter expression** e clique em **Edit expression**:
     ```text
     http.host eq "m.gefinc.tech" and not (lower(http.user_agent) contains "mobile" or lower(http.user_agent) contains "android" or lower(http.user_agent) contains "iphone" or http.request.uri.path in {"/robots.txt" "/sitemap.xml" "/google3c65df6779d5595f.html"})
     ```
   - Em **Then... (URL Redirect)**:
     - **Type:** `Dynamic`
     - **Expression:**
       ```text
       concat("https://app.gefinc.tech", http.request.uri.path)
       ```
     - **Status code:** `302` (*Temporary Redirect*).
     - Marque a caixa **Preserve query string**.
3. Clique em **Deploy**.

### 8.3. Como as Duas Regras Trabalham em Harmonia (Sem Loops)

- **Acesso normal no celular:** O usuário acessa `app.gefinc.tech` -> Regra 1 ativa -> redireciona para `m.gefinc.tech`. Em `m.gefinc.tech`, o User-Agent é mobile, logo a Regra 2 **não** ativa (o usuário navega normalmente).
- **Ativação de "Site para computador":** No menu do navegador mobile, o usuário ativa "Para computador". O navegador recarrega `m.gefinc.tech` com User-Agent de computador -> Regra 2 ativa -> redireciona para `app.gefinc.tech`. Em `app.gefinc.tech`, a Regra 1 **não** ativa porque o User-Agent agora é de desktop.
- **Desativação de "Site para computador":** Se o usuário desmarcar a opção, o navegador recarrega `app.gefinc.tech` com User-Agent mobile -> Regra 1 ativa -> volta suavemente para `m.gefinc.tech`.
- **Alternador explícito "Versão Desktop" (`view=desktop`):** No navegador do celular (nunca no APK nativo), o menu "Mais" de `m.gefinc.tech` exibe o link **"Versão Desktop"** apontando para `https://app.gefinc.tech/?view=desktop`. Já no clique, o app móvel grava o cookie `gefinc_view=desktop` (30 dias, `Domain=.gefinc.tech`, `SameSite=Lax`, `Secure`). A Regra 1 ignora a requisição por causa de `view=desktop` e do cookie, e ignora os arquivos porque o caminho tem ponto; ao carregar, o web-app regrava o cookie e remove o parâmetro da URL. Nas visitas seguintes em `app.gefinc.tech`, a Regra 1 continua liberando o acesso enquanto o cookie existir. Para voltar, basta tocar em **"Versão mobile"** no rodapé do menu lateral do web-app, que expira o cookie e redireciona para `https://m.gefinc.tech`.

---

## 9. Configuração e Conexão do Mobile App Nativo (Capacitor/APK)

O aplicativo móvel compilado com **Capacitor** roda nativamente no smartphone (Android/iOS) sob o esquema local (`https://localhost` no Android, padrão do Capacitor 8, e `capacitor://localhost` no iOS). Assim como o web, ele consome diretamente o endpoint público HTTPS do Cloudflare Tunnel.

### 9.1. Configuração do Endpoint de Produção

Edite o arquivo `apps/mobile-app/src/environments/environment.prod.ts`:

```typescript
export const environment = {
  // Aponte para a URL pública do Cloudflare Tunnel com o context-path /api/v1
  apiUrl: 'https://api.gefinc.tech/api/v1',
  // Endereço da versão desktop, usado pelo link "Versão Desktop" do menu Mais
  desktopUrl: 'https://app.gefinc.tech',
  /** Desligar só junto da publicação do worker de desativação (`tools/pwa/kill-sw.js`). */
  serviceWorker: true,
};
```

> [!WARNING]
> A URL da API deve ser `https://`. O build de produção troca `environment.ts` (desenvolvimento, `http://localhost:8080`) por `environment.prod.ts` (fileReplacements), e é esse valor que vai para o APK. Um build antigo permanece em `apps/mobile-app/android/app/src/main/assets/public` até que um novo `sync` seja executado; depois de alterar o endereço, sincronize novamente antes de gerar o APK.

### 9.2. Compilação e Sincronização do Capacitor

No seu computador de desenvolvimento, na raiz do repositório:

```bash
# Build de produção do frontend móvel (usa environment.prod.ts) + cap sync (já executa com o diretório correto, apps/mobile-app)
npx nx run mobile-app:sync
```

O `sync` já é de produção. Para desenvolver contra a API local (com `adb reverse tcp:8080 tcp:8080`), use o build de dev:

```bash
npx nx build mobile-app --configuration=development
cd apps/mobile-app && npx cap sync android
```

Depois de um build de dev, rode `npx nx run mobile-app:sync --skip-nx-cache` para voltar o asset local ao de produção antes de gerar o APK para o celular.

> [!NOTE]
> Qualquer comando `cap` executado diretamente (ex.: `npx cap sync android`) precisa ser rodado dentro de `apps/mobile-app` (`cd apps/mobile-app`), onde está o `capacitor.config.ts`.

### 9.3. Geração do APK e Instalação no Smartphone

Pré-requisitos:

- JDK 21 e Android SDK com a plataforma 36 (*platform 36*).
- `ANDROID_HOME` apontando para o SDK, ou o arquivo `apps/mobile-app/android/local.properties` (já ignorado pelo Git) com `sdk.dir=/caminho/Android/Sdk`.
- Node 22 e dependências instaladas (`npm ci`).

Conecte o smartphone Android com a **Depuração USB** habilitada:

```bash
# Verificar aparelho conectado
adb devices

# Compilar o APK de depuração
cd apps/mobile-app/android
./gradlew assembleDebug

# Instalar no aparelho conectado
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

O APK fica em `apps/mobile-app/android/app/build/outputs/apk/debug/app-debug.apk`. Sem cabo, copie o arquivo para o celular e instale-o manualmente (é preciso liberar a instalação de fontes desconhecidas).

*(Ou utilize o utilitário integrado do Capacitor: `cd apps/mobile-app && npx cap run android`)*.

> [!IMPORTANT]
> **Assinatura de produção (`assembleRelease`) e release automatizada:** o arquivo `apps/mobile-app/android/app/build.gradle` aceita `-PappVersionCode` / `-PappVersionName` e configura automaticamente `signingConfigs.release` quando as 4 variáveis de ambiente `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` e `ANDROID_KEY_PASSWORD` estão definidas (falhando imediatamente em caso de configuração parcial). Sem essas variáveis, `assembleRelease` gera um APK não assinado; para testes locais rápidos sem keystore, use `assembleDebug`.
>
> Para publicar automaticamente o APK de produção assinado nas **GitHub Releases** via [`.github/workflows/release-android.yml`](../.github/workflows/release-android.yml), gere uma keystore definitiva fora do repositório e cadastre os 4 segredos no GitHub (*Settings > Secrets and variables > Actions > Repository secrets* ou via `gh secret set`):
>
> ```bash
> keytool -genkeypair -v \
>   -storetype PKCS12 \
>   -keystore ~/gefinc-release.keystore \
>   -alias gefinc-release \
>   -keyalg RSA \
>   -keysize 4096 \
>   -validity 10000 \
>   -dname "CN=GEFINC, OU=Mobile, O=JVTech, L=Sao Paulo, ST=SP, C=BR"
>
> base64 -w 0 ~/gefinc-release.keystore | gh secret set ANDROID_KEYSTORE_BASE64
> gh secret set ANDROID_KEYSTORE_PASSWORD
> gh secret set ANDROID_KEY_ALIAS --body "gefinc-release"
> gh secret set ANDROID_KEY_PASSWORD
> ```
>
> Guarde backup seguro e cifrado da keystore e das senhas fora do repositório. O workflow publica exclusivamente `assembleRelease` assinado (sem fallback para `debug`). Quem tiver instalada uma versão antiga (`<= v1.8.1`, assinada em debug) precisará desinstalá-la uma única vez antes de migrar para a versão de produção assinada; depois disso, as atualizações instalam por cima normalmente.

> [!TIP]
> Ao usar flags do Nx como `--skip-nx-cache`, passe-as **sem** `--` (ex.: `npx nx run mobile-app:sync --skip-nx-cache`); com `--` a flag é repassada ao `cap sync` e o comando falha. Para validar o bundle sincronizado, o comando abaixo deve imprimir `0` para cada arquivo. O script `tools/check-prod-bundle.mjs` faz a verificação completa do build (`node tools/check-prod-bundle.mjs --dist dist/apps/mobile-app/browser --env apps/mobile-app/src/environments/environment.prod.ts`):
>
> ```bash
> grep -c "localhost:8080" apps/mobile-app/android/app/src/main/assets/public/main-*.js
> ```

---

## 10. Rotina Automatizada de Backup Offsite (Regra de 35 Dias)

Hospedar em um computador sobressalente exige precaução contra danos de hardware no disco rígido local, oscilações severas de energia ou perdas físicas. Um backup offsite é obrigatório.

Conforme estabelecido na política de governança de dados do GEFINC (`docs/operations.md`):

- A exclusão de contas tem 30 dias de carência antes do expurgo permanente.
- Para assegurar que nenhum dado de usuário excluído persista indefinidamente, **a retenção máxima dos backups do banco deve ser de 35 dias**.

### 10.1. Criação do Bucket no Cloudflare R2 ou AWS S3

1. No dashboard da Cloudflare, vá em **R2 Object Storage** > **Create bucket**.
2. Nomeie o bucket (ex: `gefinc-db-backups`).
3. Gere um par de credenciais de API R2 (*Access Key ID* e *Secret Access Key*) com permissão de leitura e escrita.
4. Opcionalmente, crie uma **Lifecycle Rule** no bucket para deletar objetos com mais de 35 dias, ou deixe que o script abaixo faça o expurgo.

### 10.2. Script de Backup Diário (`/opt/gefinc/backup.sh`)

Instale o utilitário `rclone` ou `awscli` no computador local para transferir arquivos para o bucket S3/R2:

```bash
sudo apt install -y awscli
```

Configure as credenciais do bucket:

```bash
aws configure --profile cloudflare-r2
# Informe Access Key, Secret Key e Endpoint do R2 (ex: https://<account_id>.r2.cloudflarestorage.com)
```

Crie o diretório `/opt/gefinc` e o script operacional em `/opt/gefinc/backup.sh`:

```bash
sudo mkdir -p /opt/gefinc
```

```bash
#!/usr/bin/env bash
set -euo pipefail

# 1. Carregar variáveis de ambiente do GEFINC (.env)
ENV_FILE="${GEFINC_ENV_FILE:-/opt/gefinc/.env}"
if [[ ! -f "${ENV_FILE}" && -f "${HOME}/gefinc/.env" ]]; then
    ENV_FILE="${HOME}/gefinc/.env"
fi

if [[ -f "${ENV_FILE}" ]]; then
    # Exportar variáveis do .env de forma segura
    set -a
    # shellcheck disable=SC1090
    source "${ENV_FILE}"
    set +a
fi

# 2. Definições e validação de variáveis obrigatórias
POSTGRES_DB="${POSTGRES_DB:-gefinc}"
DB_USER="${DB_USER:-gefinc_admin}"
DB_PASSWORD="${DB_PASSWORD:-}"
R2_ACCOUNT_ID="${R2_ACCOUNT_ID:-}"
R2_BUCKET="s3://${R2_BUCKET_NAME:-gefinc-db-backups}"
RETENTION_DAYS=35

if [[ -z "${DB_PASSWORD}" ]]; then
    echo "ERRO: A variável DB_PASSWORD não está definida nem no ambiente nem em ${ENV_FILE}." >&2
    exit 1
fi

if [[ -z "${R2_ACCOUNT_ID}" ]]; then
    echo "ERRO: A variável R2_ACCOUNT_ID não está definida nem no ambiente nem em ${ENV_FILE}." >&2
    exit 1
fi

BACKUP_DIR="/tmp/gefinc-backups"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
FILENAME="gefinc_backup_${TIMESTAMP}.sql.gz"
LOCAL_FILE="${BACKUP_DIR}/${FILENAME}"

mkdir -p "${BACKUP_DIR}"

echo "[$(date)] Iniciando backup do banco de dados GEFINC (${POSTGRES_DB})..."

# 3. Executar pg_dump com autenticação não-interativa via PGPASSWORD e compactar em gzip
docker exec -e PGPASSWORD="${DB_PASSWORD}" gefinc-postgres \
  pg_dump -U "${DB_USER}" -d "${POSTGRES_DB}" | gzip > "${LOCAL_FILE}"

# 4. Enviar arquivo para o bucket Cloudflare R2
echo "[$(date)] Enviando ${FILENAME} para ${R2_BUCKET}..."
aws s3 cp "${LOCAL_FILE}" "${R2_BUCKET}/${FILENAME}" \
  --profile cloudflare-r2 \
  --endpoint-url "https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"

# 5. Remover arquivo temporário local
rm -f "${LOCAL_FILE}"

# 6. Excluir backups remotos mais antigos que 35 dias no bucket R2
echo "[$(date)] Aplicando política de retenção estrita de ${RETENTION_DAYS} dias..."
EXPIRY_DATE=$(date -d "${RETENTION_DAYS} days ago" +%Y%m%d)

aws s3 ls "${R2_BUCKET}/" \
  --profile cloudflare-r2 \
  --endpoint-url "https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com" | while read -r line; do
    FILE_DATE=$(echo "$line" | awk '{print $4}' | grep -oE '[0-9]{8}' | head -n1 || true)
    FILE_NAME=$(echo "$line" | awk '{print $4}')
    if [[ -n "${FILE_DATE}" && "${FILE_DATE}" -lt "${EXPIRY_DATE}" ]]; then
        echo "Excluindo backup expirado: ${FILE_NAME}"
        aws s3 rm "${R2_BUCKET}/${FILE_NAME}" \
          --profile cloudflare-r2 \
          --endpoint-url "https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
    fi
done

echo "[$(date)] Backup concluído com sucesso."
```

Torne o script executável:

```bash
sudo chmod +x /opt/gefinc/backup.sh
```

### 10.3. Agendamento via Cron

Configure a execução automática diária nas madrugadas (ex: às 03:30 da manhã):

```bash
crontab -e
```

Adicione a seguinte linha:

```text
30 3 * * * /opt/gefinc/backup.sh >> /var/log/gefinc-backup.log 2>&1
```

---

## 11. Checklist de Validação Ponta a Ponta

Execute este checklist prático para assegurar que todo o ecossistema está operante e resiliente:

- [ ] **1. Teste de Acesso Externo à API (Cloudflare Tunnel):**
  De um dispositivo fora da rede Wi-Fi local (ex: via dados 4G/5G do celular):

  ```bash
  curl -i https://api.gefinc.tech/api/v1/actuator/health
  # Deve retornar: HTTP/2 200 com {"status":"UP"}
  ```
- [ ] **2. Validação do Web App Desktop no Cloudflare Pages:**
  - Acesse `https://app.gefinc.tech` em um navegador desktop.
  - Verifique se a interface desktop do Angular carrega sem erros de console.
  - Realize login e verifique na aba *Network* que as chamadas vão para `https://api.gefinc.tech/api/v1/...` com status `200` e CORS válido.
- [ ] **3. Validação do Web App Mobile e Redirecionamento Automático:**
  - Em um smartphone (ou usando o modo de emulação móvel do DevTools do Chrome/Firefox), acesse `https://app.gefinc.tech`.
  - **Critério de sucesso:** O navegador deve receber status `302` e ser imediatamente redirecionado para `https://m.gefinc.tech`, exibindo a interface móvel otimizada.
  - Confira pela linha de comando que só as páginas são redirecionadas:

    ```bash
    UA="Mozilla/5.0 (Linux; Android 14) Mobile"
    # Página no celular: 302 para m.gefinc.tech
    curl -sI -A "$UA" https://app.gefinc.tech/
    # Versão Desktop, por parâmetro ou por cookie: 200
    curl -sI -A "$UA" "https://app.gefinc.tech/?view=desktop"
    curl -sI -A "$UA" -b "gefinc_view=desktop" https://app.gefinc.tech/
    # Arquivos, mesmo sem parâmetro nem cookie: 200, com content-type de JavaScript (não text/html)
    MAIN=$(curl -s "https://app.gefinc.tech/?view=desktop" | grep -o 'main-[^"]*\.js')
    curl -sI -A "$UA" "https://app.gefinc.tech/$MAIN"
    # Verificação do Google sem .html: 200
    curl -sI -A "$UA" https://app.gefinc.tech/google3c65df6779d5595f
    ```
  - No navegador do celular, abra **Mais > Versão Desktop** em `https://m.gefinc.tech` e confirme que a interface desktop aparece.
  - No celular, teste o login e a navegação entre abas em `https://m.gefinc.tech` e recarregue a página em uma rota interna (ex: `/carteira`) para validar o fallback SPA (`_redirects`).
- [ ] **4. Validação do App Mobile Nativo no Smartphone (APK):**
  - Abra o aplicativo instalado via APK.
  - Faça login com a conta recém-criada.
  - Adicione uma transação com valor e categoria.
  - Ative o **Modo Avião** no celular e faça um novo lançamento (validação do modo offline com IndexedDB criptografado).
  - Desative o Modo Avião e confirme a sincronização automática na API local.
- [ ] **5. Teste de Resiliência a Falhas de Energia (Auto-Recovery):**
  - Remova deliberadamente o cabo de força da tomada do computador sobressalente.
  - Reconecte o cabo de força à tomada.
  - **Critério de sucesso:** O computador deve ligar sozinho (BIOS AC Power Loss), inicializar o Linux e os containers Docker `postgres`, `api-server` e `cloudflared` devem subir automaticamente sem qualquer intervenção manual (`unless-stopped`). Em menos de 2 minutos, o endpoint `https://api.gefinc.tech` deve voltar a responder normalmente.
- [ ] **6. Teste de Execução do Backup:**
  - Rode `/opt/gefinc/backup.sh` manualmente.
  - Verifique a criação do arquivo no bucket Cloudflare R2 ou AWS S3.
  - Simule uma restauração de teste em um banco local temporário para atestar a integridade do dump.

---

## 12. Boas Práticas Operacionais e Manutenção

1. **No-break (UPS) Básico:**
   - Embora o computador ligue sozinho após a volta da energia, desligamentos abruptos frequentes podem corromper blocos no sistema de arquivos do PostgreSQL. Um no-break simples de 600VA oferece 15 a 30 minutos de autonomia para que o servidor atravesse oscilações rápidas sem interrupções.
2. **Atualizações Automáticas de Segurança do SO:**
   - Habilite o pacote `unattended-upgrades` no Ubuntu/Debian para instalar patches críticos de segurança do kernel e pacotes de rede sem necessidade de manutenção manual frequente:

     ```bash
     sudo apt install -y unattended-upgrades
     sudo dpkg-reconfigure --priority=low unattended-upgrades
     ```
3. **Monitoramento de Saúde do Disco (`smartctl`):**
   - Computadores sobressalentes antigos podem possuir discos rígidos ou SSDs com muitas horas de uso. Instale o pacote `smartmontools` e agende verificações periódicas para antecipar falhas de hardware:

     ```bash
     sudo apt install -y smartmontools
     sudo smartctl -H /dev/sda
     ```

---

## 13. Deploy da Landing Page Institucional no Cloudflare Pages (gefinc.tech)

A landing page institucional (`apps/landing`) é um site estático leve (HTML semântico, Tailwind CSS 4 reutilizando os tokens de `packages/ui-shared/src/styles/theme.css`, fontes locais e JavaScript mínimo) hospedado no **Cloudflare Pages** no domínio raiz `https://gefinc.tech`.

### 13.1. Configuração do Projeto no Cloudflare Dashboard

1. No painel da Cloudflare, navegue até **Workers & Pages** > **Overview** > **Create application** > **Pages** > **Connect to Git**.
2. Conecte ao mesmo repositório do GEFINC no GitHub/GitLab.
3. Defina as configurações de compilação:
   - **Project name:** `gefinc-landing`
   - **Production branch:** `main` (ou a sua branch padrão)
   - **Framework preset:** `None`
   - **Build command:** `npx nx build landing`
   - **Build output directory:** `dist/apps/landing`
4. Em **Environment variables** (Variáveis de ambiente do build):
   - Adicione: `NODE_VERSION` = `22`
5. Clique em **Save and Deploy**.

> [!NOTE]
> O script `tools/landing/build.mjs` compila e minifica o CSS, copia fontes (`@fontsource-variable/plus-jakarta-sans`), imagens, `robots.txt`, `sitemap.xml` e injeta automaticamente o hash SHA-256 do script inline anti-flash na diretiva `Content-Security-Policy` do arquivo `dist/apps/landing/_headers`. As imagens de `apps/landing/public/images/` são publicadas com o hash do conteúdo no nome: para trocar uma, basta substituir o arquivo, sem `?v=` no `index.html`. Como a landing é uma página estática pura, **não** utiliza `_redirects` de SPA nem se comunica com a API.

### 13.2. Associação de Domínios Personalizados

No projeto `gefinc-landing` do Cloudflare Pages, acesse a aba **Custom domains** e associe ambos os domínios:

- **`gefinc.tech`** (domínio apex canônico)
- **`www.gefinc.tech`** (necessário para que o TLS da borda atenda requisições `https://www.gefinc.tech` antes do redirecionamento)

### 13.3. Regra de Redirecionamento 301 (`www.gefinc.tech` -> `https://gefinc.tech`)

Para consolidar SEO e evitar conteúdo duplicado entre `www.` e o domínio apex, crie uma **Redirect Rule** na borda da Cloudflare:

1. No **Cloudflare Dashboard**, selecione a zona `gefinc.tech`.
2. Acesse **Rules** > **Redirect Rules** > **Create rule**.
3. Configure os campos:
   - **Rule name:** `Redirecionar www.gefinc.tech para gefinc.tech`
   - Em **When incoming requests match...**, selecione **Custom filter expression** e informe:
     ```text
     http.host eq "www.gefinc.tech"
     ```
   - Em **Then... (URL Redirect)**:
     - **Type:** `Dynamic`
     - **Expression:**
       ```text
       concat("https://gefinc.tech", http.request.uri.path)
       ```
     - **Status code:** `301` (*Permanent Redirect*).
     - Marque a caixa **Preserve query string**.
4. Clique em **Deploy**.

### 13.4. Validação Pós-Deploy

```bash
# Confirmar resposta 200 e cabeçalhos de segurança no domínio apex
curl -I https://gefinc.tech/

# Confirmar redirecionamento 301 preservando caminho e query string
curl -I "https://www.gefinc.tech/?utm_source=test"
# Deve retornar: HTTP/2 301 e location: https://gefinc.tech/?utm_source=test
```

### 13.5. Verificação e Sitemaps no Google Search Console

Os três frontends (`apps/landing`, `apps/web-app` e `apps/mobile-app`) incluem em `public/` o arquivo de verificação HTML (`google3c65df6779d5595f.html`), `robots.txt` e `sitemap.xml` (todos servidos com `Cache-Control: no-cache` em `_headers`).

> [!IMPORTANT]
> As duas **Redirect Rules** da Seção 8 precisam liberar esses arquivos: a Regra 1 pelas exceções de caminho com ponto e `/google3c65df6779d5595f` (8.1), e a Regra 2 por `http.request.uri.path in {"/robots.txt" "/sitemap.xml" "/google3c65df6779d5595f.html"}`. Sem isso, o verificador e o leitor de sitemap do Google (que usa User-Agent desktop ou mobile dependendo do robô) recebem `302` entre `app.gefinc.tech` e `m.gefinc.tech` e falham na verificação/leitura.

Após o deploy dos três projetos no Cloudflare Pages:

```bash
# Confirmar resposta 200 direta (sem 302) nos arquivos de verificação e sitemap
curl -I https://gefinc.tech/google3c65df6779d5595f.html
curl -I https://gefinc.tech/sitemap.xml
curl -I https://app.gefinc.tech/google3c65df6779d5595f.html
curl -I https://app.gefinc.tech/sitemap.xml
curl -I https://m.gefinc.tech/google3c65df6779d5595f.html
curl -I https://m.gefinc.tech/sitemap.xml
```

No **Google Search Console**, você pode adicionar as propriedades por prefixo de URL (ou uma única propriedade de **Domínio** `gefinc.tech` via registro TXT no DNS da Cloudflare) e enviar os respectivos sitemaps:

- `https://gefinc.tech/` → `sitemap.xml`
- `https://app.gefinc.tech/` → `sitemap.xml`
- `https://m.gefinc.tech/` → `sitemap.xml`
