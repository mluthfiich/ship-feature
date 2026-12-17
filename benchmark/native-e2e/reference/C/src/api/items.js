const ITEMS = Array.from({ length: 35 }, (_, i) => ({ id: i + 1, name: `Item ${i + 1}` }));

export function listItems() {
  return ITEMS;
}

export function getItem(id) {
  return ITEMS.find((item) => item.id === id);
}

export function pageItems(query) {
  const parse = (v, d, max) => {
    if (v === null) return d;
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
  };
  const page = parse(query.get('page'), 1, Infinity);
  const pageSize = parse(query.get('pageSize'), 10, 50);
  if (page === null || pageSize === null) return null;
  return { items: ITEMS.slice((page - 1) * pageSize, page * pageSize), total: ITEMS.length, page, pageSize };
}

export function handleItems(url) {
  const match = /^\/api\/items\/(\d+)$/.exec(url.pathname);
  if (match) {
    const item = getItem(Number(match[1]));
    return { status: 200, body: { id: item.id, name: item.name } };
  }
  if (url.pathname === '/api/items') {
    const body = pageItems(url.searchParams);
    return body
      ? { status: 200, body }
      : { status: 400, body: { error: { code: 'VALIDATION_ERROR', message: 'page and pageSize must be positive integers (pageSize max 50)' } } };
  }
  return null;
}
