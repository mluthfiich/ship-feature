import http from 'node:http';
import { createBookmark, listBookmarks } from './store.js';

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function validateBookmark(input) {
  const errors = [];
  if (typeof input.title !== 'string' || input.title.trim() === '' || input.title.length > 200) {
    errors.push('title must be a non-empty string of at most 200 characters');
  }
  let parsed;
  try {
    parsed = new URL(input.url);
  } catch {
    errors.push('url must be a valid absolute URL');
  }
  if (parsed && !['http:', 'https:'].includes(parsed.protocol)) {
    errors.push('url must use http or https');
  }
  return errors;
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/api/bookmarks') {
        return sendJson(res, 200, { bookmarks: listBookmarks() });
      }
      if (req.method === 'POST' && req.url === '/api/bookmarks') {
        const body = await readJson(req);
        const errors = validateBookmark(body);
        if (errors.length > 0) {
          return sendJson(res, 400, { error: { code: 'VALIDATION_ERROR', message: errors.join('; ') } });
        }
        const bookmark = createBookmark({ title: body.title.trim(), url: body.url });
        return sendJson(res, 201, { bookmark });
      }
      return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Route not found' } });
    } catch (error) {
      if (error instanceof SyntaxError) {
        return sendJson(res, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON' } });
      }
      return sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'Unexpected error' } });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 3000);
  createServer().listen(port, () => console.log(`listening on ${port}`));
}
