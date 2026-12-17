const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function renderItemsView(items) {
  if (items.length === 0) return '<p role="status">No items yet.</p>';
  return `<ul>${items.map((i) => `<li data-id="${i.id}">${esc(i.name)}</li>`).join('')}</ul>`;
}
