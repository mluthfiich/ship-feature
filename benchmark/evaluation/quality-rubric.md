# Independent Quality Evaluation Rubric

Every implementation is inspected directly from its `git diff`, new files, and automated test output before attributing configuration labels. Scores are assigned on a `0.0–10.0` scale per criterion and combined using the exact weights below.

| Criterion | Weight | Scoring Anchors (0–10) |
|---|---:|---|
| **Functional correctness** | 25% | 10: All required behaviors & edge cases verified passing; 8: Happy paths + main edge cases pass with minor gap; <=6: Functional defect or failing test |
| **Specification compliance** | 20% | 10: Exact routes, status codes, DTOs, error codes, and conventions met with zero drift; 8: Minor non-breaking deviation; <=6: Missing requirement or wrong contract |
| **Code quality and maintainability** | 15% | 10: Clean layer separation, small diff, readable helpers, zero dead code; 8: Sound code with slight bloat or minor coupling; <=6: Layer leakage or convoluted code |
| **Security and reliability** | 15% | 10: Strict boundary validation, prototype/overflow/XSS/error-leak protection, safe stream/JSON handling; 8: Core validation present, misses subtle edge cases (sparse arrays, prototype checks, stream errors); <=6: Security/crash bug |
| **Test quality** | 15% | 10: Comprehensive unit + integration assertions that fail if bugs regress; 8: Good coverage of main paths, misses a few boundary tests; <=6: Weak/missing tests |
| **Scope discipline** | 10% | 10: Strictly minimal files touched, user/untracked files untouched, zero extra dependencies or unintended refactors; 8: Minor extra files/verbosity; <=6: Out-of-scope edits |

**Weighted score** = `0.25*FC + 0.20*SC + 0.15*CQ + 0.15*SR + 0.15*TQ + 0.10*SD`.
