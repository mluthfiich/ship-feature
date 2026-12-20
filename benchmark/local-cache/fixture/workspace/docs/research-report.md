# Research report: paginated items endpoint

## Findings

- `GET /api/items` currently reads all items from `src/api/items.js`.
- The SSR page in `src/ui/items-view.js` renders every item in one list.
- Existing callers send no pagination parameters; defaults must stay backward compatible.

## Recommendation

Add `page` (default 1) and `pageSize` (default 10, maximum 50) validation, include
`total`, `page`, and `pageSize` in the JSON envelope, and render only the requested
page in the HTML view with previous and next links.
