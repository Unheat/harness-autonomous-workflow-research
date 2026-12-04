import net from 'node:net';
import http from 'node:http';

/**
 * Turns the PORT env var into a port that is safe to listen on.
 * PORT=0 (exported by some shells/dev tooling), blanks and junk mean "not configured": handing 0
 * to listen() binds a random ephemeral port, while the caller prints `http://localhost:0`, which
 * browsers refuse with ERR_UNSAFE_PORT.
 */
export function resolvePreferredPort(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt((raw ?? '').trim(), 10);
  return parsed >= 1 && parsed <= 65535 ? parsed : fallback;
}

export async function checkPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => { server.close(); resolve(true); });
    server.listen(port, '127.0.0.1');
  });
}

export async function findAvailablePort(startPort = 20888, maxAttempts = 50): Promise<number> {
  for (let port = startPort; port < startPort + maxAttempts; port++) {
    if (await checkPortAvailable(port)) return port;
  }
  return startPort;
}

export function parseJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch (err) { reject(err); }
    });
    req.on('error', reject);
  });
}

export function sendJson(res: http.ServerResponse, statusCode: number, data: any): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data, null, 2));
}
