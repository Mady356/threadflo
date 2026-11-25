# Six-screen Production Edit / Request Change review

Authority: Figma `2774:6079`; behavior: owner's explicit contract in this chat.
See [implementation and test report](../../production-order-amendments-2026-11-24.md).

| State | Canonical node | Evidence | Scoped verdict |
| --- | --- | --- | --- |
| PCE01 Production Order | 2774:6085 | [comparison](PCE01-comparison.png) | Layout inspected; real conditional history present |
| PCE02 Edit order | 2774:6116 | [comparison](PCE02-comparison.png) | Shared field/card/footer geometry inspected; actual metadata save tested |
| PCE03 Request change | 2774:6150 | [comparison](PCE03-comparison.png) | Explicit selection and deselection; real two-piece request tested |
| PCE04 Change pending | 2774:6181 | [comparison](PCE04-comparison.png) | Non-effective pending state, original retry and pending PDF tested |
| PCE05 Record response | 2774:6209 | [comparison](PCE05-comparison.png) | Both explicit response actions use method/note; native card grammar inspected |
| PCE06 Change recorded | 2774:6239 | [comparison](PCE06-comparison.png) | Immutable accepted history, real amended PDF and Back tested |

Images are actual 390 × 844 operational renders and native Figma screenshots,
unscaled. The 32px Figma device-status strip is preview chrome, not an app UI.
Fictional database names/counts/dates are not altered to imitate sample values.
Those text lengths and real history can change wrapping/card height. No claim
of pixel-identical sample data or full 63-frame / 415-state parity is made.

Additional error/loading/recovery captures and fictional transaction traces are
kept under `/private/tmp/threadflo-production-amendment-qa`. Pending and accepted
PDFs were downloaded through the existing Share sheet and their extracted text
checked: pending is non-effective, accepted names only selected original pieces,
and original JI instructions remain present. Browser storage/auth state is not
committed as evidence.

Earlier failures were not erased: they identified the test's array-order
assumption, middleware cookie requirement, native share user-activation boundary,
cold-compilation timeout and the distinction between a development toolbar and
an actual framework error overlay. The final full four-part connected suite
passes without removing the substantive assertions.
