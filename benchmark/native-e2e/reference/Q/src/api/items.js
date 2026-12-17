const ITEMS = Array.from({ length: 35 }, (_, i) => ({ id: i + 1, name: `Item ${i + 1}` }));

export function listItems() {
  return ITEMS;
}

export function getItem(id) {
  return ITEMS.find((item) => item.id === id);
}

export function handleItems(url) {
  const match = /^\/api\/items\/(\d+)$/.exec(url.pathname);
  if (match) {
    const item = getItem(Number(match[1]));
    if (!item) return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'Item not found' } } };
    return { status: 200, body: { id: item.id, name: item.name } };
  }
  if (url.pathname === '/api/items') return { status: 200, body: { items: listItems() } };
  return null;
}
