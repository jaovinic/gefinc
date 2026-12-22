#!/usr/bin/env node
// Utilitário de versionamento SemVer, cálculo de versionCode e geração de release notes para o APK Android de produção.
// Uso:
//   node tools/android-release.mjs next-version [--tags-file <path>] [--bump patch|minor|major] [--version <X.Y.Z|vX.Y.Z>]
//   node tools/android-release.mjs release-notes --tag <vX.Y.Z> --version-name <X.Y.Z> --version-code <int> \
//     --apk-name <arquivo.apk> --sha256 <hex64> \
//     [--prev-tag <vX.Y.Z>] [--repo <owner/repo>] [--commits-file <path>] [--output <path>]
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const STRICT_TAG_RE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const STRICT_VERSION_RE = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SHA256_RE = /^[a-fA-F0-9]{64}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SAFE_APK_NAME_RE = /^[A-Za-z0-9._-]+\.apk$/;
const VALID_BUMPS = new Set(['patch', 'minor', 'major']);

const MAX_MAJOR = 2000;
const MAX_MINOR = 999;
const MAX_PATCH = 999;
const MAX_VERSION_CODE = 2_100_000_000;
const DEFAULT_API_URL = 'https://api.gefinc.tech/api/v1';

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

export function parseSemverTag(raw) {
  if (typeof raw !== 'string') return null;
  const match = STRICT_TAG_RE.exec(raw.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    tag: `v${match[1]}.${match[2]}.${match[3]}`,
    versionName: `${match[1]}.${match[2]}.${match[3]}`,
  };
}

export function parseExplicitVersion(raw) {
  if (typeof raw !== 'string') {
    throw new ValidationError('Versão explícita inválida.');
  }
  const trimmed = raw.trim();
  const match = STRICT_VERSION_RE.exec(trimmed);
  if (!match) {
    throw new ValidationError(
      `Versão explícita inválida: "${trimmed}". Use SemVer estrito X.Y.Z ou vX.Y.Z (sem zeros à esquerda ou sufixos).`,
    );
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  return {
    major,
    minor,
    patch,
    tag: `v${major}.${minor}.${patch}`,
    versionName: `${major}.${minor}.${patch}`,
  };
}

export function compareSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

export function computeVersionCode({ major, minor, patch }) {
  if (!Number.isInteger(major) || !Number.isInteger(minor) || !Number.isInteger(patch)) {
    throw new ValidationError('Componentes da versão devem ser inteiros.');
  }
  if (major < 0 || minor < 0 || patch < 0) {
    throw new ValidationError('Componentes da versão não podem ser negativos.');
  }
  if (major > MAX_MAJOR) {
    throw new ValidationError(`Componente major (${major}) excede o limite suportado (${MAX_MAJOR}).`);
  }
  if (minor > MAX_MINOR) {
    throw new ValidationError(`Componente minor (${minor}) excede o limite suportado (${MAX_MINOR}).`);
  }
  if (patch > MAX_PATCH) {
    throw new ValidationError(`Componente patch (${patch}) excede o limite suportado (${MAX_PATCH}).`);
  }

  const versionCode = major * 1_000_000 + minor * 1_000 + patch;
  if (versionCode < 1 || versionCode > MAX_VERSION_CODE) {
    throw new ValidationError(
      `versionCode calculado (${versionCode}) fora do intervalo válido [1, ${MAX_VERSION_CODE}].`,
    );
  }
  return versionCode;
}

export function resolveNextVersion({ tagsText = '', bump = 'patch', explicitVersion = '' }) {
  if (!VALID_BUMPS.has(bump)) {
    throw new UsageError(`--bump inválido: "${bump}". Use patch, minor ou major.`);
  }

  const parsedTags = [];
  const existingTagSet = new Set();
  for (const line of String(tagsText).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parsed = parseSemverTag(trimmed);
    if (!parsed) continue;
    if (!existingTagSet.has(parsed.tag)) {
      existingTagSet.add(parsed.tag);
      parsedTags.push(parsed);
    }
  }

  parsedTags.sort(compareSemver);
  const latest = parsedTags.length > 0 ? parsedTags[parsedTags.length - 1] : null;
  const prevTag = latest ? latest.tag : '';

  let next;
  const cleanedExplicit = typeof explicitVersion === 'string' ? explicitVersion.trim() : '';

  if (cleanedExplicit.length > 0) {
    next = parseExplicitVersion(cleanedExplicit);
    if (existingTagSet.has(next.tag)) {
      throw new ValidationError(`A tag ${next.tag} já existe no repositório.`);
    }
    if (latest && compareSemver(next, latest) <= 0) {
      throw new ValidationError(
        `A versão explícita ${next.tag} deve ser estritamente maior que a última tag existente (${latest.tag}).`,
      );
    }
  } else if (!latest) {
    next = { major: 0, minor: 1, patch: 0, tag: 'v0.1.0', versionName: '0.1.0' };
  } else {
    let { major, minor, patch } = latest;
    if (bump === 'major') {
      major += 1;
      minor = 0;
      patch = 0;
    } else if (bump === 'minor') {
      minor += 1;
      patch = 0;
    } else {
      patch += 1;
    }
    next = {
      major,
      minor,
      patch,
      tag: `v${major}.${minor}.${patch}`,
      versionName: `${major}.${minor}.${patch}`,
    };
    if (existingTagSet.has(next.tag)) {
      throw new ValidationError(`A tag calculada ${next.tag} já existe no repositório.`);
    }
  }

  const versionCode = computeVersionCode(next);

  return {
    tag: next.tag,
    prevTag,
    versionName: next.versionName,
    versionCode,
  };
}

export function sanitizeCommitLine(rawLine) {
  const normalized = String(rawLine)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return null;

  const escaped = normalized
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/`/g, "'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');

  const shaPrefixMatch = /^([0-9a-f]{7,40})\s+(.+)$/i.exec(escaped);
  if (shaPrefixMatch) {
    return `- \`${shaPrefixMatch[1]}\` ${shaPrefixMatch[2]}`;
  }
  return `- ${escaped}`;
}

export function generateReleaseNotes({
  tag,
  versionName,
  versionCode,
  apkName,
  sha256,
  prevTag = '',
  repo = '',
  commitsText = '',
}) {
  const parsedTag = parseSemverTag(tag);
  if (!parsedTag) {
    throw new ValidationError(`--tag inválido: "${tag}". Esperado formato vX.Y.Z.`);
  }
  const parsedVersion = parseExplicitVersion(versionName);
  if (parsedVersion.versionName !== versionName?.trim()) {
    throw new ValidationError(`--version-name inválido: "${versionName}". Esperado formato X.Y.Z sem prefixo.`);
  }

  const codeNumber = Number(versionCode);
  if (!Number.isInteger(codeNumber) || codeNumber < 1 || codeNumber > MAX_VERSION_CODE) {
    throw new ValidationError(`--version-code inválido: "${versionCode}".`);
  }

  if (typeof apkName !== 'string' || !SAFE_APK_NAME_RE.test(apkName.trim())) {
    throw new ValidationError(`--apk-name inválido: "${apkName}".`);
  }
  const cleanApkName = apkName.trim();

  if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256.trim())) {
    throw new ValidationError('Erro no --sha256: esperado hash hexadecimal de 64 caracteres.');
  }
  const cleanSha256 = sha256.trim().toLowerCase();

  const cleanPrevTag = typeof prevTag === 'string' ? prevTag.trim() : '';
  if (cleanPrevTag && !parseSemverTag(cleanPrevTag)) {
    throw new ValidationError(`--prev-tag inválido: "${cleanPrevTag}".`);
  }

  const cleanRepo = typeof repo === 'string' ? repo.trim() : '';
  if (cleanRepo && !REPO_RE.test(cleanRepo)) {
    throw new ValidationError(`--repo inválido: "${cleanRepo}". Esperado formato owner/repo.`);
  }

  const commitBullets = String(commitsText)
    .split(/\r?\n/)
    .map(sanitizeCommitLine)
    .filter(Boolean);

  const changesSection =
    commitBullets.length > 0
      ? commitBullets.join('\n')
      : '- Atualização de manutenção e empacotamento do aplicativo Android.';

  const compareLine =
    cleanPrevTag && cleanRepo
      ? `\nComparação completa: https://github.com/${cleanRepo}/compare/${cleanPrevTag}...${parsedTag.tag}`
      : '';

  return [
    `# GEFINC ${parsedTag.tag} — Aplicativo Android (APK)`,
    '',
    `Compilado em modo de produção (\`assembleRelease\`) com assinatura oficial de release e bundle apontando para \`${DEFAULT_API_URL}\`.`,
    '',
    '## Alterações nesta versão',
    '',
    changesSection,
    ...(compareLine ? [compareLine] : []),
    '',
    '## Requisitos técnicos',
    '',
    '- **Sistema operacional**: Android 7.0 (Nougat) ou superior (API 24+)',
    '- **Pacote (Application ID)**: `com.jvtech.gefinc`',
    `- **Versão do app**: \`${parsedVersion.versionName}\` (\`versionCode: ${codeNumber}\`)`,
    '- **Compilação**: Produção (`assembleRelease`, assinado com a chave de release do projeto)',
    `- **Arquivo**: \`${cleanApkName}\``,
    '',
    '## Como instalar no Android',
    '',
    `1. Baixe \`${cleanApkName}\` diretamente no aparelho.`,
    '2. Toque no arquivo para instalar (atualiza diretamente versões anteriores já assinadas com a chave de produção, preservando seus dados locais).',
    '3. Autorize "Instalar apps desconhecidos" se o Android pedir.',
    '',
    '> **Migração única para quem usa `v1.8.1` ou anterior:** as versões até `v1.8.1` usavam assinatura de depuração (`debug`). Se você tiver uma dessas versões antigas instalada, **desinstale o aplicativo uma única vez** antes de instalar esta versão de produção. A partir daí, todas as atualizações futuras funcionam normalmente instalando diretamente por cima.',
    '',
    '## Verificação de integridade (SHA-256)',
    '',
    '```text',
    `${cleanSha256}  ${cleanApkName}`,
    '```',
    '',
    '## Aviso sobre a assinatura do APK',
    '',
    '> Empacotado via `./gradlew assembleRelease` com a chave de assinatura de produção do projeto (distribuição direta fora da Play Store). O Google Play Protect pode exibir alerta de aplicativo de fonte externa; comportamento esperado para instalação direta via APK.',
    '',
  ].join('\n');
}

function formatGithubOutput(result) {
  const entries = [
    ['tag', result.tag],
    ['prev_tag', result.prevTag],
    ['version_name', result.versionName],
    ['version_code', String(result.versionCode)],
  ];
  for (const [key, value] of entries) {
    if (/[\r\n]/.test(value)) {
      throw new ValidationError(`Valor inválido contendo quebra de linha para "${key}".`);
    }
  }
  return entries.map(([key, value]) => `${key}=${value}`).join('\n') + '\n';
}

function readOptionalFile(filePath, label) {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    throw new UsageError(`Não foi possível ler ${label}: ${filePath}`);
  }
}

function runNextVersionCli(args) {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        'tags-file': { type: 'string' },
        bump: { type: 'string', default: 'patch' },
        version: { type: 'string', default: '' },
      },
      strict: true,
    }));
  } catch (error) {
    throw new UsageError(error.message);
  }

  let tagsText = '';
  if (values['tags-file']) {
    tagsText = readOptionalFile(values['tags-file'], '--tags-file');
  } else if (!process.stdin.isTTY) {
    tagsText = readFileSync(0, 'utf8');
  }

  const result = resolveNextVersion({
    tagsText,
    bump: values.bump,
    explicitVersion: values.version,
  });

  process.stdout.write(formatGithubOutput(result));
}

function runReleaseNotesCli(args) {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        tag: { type: 'string' },
        'version-name': { type: 'string' },
        'version-code': { type: 'string' },
        'apk-name': { type: 'string' },
        sha256: { type: 'string' },
        'prev-tag': { type: 'string', default: '' },
        repo: { type: 'string', default: '' },
        'commits-file': { type: 'string' },
        output: { type: 'string' },
      },
      strict: true,
    }));
  } catch (error) {
    throw new UsageError(error.message);
  }

  const requiredFlags = ['tag', 'version-name', 'version-code', 'apk-name', 'sha256'];
  for (const flag of requiredFlags) {
    if (!values[flag]) {
      throw new UsageError(`--${flag} é obrigatório`);
    }
  }

  const commitsText = values['commits-file']
    ? readOptionalFile(values['commits-file'], '--commits-file')
    : '';

  const markdown = generateReleaseNotes({
    tag: values.tag,
    versionName: values['version-name'],
    versionCode: values['version-code'],
    apkName: values['apk-name'],
    sha256: values.sha256,
    prevTag: values['prev-tag'],
    repo: values.repo,
    commitsText,
  });

  if (values.output) {
    writeFileSync(values.output, markdown, 'utf8');
  } else {
    process.stdout.write(markdown);
  }
}

function main(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;
  if (!command) {
    throw new UsageError('Informe um subcomando: next-version ou release-notes.');
  }
  if (command === 'next-version') {
    runNextVersionCli(rest);
    return;
  }
  if (command === 'release-notes') {
    runReleaseNotesCli(rest);
    return;
  }
  throw new UsageError(`Subcomando desconhecido: "${command}". Use next-version ou release-notes.`);
}

const isDirectExecution =
  process.argv[1] &&
  realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  try {
    main();
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`Erro de uso: ${error.message}`);
      process.exit(2);
    }
    if (error instanceof ValidationError) {
      console.error(`Erro de validação: ${error.message}`);
      process.exit(1);
    }
    console.error(error?.message ?? String(error));
    process.exit(1);
  }
}
