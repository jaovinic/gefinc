import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { computeVersionCode, resolveNextVersion } from './android-release.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'android-release.mjs');
const SAMPLE_SHA256 = 'eace98fdc33b4ae50c2b9ff5c92ea4042e6cf689bfa3b5665aafd5e2967f2add';
const tempDirs = [];

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'android-release-test-'));
  tempDirs.push(dir);
  return dir;
}

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    input: options.input ?? '',
  });
}

function parseOutputs(stdout) {
  const map = {};
  for (const line of stdout.trim().split('\n')) {
    if (!line) continue;
    const eq = line.indexOf('=');
    assert.notEqual(eq, -1, `Linha inesperada na saída: ${line}`);
    map[line.slice(0, eq)] = line.slice(eq + 1);
  }
  return map;
}

after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ordena tags numericamente (v1.10.0 > v1.9.0) e ignora tags fora do padrão SemVer estrito', () => {
  const dir = makeTempDir();
  const tagsFile = join(dir, 'tags.txt');
  writeFileSync(
    tagsFile,
    ['v1.2.0', 'v1.9.0', 'v1.10.0', 'v1.8.1', 'release-old', 'v1.11.0-beta.1', 'v01.12.0', ''].join('\n'),
  );

  const result = runCli(['next-version', '--tags-file', tagsFile]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(parseOutputs(result.stdout), {
    tag: 'v1.10.1',
    prev_tag: 'v1.10.0',
    version_name: '1.10.1',
    version_code: '1010001',
  });
});

test('suporta bumps patch, minor e major via stdin', () => {
  const tags = 'v1.8.0\nv1.8.1\n';

  const patchRes = runCli(['next-version', '--bump', 'patch'], { input: tags });
  assert.equal(patchRes.status, 0, patchRes.stderr);
  assert.deepEqual(parseOutputs(patchRes.stdout), {
    tag: 'v1.8.2',
    prev_tag: 'v1.8.1',
    version_name: '1.8.2',
    version_code: '1008002',
  });

  const minorRes = runCli(['next-version', '--bump', 'minor'], { input: tags });
  assert.equal(minorRes.status, 0, minorRes.stderr);
  assert.deepEqual(parseOutputs(minorRes.stdout), {
    tag: 'v1.9.0',
    prev_tag: 'v1.8.1',
    version_name: '1.9.0',
    version_code: '1009000',
  });

  const majorRes = runCli(['next-version', '--bump', 'major'], { input: tags });
  assert.equal(majorRes.status, 0, majorRes.stderr);
  assert.deepEqual(parseOutputs(majorRes.stdout), {
    tag: 'v2.0.0',
    prev_tag: 'v1.8.1',
    version_name: '2.0.0',
    version_code: '2000000',
  });
});

test('primeiro release sem tags anteriores usa v0.1.0', () => {
  const result = runCli(['next-version'], { input: '\nnotas-soltas\n' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(parseOutputs(result.stdout), {
    tag: 'v0.1.0',
    prev_tag: '',
    version_name: '0.1.0',
    version_code: '1000',
  });
});

test('versão explícita aceita com ou sem prefixo v e normaliza a saída', () => {
  const tags = 'v1.8.1\n';

  const withoutPrefix = runCli(['next-version', '--version', '2.3.4'], { input: tags });
  assert.equal(withoutPrefix.status, 0, withoutPrefix.stderr);
  assert.deepEqual(parseOutputs(withoutPrefix.stdout), {
    tag: 'v2.3.4',
    prev_tag: 'v1.8.1',
    version_name: '2.3.4',
    version_code: '2003004',
  });

  const withPrefix = runCli(['next-version', '--version', 'v2.3.5'], { input: tags });
  assert.equal(withPrefix.status, 0, withPrefix.stderr);
  assert.deepEqual(parseOutputs(withPrefix.stdout), {
    tag: 'v2.3.5',
    prev_tag: 'v1.8.1',
    version_name: '2.3.5',
    version_code: '2003005',
  });

  const emptyExplicit = runCli(['next-version', '--version', '   '], { input: tags });
  assert.equal(emptyExplicit.status, 0, emptyExplicit.stderr);
  assert.equal(parseOutputs(emptyExplicit.stdout).tag, 'v1.8.2');
});

test('rejeita versão explícita duplicada, menor que a última tag, malformada, zero ou tentativa de injeção', () => {
  const tags = 'v1.8.0\nv1.8.1\n';

  const duplicate = runCli(['next-version', '--version', '1.8.1'], { input: tags });
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.stderr, /já existe/);

  const downgradePatch = runCli(['next-version', '--version', '1.7.9'], { input: tags });
  assert.equal(downgradePatch.status, 1);
  assert.match(downgradePatch.stderr, /estritamente maior que a última tag existente \(v1\.8\.1\)/);

  const downgradeMajor = runCli(['next-version', '--version', 'v0.9.9'], { input: tags });
  assert.equal(downgradeMajor.status, 1);
  assert.match(downgradeMajor.stderr, /estritamente maior que a última tag existente \(v1\.8\.1\)/);

  const invalidCases = [
    '1.8',
    'v01.8.2',
    '1.08.2',
    '1.8.2-rc.1',
    '0.0.0',
    'v1.8.2\ninjected=1',
    'v1.8.2; rm -rf /',
    '$(whoami)',
    'v1.8.2+build',
  ];

  for (const bad of invalidCases) {
    const res = runCli(['next-version', '--version', bad], { input: tags });
    assert.equal(res.status, 1, `Esperado status 1 para "${bad}", obtido ${res.status}`);
  }
});

test('valida cálculo e limites de versionCode', () => {
  assert.equal(computeVersionCode({ major: 0, minor: 0, patch: 1 }), 1);
  assert.equal(computeVersionCode({ major: 1, minor: 8, patch: 2 }), 1_008_002);
  assert.equal(computeVersionCode({ major: 2000, minor: 999, patch: 999 }), 2_000_999_999);

  assert.throws(() => computeVersionCode({ major: 0, minor: 0, patch: 0 }), /intervalo válido/);
  assert.throws(() => computeVersionCode({ major: 2001, minor: 0, patch: 0 }), /major/);
  assert.throws(() => computeVersionCode({ major: 1, minor: 1000, patch: 0 }), /minor/);
  assert.throws(() => computeVersionCode({ major: 1, minor: 0, patch: 1000 }), /patch/);

  assert.throws(
    () => resolveNextVersion({ tagsText: 'v1.8.999\n', bump: 'patch' }),
    /patch/,
  );
});

test('gera release notes de produção assinada com commits sanitizados, nota de migração única e link de comparação', () => {
  const dir = makeTempDir();
  const commitsFile = join(dir, 'commits.txt');
  const outputFile = join(dir, 'release-notes.md');
  writeFileSync(
    commitsFile,
    [
      'abc1234 feat(mobile): ajusta <header> com `tokens` e [link](https://evil.test)',
      'def5678 fix(ui-shared): corrige contraste no tema claro',
      '',
    ].join('\n'),
  );

  const result = runCli([
    'release-notes',
    '--tag',
    'v1.8.2',
    '--version-name',
    '1.8.2',
    '--version-code',
    '1008002',
    '--apk-name',
    'gefinc-v1.8.2-android.apk',
    '--sha256',
    SAMPLE_SHA256.toUpperCase(),
    '--prev-tag',
    'v1.8.1',
    '--repo',
    'jaovinic/gefinc',
    '--commits-file',
    commitsFile,
    '--output',
    outputFile,
  ]);

  assert.equal(result.status, 0, result.stderr);
  const content = readFileSync(outputFile, 'utf8');

  assert.match(content, /^# GEFINC v1\.8\.2 — Aplicativo Android \(APK\)/);
  assert.match(content, /`abc1234` feat\(mobile\): ajusta &lt;header&gt; com 'tokens' e \\\[link\\\]\(https:\/\/evil\.test\)/);
  assert.match(content, /`def5678` fix\(ui-shared\): corrige contraste no tema claro/);
  assert.match(content, /https:\/\/github\.com\/jaovinic\/gefinc\/compare\/v1\.8\.1\.\.\.v1\.8\.2/);
  assert.match(content, /`1\.8\.2` \(`versionCode: 1008002`\)/);
  assert.match(content, new RegExp(`${SAMPLE_SHA256}  gefinc-v1\\.8\\.2-android\\.apk`));
  assert.match(content, /assembleRelease/);
  assert.match(content, /Migração única para quem usa `v1\.8\.1` ou anterior/);
  assert.match(content, /desinstale o aplicativo uma única vez/);
  assert.doesNotMatch(content, /assembleDebug/);
  assert.doesNotMatch(content, /<header>/);
});

test('gera release notes em stdout sem commits e sem prev-tag', () => {
  const result = runCli([
    'release-notes',
    '--tag',
    'v0.1.0',
    '--version-name',
    '0.1.0',
    '--version-code',
    '1000',
    '--apk-name',
    'gefinc-v0.1.0-android.apk',
    '--sha256',
    SAMPLE_SHA256,
  ]);

  assert.equal(result.status, 0, result.stderr);
  const content = result.stdout;

  assert.match(content, /Atualização de manutenção e empacotamento do aplicativo Android/);
  assert.doesNotMatch(content, /Comparação completa:/);
  assert.match(content, /assembleRelease/);
  assert.doesNotMatch(content, /assembleDebug/);
});

test('retorna códigos de erro corretos para uso inválido e parâmetros malformados', () => {
  assert.equal(runCli([]).status, 2);
  assert.equal(runCli(['desconhecido']).status, 2);
  assert.equal(runCli(['next-version', '--bump', 'invalido']).status, 2);
  assert.equal(runCli(['next-version', '--tags-file', '/arquivo/que/nao/existe.txt']).status, 2);
  assert.equal(runCli(['release-notes', '--tag', 'v1.0.0']).status, 2);
  assert.equal(runCli(['release-notes', '--signing-mode', 'debug-ephemeral']).status, 2);

  const badSha = runCli([
    'release-notes',
    '--tag',
    'v1.0.0',
    '--version-name',
    '1.0.0',
    '--version-code',
    '1000000',
    '--apk-name',
    'gefinc-v1.0.0-android.apk',
    '--sha256',
    'curto',
  ]);
  assert.equal(badSha.status, 1);

  const badApk = runCli([
    'release-notes',
    '--tag',
    'v1.0.0',
    '--version-name',
    '1.0.0',
    '--version-code',
    '1000000',
    '--apk-name',
    '../evil.apk',
    '--sha256',
    SAMPLE_SHA256,
  ]);
  assert.equal(badApk.status, 1);
});
