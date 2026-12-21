// Plain HTTP to one card for the bench command. Uses node:http (not fetch) so
// the Origin header can be set: the card accepts the page origin
// http://<its own host> for owner permission, exactly as a page it serves.
import http from 'node:http';

export const DEFAULT_TIMEOUT_MS = 15000; // lightweaver.local can take ~5 s to resolve

export function createCardHttp(host, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  function request(method, path, body, { binary = false } = {}) {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const headers = { Origin: `http://${host}`, Accept: binary ? '*/*' : 'application/json' };
      if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
      const url = new URL(`http://${host}${path}`);
      const req = http.request({
        hostname: url.hostname, port: url.port || 80, path: `${url.pathname}${url.search}`, method, headers, agent: false,
      }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const status = res.statusCode || 0;
          if (binary) return resolve({ status, buffer });
          let json = null;
          try { json = JSON.parse(buffer.toString('utf8')); } catch { /* not JSON */ }
          resolve({ status, json, text: buffer.toString('utf8') });
        });
      });
      // A socket timeout starts after connection. A lost SYN or a stalled
      // name lookup must not hold a one-second probe for a full TCP retry.
      const timer = timeoutMs > 0 ? setTimeout(() => {
        req.destroy(new Error(`${method} ${path} did not answer within ${timeoutMs} ms`));
      }, timeoutMs) : null;
      req.once('close', () => clearTimeout(timer));
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }
  const fail = (method, path, r) => {
    const said = r.json?.error ? `: ${String(r.json.error).slice(0, 160)}` : '';
    const error = new Error(`${method} ${path} answered ${r.status}${said}`);
    error.status = r.status;
    return error;
  };
  return {
    host,
    async get(path) {
      const r = await request('GET', path);
      if (r.status < 200 || r.status >= 300) throw fail('GET', path, r);
      if (r.json === null) throw new Error(`GET ${path} did not answer JSON`);
      return r.json;
    },
    async getBytes(path) {
      const r = await request('GET', path, undefined, { binary: true });
      if (r.status < 200 || r.status >= 300) throw new Error(`GET ${path} answered ${r.status}`);
      return new Uint8Array(r.buffer);
    },
    async post(path, body = {}) {
      const r = await request('POST', path, body);
      if (r.status < 200 || r.status >= 300) throw fail('POST', path, r);
      return r.json ?? { ok: true };
    },
  };
}
