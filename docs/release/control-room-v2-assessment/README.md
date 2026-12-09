# Living Map goal assessments

Compare the approved Figma exports on the left with loopback browser captures on the right. These captures use the design fixture with provisional ratings. The separate founder workflow uses the everyday fixture with design mode off and [synthetic evidence](synthetic-fixture.md).

| View | Desktop 1440 × 940 | Mobile 390 × 900 |
| --- | --- | --- |
| Product areas | [Pair 70:356](70-356.jpg) | [Pair 70:424](70-424.jpg) |
| Production selected | [Pair 70:378](70-378.jpg) | [Pair 70:438](70-438.jpg) |
| Visual matching selected | [Pair 63:282](63-282.jpg) | [Pair 63:508](63-508.jpg) |
| Goal progress guide | [Pair 70:775 at native size](70-775.jpg) | The same 352 × 553 dialog |

The full capture pass also covered the Agents and Models directories, Order Operations, Internal intelligence, and the scoped dialogs. At 768 px, the inspection pane filled the width, Back restored the directory, and horizontal scroll stayed within the viewport. [Approved Figma page](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=61-102)

| Editable frame measurement in CSS px | Figma | Browser before | Browser after |
| --- | ---: | ---: | ---: |
| Desktop Map rail button width | 128 | 132 | 128 |
| Desktop header title top | 19 | 20.5 | 19 |
| Desktop Product areas guide button x | 1066 | 1077.9 | 1066 |
| Mobile Product areas guide button x | 208 | 227.9 | 208 |
| Desktop Visual matching title y | 142 | 143 | 142 |
| Mobile Visual matching evidence divider y | 321 | 322.2 | 321 |
| Guide intro y from dialog top | 104 | 96.2 | 104 |
| Guide levels 1 and 5 y from dialog top | 139, 383 | 133.9, 374.4 | 139, 383 |
| Guide Close x, y, width | 25, 484, 145 | 24, 482.7, 146 | 25, 484, 145 |

The guide matches the editable 352 × 553 geometry and the line breaks. Chromium centers the frame at a half-pixel vertically at these viewport heights, so its element screenshot includes one extra raster row. The paired guide shows that row and the remaining glyph-edge variation. The live UI still uses the accessible page controls and can extend vertically to show saved sessions and evidence.

## Reproduce the approval

Use the disposable founder workspace on loopback with the synthetic Auth and scoped contributor credentials. Open Visual matching, start a session, and open **Propose a goal assessment**. The form displays the item and the exact goal being assessed. Supply evidence links, a rationale, and a milestone for ratings below 5. Submit the proposal, open **Review exact assessment for approval**, and approve the displayed revision. The card and inspector then display the saved rating, and History opens the original session record. A handoff attaches the exact approved revision. The second assessment can supersede it without changing what the earlier handoff carried.

The repeatable check is `node scripts/living-map-assessment-browser-tests.mjs`. It requires the local fixture at ports 3780 and 3781, an empty ledger, a private `THREADFLO_ASSESSMENT_FIXTURE_GRANTS` file, and a local `THREADFLO_BROWSER_ARTIFACTS` output path.
