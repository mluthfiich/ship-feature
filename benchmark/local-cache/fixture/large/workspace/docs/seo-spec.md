# SEO specification: items pagination

- The `/items` page remains crawlable HTML with server-rendered items.
- Previous and Next links use real `href` query strings (`?page=<n>`), not script-only handlers.
- The page title and item text remain server-rendered; no private data is emitted.
