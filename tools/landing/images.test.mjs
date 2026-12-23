import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fingerprintImages } from './images.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dirs = [];
let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gefinc-landing-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'painel.png'), 'imagem A');
});
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const HTML = '<img src="/images/painel.png" /><img src="/images/painel.png" />';
const urls = (html) => [...html.matchAll(/src="([^"]+)"/g)].map((m) => m[1]);

test('todas as referências passam a usar o nome com o hash, e o arquivo existe com o mesmo conteúdo', () => {
  const [first, second] = urls(fingerprintImages(HTML, dir));
  assert.match(first, /^\/images\/painel\.[0-9a-f]{12}\.png$/);
  assert.equal(second, first);
  assert.equal(readFileSync(join(dir, first.replace('/images/', '')), 'utf8'), 'imagem A');
});

test('trocar o conteúdo muda a URL; o mesmo conteúdo mantém a URL', () => {
  const before = urls(fingerprintImages(HTML, dir))[0];
  assert.equal(urls(fingerprintImages(HTML, dir))[0], before);
  writeFileSync(join(dir, 'painel.png'), 'imagem B');
  assert.notEqual(urls(fingerprintImages(HTML, dir))[0], before);
});

test('o nome original continua publicado (links externos)', () => {
  fingerprintImages(HTML, dir);
  assert.ok(readdirSync(dir).includes('painel.png'));
});

test('imagem inexistente interrompe o build', () => {
  assert.throws(() => fingerprintImages('<img src="/images/nao-existe.png" />', dir), /nao-existe\.png/);
});

test('versão manual (?v=) interrompe o build', () => {
  assert.throws(() => fingerprintImages('<img src="/images/painel.png?v=2" />', dir), /\?v=/);
});

test('a landing real não usa versão manual, e as imagens são sempre revalidadas', () => {
  const html = readFileSync(join(root, 'apps/landing/src/index.html'), 'utf8');
  assert.doesNotMatch(html, /\/images\/[^"'\s)]+\?/);
  const headers = readFileSync(join(root, 'apps/landing/public/_headers'), 'utf8').replaceAll('\r\n', '\n');
  assert.match(headers, /\n\/images\/\*\n {2}Cache-Control: no-cache\n/);
  assert.match(headers, /\n\/og-image\.png\n {2}Cache-Control: no-cache\n/);
});
