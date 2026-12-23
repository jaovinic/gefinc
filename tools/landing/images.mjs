import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join, parse } from 'node:path';

const IMAGE_URL = /\/images\/([\w.-]+\.(?:png|jpe?g|webp|avif|svg))(\?[^"'\s)]*)?/g;

/**
 * Publica cada imagem citada no HTML com o hash do conteúdo no nome e devolve o HTML apontando para ela.
 * Imagem nova = URL nova: nenhum cache (navegador ou Cloudflare) consegue servir a antiga no lugar.
 * O arquivo com o nome original continua publicado, para links externos.
 */
export function fingerprintImages(html, imagesDir) {
  return html.replace(IMAGE_URL, (url, file, query) => {
    if (query) {
      throw new Error(`Remova a versão manual de "${url}": o build já troca a URL quando a imagem muda (sem ?v=).`);
    }
    const source = join(imagesDir, file);
    if (!existsSync(source)) {
      throw new Error(`Imagem citada na landing não encontrada: ${file}`);
    }
    const hash = createHash('sha256').update(readFileSync(source)).digest('hex').slice(0, 12);
    const { name, ext } = parse(file);
    const target = `${name}.${hash}${ext}`;
    copyFileSync(source, join(imagesDir, target));
    return `/images/${target}`;
  });
}
