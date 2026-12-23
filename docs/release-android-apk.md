# Guia Operacional — Release Automatizada do APK Android de Produção

Este guia descreve o passo a passo completo para colocar no ar o fluxo automatizado de publicação do **APK Android de produção real** do **GEFINC** (`assembleRelease`, assinado com a keystore definitiva do projeto, sem fallback para `debug`), controlado pelo workflow [`.github/workflows/release-android.yml`](../.github/workflows/release-android.yml).

> [!IMPORTANT]
> **Ordem obrigatória:** cadastre os **4 GitHub Secrets** da keystore de produção (Etapas 1 e 2) **antes** de fazer o merge da branch `ci/android-apk-release-workflow` na `main`. Como este PR altera arquivos Android (`build.gradle` e `gradle-wrapper.jar`), o merge pode acionar o workflow automaticamente — e o job falha imediatamente (*fail-fast*) caso qualquer secret esteja ausente.

## Checklist Resumo

- [ ] **Etapa 1:** Gerar a keystore definitiva (`~/gefinc-release.keystore`), aplicar `chmod 600`, anotar o fingerprint SHA-256 e guardar backup cifrado fora do repositório.
- [ ] **Etapa 2:** Cadastrar os 4 GitHub Secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) e remover qualquer `.b64` temporário.
- [ ] **Etapa 3:** Abrir e fazer merge do PR `ci/android-apk-release-workflow` → `main` (com `[skip release]` se quiser validar em `dry_run` antes da primeira publicação).
- [ ] **Etapa 4:** Executar uma rodada de validação com `dry_run: true` via `workflow_dispatch` e inspecionar o artifact `gefinc-android-<tag>-dry-run`.
- [ ] **Etapa 5:** Publicar a primeira release de produção real (`dry_run: false`) e validar a GitHub Release (`--latest`), o download em `https://gefinc.tech`, o `SHA256SUMS.txt` e o `apksigner verify`.
- [ ] **Etapa 6:** Realizar a migração única nos aparelhos com `<= v1.8.1` (desinstalação única da versão `debug` antiga) e operar na rotina automática.

---

## Pré-requisitos

Confirme localmente antes de começar:

- **JDK 21** com `keytool` disponível (`keytool -help >/dev/null`).
- Utilitário **`base64`** (GNU coreutils no Linux; no macOS use `base64 -i ~/gefinc-release.keystore | tr -d '\n'`).
- **GitHub CLI (`gh`)** autenticado com permissão de administrador no repositório `jaovinic/gefinc` (para gerenciar *Repository secrets* e disparar workflows):

```bash
gh auth status
```

- **Cofre de senhas / backup cifrado seguro** (ex.: Bitwarden, 1Password, KeePassXC + backup offline) para guardar a keystore e as senhas **fora do repositório Git**.

---

## Etapa 1 — Gerar e proteger a keystore definitiva de produção

Gere a keystore **fora do diretório do repositório** (por exemplo, em `~/gefinc-release.keystore`) usando PKCS12, RSA 4096 bits e validade de 10.000 dias (~27 anos):

```bash
umask 077
keytool -genkeypair -v \
  -storetype PKCS12 \
  -keystore ~/gefinc-release.keystore \
  -alias gefinc-release \
  -keyalg RSA \
  -keysize 4096 \
  -validity 10000 \
  -dname "CN=GEFINC, OU=Mobile, O=JVTech, L=Sao Paulo, ST=SP, C=BR"

chmod 600 ~/gefinc-release.keystore
```

> [!IMPORTANT]
> **PKCS12 no JDK 21:** no formato `PKCS12`, a senha do repositório (`storepass`) e a senha da chave (`keypass`) devem ser **idênticas**. Ao cadastrar os segredos na Etapa 2, informe a **mesma senha forte** em `ANDROID_KEYSTORE_PASSWORD` e `ANDROID_KEY_PASSWORD`.

### Validar a keystore e anotar o fingerprint SHA-256

Liste o certificado gerado e anote o valor de `SHA256` (você usará esse fingerprint na Etapa 5 para confirmar que o APK publicado foi assinado pela sua chave):

```bash
keytool -list -v \
  -keystore ~/gefinc-release.keystore \
  -alias gefinc-release
```

### Checklist de backup seguro

> [!WARNING]
> **Nunca versione `*.keystore`, `*.jks` ou `*.b64` no Git.** Se você perder a keystore ou as senhas, não será possível assinar futuras atualizações com o mesmo certificado — todos os usuários teriam que desinstalar o app (perdendo dados locais/offline) para reinstalar uma versão com nova chave.

- [ ] Salve o arquivo `~/gefinc-release.keystore` em pelo menos dois locais seguros e cifrados (cofre de senhas com anexo + backup offline).
- [ ] Registre no cofre de senhas: `ANDROID_KEY_ALIAS` (`gefinc-release`), a senha (`ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_PASSWORD`) e o fingerprint `SHA256` do certificado.

---

## Etapa 2 — Cadastrar os 4 GitHub Secrets obrigatórios

O workflow [`.github/workflows/release-android.yml`](../.github/workflows/release-android.yml) exige os 4 segredos abaixo com os nomes exatos:

| Secret | Conteúdo |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Conteúdo binário de `~/gefinc-release.keystore` codificado em Base64 em linha única |
| `ANDROID_KEYSTORE_PASSWORD` | Senha da keystore (idêntica à senha da chave em PKCS12) |
| `ANDROID_KEY_ALIAS` | Alias da chave (`gefinc-release`) |
| `ANDROID_KEY_PASSWORD` | Senha da chave privada (idêntica à `ANDROID_KEYSTORE_PASSWORD` em PKCS12) |

### Opção A — Via GitHub CLI (`gh`) (recomendado)

Os comandos de senha rodam em **modo interativo** (sem `--body`), evitando gravar senhas no histórico do shell (`~/.bash_history` / `~/.zsh_history`):

```bash
# 1. Enviar a keystore em Base64 direto via pipe (sem criar arquivo intermediário)
base64 -w 0 ~/gefinc-release.keystore | gh secret set ANDROID_KEYSTORE_BASE64

# 2. Cadastrar o alias da chave
gh secret set ANDROID_KEY_ALIAS --body "gefinc-release"

# 3. Cadastrar as senhas interativamente (digite/cole a mesma senha PKCS12 nos dois prompts)
gh secret set ANDROID_KEYSTORE_PASSWORD
gh secret set ANDROID_KEY_PASSWORD

# 4. Conferir se os 4 secrets aparecem listados no repositório
gh secret list
```

> [!TIP]
> Se preferir gerar um arquivo `.b64` intermediário em vez de usar pipe, proteja-o com `chmod 600` e remova-o imediatamente após o cadastro:
>
> ```bash
> umask 077
> base64 -w 0 ~/gefinc-release.keystore > ~/gefinc-release.keystore.b64
> chmod 600 ~/gefinc-release.keystore.b64
> gh secret set ANDROID_KEYSTORE_BASE64 < ~/gefinc-release.keystore.b64
> rm -f ~/gefinc-release.keystore.b64
> ```

### Opção B — Via Interface Web do GitHub

1. Gere temporariamente o arquivo Base64 em linha única protegido com `chmod 600`:

```bash
umask 077
base64 -w 0 ~/gefinc-release.keystore > ~/gefinc-release.keystore.b64
chmod 600 ~/gefinc-release.keystore.b64
```

2. No navegador, acesse **`https://github.com/jaovinic/gefinc` → Settings → Secrets and variables → Actions → New repository secret**.
3. Crie os 4 segredos abaixo:
   - `ANDROID_KEYSTORE_BASE64`: cole o conteúdo integral de `~/gefinc-release.keystore.b64` (sem espaços ou quebras extras).
   - `ANDROID_KEYSTORE_PASSWORD`: informe a senha da keystore.
   - `ANDROID_KEY_ALIAS`: informe `gefinc-release`.
   - `ANDROID_KEY_PASSWORD`: informe a mesma senha da chave (PKCS12).
4. Apague o arquivo `.b64` temporário imediatamente:

```bash
rm -f ~/gefinc-release.keystore.b64
```

---

## Etapa 3 — Abrir e fazer merge do PR `ci/android-apk-release-workflow` → `main`

Crie o Pull Request da branch `ci/android-apk-release-workflow` para `main` (via interface Web ou `gh`):

```bash
gh pr create \
  --base main \
  --head ci/android-apk-release-workflow \
  --title "ci(mobile): automatiza build e release do APK Android de produção" \
  --body "Adiciona workflow automatizado de build, validação e publicação do APK Android de produção (assembleRelease assinado) nas GitHub Releases."
```

> [!WARNING]
> Dois comportamentos importantes do GitHub Actions neste momento:
> 1. O gatilho manual **`workflow_dispatch`** só aparece na aba *Actions* depois que o arquivo `.github/workflows/release-android.yml` estiver na branch padrão (`main`).
> 2. Como este PR modifica `apps/mobile-app/android/app/build.gradle` e `apps/mobile-app/android/gradle/wrapper/gradle-wrapper.jar`, o próprio merge na `main` dispara o workflow automaticamente.

Escolha um dos dois caminhos no momento do merge:

- **Caminho 1 — Recomendado (validar em `dry_run` antes de publicar):**
  Inclua `[skip release]` na mensagem do merge commit (ou no título do *Squash and merge*). O job `detect` encerrará com `should_release=false` sem publicar nada, liberando o workflow na `main` para você rodar a **Etapa 4 (`dry_run: true`)** com calma.
- **Caminho 2 — Direto (publicar no próprio merge):**
  Com os 4 secrets já cadastrados na Etapa 2, faça o merge sem `[skip release]`. O workflow compilará e publicará automaticamente a próxima versão (`v1.8.2`, `versionCode: 1008002`) como `--latest`. Nesse caso, pule para a **Etapa 5** para validar a release gerada.

---

## Etapa 4 — Executar validação em `dry_run` (`workflow_dispatch`)

Após o merge na `main`, teste o pipeline completo de ponta a ponta (secrets, `keytool`, build Angular/Capacitor, `check-prod-bundle`, `assembleRelease`, `apksigner verify`, `aapt2 dump badging`, `SHA256SUMS.txt` e release notes) **sem criar tag nem GitHub Release**.

### Via Interface Web

1. Acesse **Actions → Release Android APK → Run workflow**.
2. Selecione:
   - **Branch:** `main`
   - **bump:** `patch`
   - **version:** *(deixe em branco)*
   - **dry_run:** marque **`true`**
3. Clique em **Run workflow**.

### Via GitHub CLI (`gh`)

```bash
gh workflow run release-android.yml --ref main -f bump=patch -f dry_run=true
```

### Acompanhar a execução e inspecionar o artifact

```bash
# Listar execuções recentes do workflow
gh run list --workflow=release-android.yml --limit 5

# Acompanhar a execução em tempo real (substitua <RUN_ID> pelo ID listado)
gh run watch <RUN_ID>
```

Ao finalizar com sucesso:

1. Confira o resumo no **`GITHUB_STEP_SUMMARY`** da execução (versão calculada, `versionCode`, nome do arquivo e `SHA-256`).
2. Baixe o artifact **`gefinc-android-<tag>-dry-run`** (retido por 7 dias) e confirme que contém os 3 arquivos esperados (o `actions/upload-artifact@v4` preserva o subdiretório `release-assets/` a partir do ancestral comum `$RUNNER_TEMP`):
   - `release-assets/gefinc-<tag>-android.apk`
   - `release-assets/SHA256SUMS.txt`
   - `release-notes.md`

```bash
mkdir -p /tmp/gefinc-dry-run-check
gh run download <RUN_ID> --dir /tmp/gefinc-dry-run-check
find /tmp/gefinc-dry-run-check -maxdepth 3 -ls
(cd /tmp/gefinc-dry-run-check/gefinc-android-*-dry-run/release-assets && sha256sum -c SHA256SUMS.txt)
rm -rf /tmp/gefinc-dry-run-check
```

---

## Etapa 5 — Publicar a primeira release de produção real e validar o APK

Com o `dry_run` aprovado, dispare a publicação oficial (`dry_run: false`).

### Escolha da versão

- **`bump=patch`** (padrão): a partir de `v1.8.1` gera **`v1.8.2`** (`versionCode: 1008002`).
- **`bump=minor`**: a partir de `v1.8.1` gera **`v1.9.0`** (`versionCode: 1009000`).
- **`bump=major`**: a partir de `v1.8.1` gera **`v2.0.0`** (`versionCode: 2000000`).
- **`version`** (opcional): informa uma versão SemVer explícita (ex.: `1.9.0` ou `v1.9.0`), obrigatoriamente **maior** que a última tag existente (downgrades e tags duplicadas são rejeitados por `tools/android-release.mjs`).

### Disparar a release oficial

Via Web (**Actions → Release Android APK → Run workflow**, deixando `dry_run: false`) ou via CLI:

```bash
gh workflow run release-android.yml --ref main -f bump=patch -f dry_run=false
```

### Conferir a publicação

1. Abra **`https://github.com/jaovinic/gefinc/releases/latest`** e confirme:
   - Selo **`Latest`** apontando para a nova tag (`v1.8.2`, por exemplo).
   - Título `GEFINC <tag> — App Android (APK)`.
   - Assets anexados: `gefinc-<tag>-android.apk` e `SHA256SUMS.txt`.
   - Corpo da release em português listando os commits, requisitos técnicos (`assembleRelease`), instruções de instalação, aviso de migração única (`<= v1.8.1`) e hash `SHA-256`.
2. Teste o botão de download do APK na landing page **`https://gefinc.tech`** (todos os links apontam para `releases/latest` e passam a entregar automaticamente a nova release).

### Validação local opcional do APK publicado

```bash
TAG="v1.8.2" # ajuste para a tag publicada
mkdir -p /tmp/gefinc-release-verify
gh release download "$TAG" --dir /tmp/gefinc-release-verify

# 1. Conferir integridade SHA-256
(cd /tmp/gefinc-release-verify && sha256sum -c SHA256SUMS.txt)

# 2. Conferir assinatura e comparar o SHA-256 do certificado com o anotado na Etapa 1
BUILD_TOOLS_DIR="$(find "${ANDROID_HOME:-$HOME/Android/Sdk}/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1)"
"$BUILD_TOOLS_DIR/apksigner" verify --verbose --print-certs "/tmp/gefinc-release-verify/gefinc-${TAG}-android.apk"

# 3. Limpar diretório temporário
rm -rf /tmp/gefinc-release-verify
```

---

## Etapa 6 — Migração única (`<= v1.8.1`), rotina automática e troubleshooting

### Migração única a partir de versões `<= v1.8.1`

> [!IMPORTANT]
> As versões até **`v1.8.1`** foram compiladas com `./gradlew assembleDebug` (chave de depuração). Por segurança do Android, não é possível instalar uma versão assinada com a chave de `release` por cima de um app assinado com chave `debug`.
>
> - **Apenas nesta primeira migração:** desinstale o GEFINC antigo (`<= v1.8.1`) do aparelho e instale o novo APK de produção (`>= v1.8.2`).
> - **A partir desta versão:** todas as próximas releases serão assinadas com a mesma keystore de produção e terão `versionCode` estritamente crescente (`major * 1_000_000 + minor * 1_000 + patch`), permitindo atualizar diretamente por cima sem perder dados locais.

### Rotina automática no dia a dia

- **Disparo automático (`push` na `main`):** ocorre quando há alterações em `apps/mobile-app/**`, `packages/core-models/**`, `packages/ui-shared/**`, `packages/utils/**`, `package.json`, `package-lock.json`, `tsconfig.base.json` ou `nx.json` (ignorando `apps/mobile-app/ios/**`, `**/*.spec.ts`, `**/*.test.ts` e `**/*.md`).
- **Filtro inteligente no job `detect`:** mudanças diretas em `apps/mobile-app/android/` ou `apps/mobile-app/capacitor.config.ts` liberam a release imediatamente; para os demais caminhos, o workflow executa `npx nx show projects --affected` e só gera release se `mobile-app` estiver afetado.
- **O que não dispara release:** alterações exclusivas em `apps/api-server/`, `apps/web-app/`, `apps/landing/`, `docs/`, testes `*.spec.ts`/`*.test.ts`, arquivos `*.md`, ou commits cujo `HEAD` já possua uma tag `v*.*.*`.
- **Pular uma release específica:** adicione `[skip release]` ou `[skip mobile-release]` na mensagem do commit na `main`.
- **Lançar `minor` ou `major` (ou versão explícita):** use **Actions → Release Android APK → Run workflow** (`workflow_dispatch`) escolhendo `bump=minor`/`major` ou preenchendo `version`.

### Troubleshooting

| Sintoma / Erro | Causa provável | Como resolver |
|---|---|---|
| `Segredos obrigatórios da keystore de produção ausentes: ...` | Um ou mais dos 4 secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) não foram cadastrados ou estão com nome divergente. | Cadastre todos os 4 secrets conforme a Etapa 2 e confira os nomes com `gh secret list`. O workflow não faz fallback para `debug`. |
| `Não foi possível validar a keystore com o alias informado em ANDROID_KEY_ALIAS e a senha em ANDROID_KEYSTORE_PASSWORD` | `ANDROID_KEYSTORE_BASE64` foi copiado corrompido/truncado, o alias não corresponde ao da keystore, ou a senha em `ANDROID_KEYSTORE_PASSWORD` está incorreta. | Revalide localmente com `keytool -list -keystore ~/gefinc-release.keystore -alias gefinc-release`, reenvie com `base64 -w 0 ~/gefinc-release.keystore \| gh secret set ANDROID_KEYSTORE_BASE64` e redefina as senhas (em PKCS12, use a mesma senha em `ANDROID_KEYSTORE_PASSWORD` e `ANDROID_KEY_PASSWORD`). |
| `A tag vX.Y.Z já existe no repositório` ou `A versão explícita vX.Y.Z deve ser estritamente maior que a última tag existente` | Tentativa de recriar uma tag já publicada ou de informar em `version` uma versão menor/igual à última tag SemVer existente. | Deixe `version` em branco para incremento automático (`bump`), ou informe uma versão SemVer estritamente maior que a tag mais recente (`git tag --list 'v*.*.*'`). |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` ou *"O app não foi instalado porque o pacote parece estar em conflito com um pacote existente"* no celular | O aparelho ainda tem instalada uma versão antiga (`<= v1.8.1`, assinada com chave `debug`) ou um APK compilado localmente com outra keystore. | Desinstale a versão antiga do aparelho **uma única vez** e instale o APK oficial de produção da GitHub Release. Atualizações futuras com a mesma keystore funcionarão normalmente por cima. |
| Falha no step `Validar bundle de produção` (`FAIL endereço-local` / `FAIL url-ausente` / `FAIL conteudo-proibido`) | O build web embarcado no Android vazou `localhost`/`10.0.2.2`/`127.0.0.1`, não contém `https://api.gefinc.tech/api/v1` (de `apps/mobile-app/src/environments/environment.prod.ts`) ou incluiu código proibido de `apps/web-app/src/app/admin`. | Rode localmente `npx nx run mobile-app:sync --skip-nx-cache && npx nx run mobile-app:check-prod-bundle` para identificar qual arquivo/chunk falhou e corrija a referência antes de reenviar para `main`. |

---

## Referências relacionadas

- Workflow de release: [`.github/workflows/release-android.yml`](../.github/workflows/release-android.yml)
- Configuração Gradle Android: [`apps/mobile-app/android/app/build.gradle`](../apps/mobile-app/android/app/build.gradle)
- CLI de versionamento e release notes: [`tools/android-release.mjs`](../tools/android-release.mjs)
- Guia de deploy self-hosted e build local Android: [`docs/deploy-self-hosted-cloudflare-tunnel.md`](./deploy-self-hosted-cloudflare-tunnel.md)
- Visão geral do projeto: [`README.md`](../README.md)
