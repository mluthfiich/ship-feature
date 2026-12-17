import http from 'node:http';
import { handleItems, listItems } from './api/items.js';
import { checkToken, tokenStatus } from './auth.js';
import { renderItemsView } from './ui/items-view.js';

const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

export function createServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/me') {
      const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
      const payload = token && checkToken(token);
      if (payload) return json(res, 200, { sub: payload.sub });
      const code = token && tokenStatus(token) === 'expired' ? 'TOKEN_EXPIRED' : 'UNAUTHENTICATED';
      return json(res, 401, { error: { code, message: 'Authentication required' } });
    }
    if (url.pathname === '/items') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><title>Items</title>${renderItemsView(listItems())}`);
    }
    const out = handleItems(url);
    if (!out) return json(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
    json(res, out.status, out.body);
  });
}
