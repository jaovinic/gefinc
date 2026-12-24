import { readFile, stat } from 'node:fs/promises';
import { Server, createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

/**
 * Servidor de arquivos do build, imitando o Cloudflare Pages: caminho inexistente devolve o `index.html` com 200
 * (`_redirects`). Pode ser desligado (falta de rede) e passar a servir outra pasta (publicação nova).
 */
export class StaticServer {
  private server: Server | null = null;

  constructor(
    public dir: string,
    private readonly port = 8100,
  ) {}

  start(): Promise<void> {
    const server = createServer(async (request, response) => {
      const path = decodeURIComponent((request.url ?? '/').split('?')[0]);
      let file = join(this.dir, normalize(path));
      const found = file.startsWith(this.dir + sep) && (await stat(file).then((s) => s.isFile(), () => false));
      if (!found) {
        file = join(this.dir, 'index.html');
      }
      try {
        const body = await readFile(file);
        response.writeHead(200, {
          'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
          'Cache-Control': 'no-cache',
        });
        response.end(body);
      } catch {
        response.writeHead(500).end();
      }
    });
    this.server = server;
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.port, () => resolve());
    });
  }

  stop(): Promise<void> {
    const server = this.server;
    if (!server) {
      return Promise.resolve();
    }
    this.server = null;
    server.closeAllConnections();
    return new Promise((resolve) => server.close(() => resolve()));
  }
}
