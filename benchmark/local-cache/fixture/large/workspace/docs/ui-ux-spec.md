# UI/UX specification: items pagination

- Show one page of items at a time; default page size is 10.
- Keep the existing list markup attributes (`data-id`) intact.
- Show Previous and Next links; omit a link when there is no page in that direction.
- Preserve HTML escaping for all item text.
- Provide a clear validation message for invalid pagination parameters.
