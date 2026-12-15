import { randomUUID } from 'node:crypto';

const bookmarks = new Map();

export function createBookmark({ title, url }) {
  const id = randomUUID();
  const bookmark = { id, title, url, createdAt: new Date().toISOString() };
  bookmarks.set(id, bookmark);
  return bookmark;
}

export function listBookmarks() {
  return [...bookmarks.values()];
}

export function getBookmark(id) {
  return bookmarks.get(id) ?? null;
}
