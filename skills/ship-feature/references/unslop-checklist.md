# Unslop Checklist

Used by implementation agents before they report done, and by `quality-unslop-reviewer`.

## Anti-Slop Code

- [ ] Remove comments that only repeat the code.
- [ ] Remove one-line wrappers that add no real value.
- [ ] Remove `console.log`, prints, and debug residue.
- [ ] No `any`.
- [ ] No forced type assertions without strong proof or justification.
- [ ] Remove dead code, unused imports, unused variables, fake TODOs/placeholders.
- [ ] No speculative abstractions, excessive configuration, or unneeded dependencies.
- [ ] No duplicated business logic.
- [ ] Naming is consistent with the repository.

## Anti-Slop UI

- [ ] No stack of uniform cards without an information/UX reason.
- [ ] No excessive shadows, glow, glassmorphism, or animation without a function.
- [ ] No neon gradients without brand or functional context.
- [ ] No emoji in interface headings.
- [ ] Follow the design system: color, typography, spacing, radius, components. No invented tokens, colors, or brands.
- [ ] Use existing project components before creating new ones.
- [ ] Visual hierarchy follows the importance of information and actions.
- [ ] The layout is responsive for the target application.
- [ ] Loading, empty, error, success, and disabled states are handled where relevant.
- [ ] Keyboard focus, labels, and basic accessibility are intact.
- [ ] No decorative elements that add no function or identity.
- [ ] No lorem ipsum, fake data, or buttons without an action on production paths.

## Anti-Slop Microcopy

- [ ] Button labels are short, specific, and action-oriented.
- [ ] Validation messages name the field and how to fix it.
- [ ] Empty states explain the situation and the next step where relevant.
- [ ] No long, generic, exaggerated, or repetitive sentences.
- [ ] Language and terminology are consistent with the product.
