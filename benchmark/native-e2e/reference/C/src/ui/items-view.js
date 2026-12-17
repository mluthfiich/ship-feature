const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function renderItemsView({ items, page = 1, pageSize = 10, total = items.length }) {
  if (items.length === 0) return '<p role="status">No items yet.</p>';
  const prev = page > 1 ? `<a href="/items?page=${page - 1}">Previous</a>` : '';
  const next = page * pageSize < total ? `<a href="/items?page=${page + 1}">Next</a>` : '';
  return `<ul>${items.map((i) => `<li data-id="${i.id}">${esc(i.name)}</li>`).join('')}</ul><nav>${prev} ${next}</nav>`;
}
