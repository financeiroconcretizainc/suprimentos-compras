// Gateway local que imita o Supabase (REST, Auth e Storage) para testar o app sem tocar a produção.
// Uso: node dev/gateway.mjs  (requer PostgREST em 127.0.0.1:3001 e o pacote "pg")
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(process.env.NODE_MODULES_DIR ? process.env.NODE_MODULES_DIR + '/' : import.meta.url);
const pg = require('pg');

const DIR = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(DIR, '../app');
const STORE = process.env.STORE_DIR || '/var/tmp/dev/storage';
const SECRET = 'segredo-local-de-teste-com-mais-de-32-caracteres';
const PORT = +(process.env.PORT || 8080);
const pool = new pg.Pool({ host: '/var/tmp/pgtest', port: 54329, database: 'app', user: 'postgres' });
pool.on('error', (e) => console.error('pg:', e.message)); // banco recriado pelo reset_local.sh

const b64u = (b) => Buffer.from(b).toString('base64url');
function sign(payload) {
  const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), p = b64u(JSON.stringify(payload));
  return `${h}.${p}.${crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`;
}
function verify(tok) {
  if (!tok) return null;
  const [h, p, s] = tok.split('.');
  if (!s || crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url') !== s) return null;
  const c = JSON.parse(Buffer.from(p, 'base64url').toString());
  return c.exp > Date.now() / 1000 ? c : null;
}
const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer /, '');
const refresh = new Map();
function session(u) {
  const exp = Math.floor(Date.now() / 1000) + 3600, rt = crypto.randomUUID();
  refresh.set(rt, u);
  const user = { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  return { access_token: sign({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp }), token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: rt, user };
}
const body = (req) => new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); });
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', ...cors }); res.end(JSON.stringify(obj)); };
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
async function asUser(claims, fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    await c.query('set local role authenticated');
    const r = await fn(c); await c.query('commit'); return r;
  } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }

    if (url.pathname.startsWith('/rest/v1/')) {
      const claims = verify(bearer(req));
      const headers = { ...req.headers }; delete headers.host; delete headers.authorization;
      if (claims) headers.authorization = 'Bearer ' + bearer(req);
      const p = http.request({ host: '127.0.0.1', port: 3001, path: req.url.slice(8), method: req.method, headers }, (r) => {
        res.writeHead(r.statusCode, { ...r.headers, ...cors }); r.pipe(res);
      });
      return req.pipe(p);
    }

    if (url.pathname === '/auth/v1/token') {
      const b = JSON.parse((await body(req)).toString() || '{}');
      let u;
      if (url.searchParams.get('grant_type') === 'password') {
        const r = await pool.query('select id, email from auth.users where lower(email) = lower($1)', [b.email]);
        if (!r.rows[0] || b.password !== 'teste123') return json(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials', code: 'invalid_credentials' });
        u = r.rows[0];
      } else { u = refresh.get(b.refresh_token); if (!u) return json(res, 400, { error: 'invalid_grant', msg: 'Invalid Refresh Token' }); }
      return json(res, 200, session(u));
    }
    if (url.pathname === '/auth/v1/user') {
      const c = verify(bearer(req)); if (!c) return json(res, 401, { msg: 'invalid JWT' });
      return json(res, 200, { id: c.sub, email: c.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} });
    }
    if (url.pathname === '/auth/v1/logout') { res.writeHead(204, cors); return res.end(); }
    if (url.pathname === '/auth/v1/recover') return json(res, 200, {});

    let m;
    if ((m = url.pathname.match(/^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/))) {
      const [, bucket, name] = m.map(decodeURIComponent);
      if (req.method === 'POST') {
        const claims = verify(bearer(req)); if (!claims) return json(res, 401, { message: 'unauthorized' });
        const r = await asUser(claims, (c) => c.query('select 1 from storage.objects where bucket_id=$1 and name=$2', [bucket, name]));
        if (!r.rowCount) return json(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
        const tok = sign({ bucket, name, exp: Math.floor(Date.now() / 1000) + 600 });
        return json(res, 200, { signedURL: `/object/sign/${encodeURIComponent(bucket)}/${name.split('/').map(encodeURIComponent).join('/')}?token=${tok}` });
      }
      const t = verify(url.searchParams.get('token'));
      if (!t || t.bucket !== bucket || t.name !== name) return json(res, 400, { message: 'invalid token' });
      res.writeHead(200, { ...cors }); return fs.createReadStream(path.join(STORE, bucket, name)).pipe(res);
    }
    if ((m = url.pathname.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/)) && (req.method === 'POST' || req.method === 'PUT')) {
      const [, bucket, name] = m.map(decodeURIComponent);
      const claims = verify(bearer(req)); if (!claims) return json(res, 401, { message: 'unauthorized' });
      const data = await body(req);
      const ct = req.headers['content-type'] || '';
      const bk = (await pool.query('select * from storage.buckets where id=$1', [bucket])).rows[0];
      if (!bk) return json(res, 400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
      if (bk.file_size_limit && data.length > bk.file_size_limit) return json(res, 400, { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' });
      if (bk.allowed_mime_types && !bk.allowed_mime_types.includes(ct.split(';')[0])) return json(res, 400, { statusCode: '415', error: 'invalid_mime_type', message: `mime type ${ct} is not supported` });
      try {
        await asUser(claims, (c) => c.query('insert into storage.objects (bucket_id, name, owner, metadata) values ($1,$2,$3,$4)', [bucket, name, claims.sub, { mimetype: ct, size: data.length }]));
      } catch (e) { return json(res, 400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' }); }
      fs.mkdirSync(path.dirname(path.join(STORE, bucket, name)), { recursive: true });
      fs.writeFileSync(path.join(STORE, bucket, name), data);
      return json(res, 200, { Key: `${bucket}/${name}`, Id: crypto.randomUUID() });
    }

    // Arquivos do app
    let f = path.join(APP, decodeURIComponent(url.pathname));
    if (!f.startsWith(APP)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(f).pipe(res);
  } catch (e) { console.error(e); json(res, 500, { message: String(e.message || e) }); }
}).listen(PORT, () => console.log('gateway em http://localhost:' + PORT));
