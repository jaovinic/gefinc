#!/usr/bin/env node
/**
 * Compila a landing page institucional (`apps/landing`) para `dist/apps/landing`.
 *
 * - Compila e minifica `apps/landing/src/styles.css` com Tailwind CSS 4 + `packages/ui-shared/src/styles/theme.css`.
 * - Copia `index.html`, `main.js`, assets de `apps/landing/public/` e fontes de `@fontsource-variable/plus-jakarta-sans`.
 * - Publica as imagens com o hash do conteúdo no nome (`images.mjs`): imagem trocada, URL nova.
 * - Calcula o hash SHA-256 do script inline anti-flash do `<head>` e injeta na diretiva CSP de `_headers`.
 */
import tailwindcss from '@tailwindcss/postcss';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import { fingerprintImages } from './images.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const srcDir = join(root, 'apps/landing/src');
const publicDir = join(root, 'apps/landing/public');
const outDir = join(root, 'dist/apps/landing');
const fontsOutDir = join(outDir, 'fonts');
const fontPkgDir = join(root, 'node_modules/@fontsource-variable/plus-jakarta-sans/files');

const FONT_FILES = [
  'plus-jakarta-sans-latin-wght-normal.woff2',
  'plus-jakarta-sans-latin-ext-wght-normal.woff2',
];

const HASH_PLACEHOLDER = '__ANTI_FLASH_SCRIPT_HASH__';

async function build() {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(fontsOutDir, { recursive: true });

  // 1. Copia assets públicos (favicons, og-image, screenshots, robots.txt, sitemap.xml, _headers)
  cpSync(publicDir, outDir, { recursive: true });

  // 2. Copia fontes Plus Jakarta Sans Variable (100% self-hosted)
  for (const file of FONT_FILES) {
    cpSync(join(fontPkgDir, file), join(fontsOutDir, file));
  }

  // 3. Compila e minifica CSS com Tailwind CSS 4
  const cssInputPath = join(srcDir, 'styles.css');
  const cssInput = readFileSync(cssInputPath, 'utf8');
  const cssResult = await postcss([
    tailwindcss({
      base: root,
      optimize: { minify: true },
    }),
  ]).process(cssInput, {
    from: cssInputPath,
    to: join(outDir, 'styles.css'),
  });
  writeFileSync(join(outDir, 'styles.css'), cssResult.css, 'utf8');

  // 4. Copia HTML (com as imagens renomeadas pelo hash do conteúdo) e JS vanilla
  const html = fingerprintImages(readFileSync(join(srcDir, 'index.html'), 'utf8'), join(outDir, 'images'));
  writeFileSync(join(outDir, 'index.html'), html, 'utf8');
  cpSync(join(srcDir, 'main.js'), join(outDir, 'main.js'));

  // 5. Injeta o hash SHA-256 exato do script inline anti-flash na CSP de `_headers`
  const inlineScriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!inlineScriptMatch) {
    throw new Error('Script inline anti-flash não encontrado em apps/landing/src/index.html');
  }
  const sha256 = createHash('sha256').update(inlineScriptMatch[1], 'utf8').digest('base64');
  const cspHash = `sha256-${sha256}`;

  const headersPath = join(outDir, '_headers');
  const headersRaw = readFileSync(headersPath, 'utf8');
  if (!headersRaw.includes(HASH_PLACEHOLDER)) {
    throw new Error(`Placeholder ${HASH_PLACEHOLDER} não encontrado em ${headersPath}`);
  }
  writeFileSync(headersPath, headersRaw.replaceAll(HASH_PLACEHOLDER, cspHash), 'utf8');

  const cssKb = (Buffer.byteLength(cssResult.css, 'utf8') / 1024).toFixed(1);
  console.log(`Landing build concluído em dist/apps/landing (styles.css: ${cssKb} KB, CSP: '${cspHash}').`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
