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

## Design Principles (rules in `ponytail-rules.md`)

Tag a simplicity finding `YAGNI`, `KISS`, `DRY`, `WET`, `SOLID`, `REUSE`, or `ANTI_OVERENGINEERING`. Read the changed code with its callers and dependencies, not the diff alone. A principle that does not apply is NOT APPLICABLE, not a finding.

- [ ] YAGNI: every addition traces to an acceptance criterion; no unused option, extension point, or scope growth.
- [ ] KISS: no multi-job function, tangled conditional, or indirection that adds no value; the simpler form is also correct.
- [ ] DRY: one definition per business rule, validation rule, and constant. Duplicated knowledge is a finding; a check repeated at each trust boundary (frontend and backend) is not, and removing one of them is.
- [ ] WET: similar-looking code with a different rule or lifecycle is left alone. Duplicated implementation alone is not a finding, and a third copy only prompts a reuse evaluation.
- [ ] SOLID: raised only when it explains a concrete problem (mixed concerns, a broken substitution, a forced dependency); never as a reason to add a layer.
- [ ] REUSE: an existing helper, component, or dependency that fits was used; none was stretched past its contract.
- [ ] ANTI_OVERENGINEERING: a layer, wrapper, or abstraction must earn its place; a legitimate one is not a finding.
- [ ] Any fix proposed is the smallest correct one and keeps validation, security, accessibility, error handling, and tests.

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
