import http from 'node:http';
import { handleItems, listItems } from './api/items.js';
import { renderItemsView } from './ui/items-view.js';

export function createServer() {
  return http.createServer((req, res) => {
    try {
      route(req, res);
    } catch {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'INTERNAL', message: 'Internal error' } }));
    }
  });
}

function route(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/items') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><title>Items</title>${renderItemsView(listItems())}`);
  }
  const out = handleItems(url);
  if (!out) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }));
  }
  res.writeHead(out.status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out.body));
}
