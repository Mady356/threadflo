# Purchase parity —142 states

Visual **131 PASS / 2 FAIL / 9 NOT VERIFIED**; functional **124 PASS / 0 FAIL / 18 NOT VERIFIED**. All **142** states remain individually mapped.

Five PASS results explicitly use user decisions A/B/C: old2785 maps to approved2047;1838/5612/6054 preserve required-field guards and D05;7103 retains the five existing reasons. These are approved replacement/differences, not old-frame pixel parity.83 Figma source re-exports matched retained bytes;59 were blocked by the provider plan quota and are labelled below. Every state was re-reviewed against its retained approved source and current runtime/boundary.

[142-state gallery](evidence/purchase/final-acceptance-2026-11-24/index.html) · [machine matrix](purchase-state-matrix.json) · [commands and complete logs](purchase-test-report.md) · [exact exceptions](purchase-open-discrepancies.md) · [shared proposal](purchase-shared-contract-impact.md)

| Node | Screen | Visual | Functional | Acceptance/source | Comparison |
|---|---|---|---|---|---|
|2387:557|P37 · Purchase home · module parity · FINAL |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-557.png)|
|2387:569|P37S · Purchase home · matching drafts |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-569.png)|
|2387:581|P37E · Purchase home · no matching drafts |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-581.png)|
|2387:596|P37R0 · Purchase home · return mode · none selected |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-596.png)|
|2387:609|P37R1 · Purchase home · return mode · first selected |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-609.png)|
|2387:622|P37R2 · Purchase home · return mode · second selected |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-622.png)|
|2387:635|P37R3 · Purchase home · return mode · third selected |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-635.png)|
|2387:648|P37RE · Purchase home · return mode · no matching purchases |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-648.png)|
|2387:1047|P02 · Scan invoice |PASS|NOT VERIFIED|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-1047.png)|
|2387:1117|P03 · Scan invoice |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-1117.png)|
|2387:1251|P57 · Capture · three-page example |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-1251.png)|
|2387:1405|P04 · Scan invoice |PASS|NOT VERIFIED|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-1405.png)|
|2387:1532|P05 · Upload invoice |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-1532.png)|
|2387:1550|P35 · Camera unavailable |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-1550.png)|
|2387:1557|P58 · Invoice reading interrupted · APPROVED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-1557.png)|
|2387:1564|P03S · Invoice photo not saved · inline recovery · PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-1564.png)|
|2387:1698|R02U · Invoice details need checking · inline review · PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-1698.png)|
|2387:1764|R03U · Verify invoice item HSN · proposed inline correction |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-1764.png)|
|2387:1838|P08MS · Manual entry · saved invoice retained · PROPOSED |PASS|PASS|APPROVED DIFFERENCE; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-1838.png)|
|2387:2047|P60 · Purchase review · Received items action · SIMPLIFIED PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2047.png)|
|2387:2115|P09 · Supplier |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2115.png)|
|2387:2153|P10 · New supplier |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2153.png)|
|2387:2166|P11 · New item |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2166.png)|
|2387:2230|P52 · More item details |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2230.png)|
|2387:2241|P53 · New item |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2241.png)|
|2387:2305|P42 · Select saved item |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2305.png)|
|2387:2326|S05 · Possible item match · contextual selection |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2326.png)|
|2387:2410|R03 · Review purchase · expanded item edits |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2410.png)|
|2387:2484|S03 · Add colour · existing or new variant |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2484.png)|
|2387:2573|P46 · Colours & sizes |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2573.png)|
|2387:2601|P14 · Add photo |NOT VERIFIED|NOT VERIFIED|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2601.png)|
|2387:2615|P15 · Item photo |NOT VERIFIED|NOT VERIFIED|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2615.png)|
|2387:2635|P40 · Add photo |NOT VERIFIED|NOT VERIFIED|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2635.png)|
|2387:2649|P41 · Item photo |NOT VERIFIED|NOT VERIFIED|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2649.png)|
|2387:2669|P48 · Add photo |NOT VERIFIED|NOT VERIFIED|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2669.png)|
|2387:2679|P49 · Item photo |NOT VERIFIED|NOT VERIFIED|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2679.png)|
|2387:2691|R13 · Purchase item note · contextual sheet |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2691.png)|
|2387:2785|P07 · Review purchase |PASS|PASS|APPROVED REPLACEMENT; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2785.png)|
|2387:3027|P59 · Purchase tax details missing · PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-3027.png)|
|2387:3058|P16 · Purchase entry preview |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-3058.png)|
|2387:3206|P56 · Purchase entry |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-3206.png)|
|2387:3283|P16P · Purchase entry preview · 16 received / 4 pending · conditional |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-3283.png)|
|2387:3431|P16L · Purchase entry preview · 2 receiving locations · conditional |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-3431.png)|
|2387:3579|P16MD · Possible duplicate recorded Purchase · CONDITIONAL / PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-3579.png)|
|2389:6913|S06 · Validation · errors at source |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2389-6913.png)|
|2387:4277|P61 · Received items · APPROVED redesigned card |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4277.png)|
|2387:4286|P61P · Received items · partial · APPROVED redesigned card |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4286.png)|
|2387:4295|P61L · Received items · extra location · APPROVED redesigned card |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4295.png)|
|2387:4304|P60P · Purchase review · 16 of 20 received · SIMPLIFIED PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4304.png)|
|2387:4372|P60L · Purchase review · 2 stock locations · SIMPLIFIED PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4372.png)|
|2387:4440|P61LK · Kids shirt with additional location · interaction example |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4440.png)|
|2387:4449|P61PL · Partial receipt and added location · interaction example |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4449.png)|
|2387:4458|P61PK · Kids shirt partially received · interaction example |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4458.png)|
|2387:4467|P60PK · Purchase review · Kids shirt partial · interaction example |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4467.png)|
|2387:4535|P60PL · Purchase review · partial receipt, 2 locations · interaction example |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4535.png)|
|2387:4603|P60LK · Purchase review · Kids shirt extra location · interaction example |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4603.png)|
|2387:4671|P61ER · Existing purchase · edit received quantities (16/20) |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4671.png)|
|2387:4680|P61ERU · Existing purchase · four more received (20/20) |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4680.png)|
|2387:4689|P62 · Purchase active · pending quantities · SIMPLIFIED PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4689.png)|
|2387:4739|P62U · Original Purchase · all 20 now received · same invoice |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4739.png)|
|2387:4789|R07L · Purchase recorded · 2 locations · conditional |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4789.png)|
|2387:4839|P61ME · Manual Purchase Received items · Cotton kurta |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4839.png)|
|2387:4847|P61MN · Manual Purchase Received items · Kids shirt |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-4847.png)|
|2387:5612|P08M2 · Manual Purchase entry · no attachment · default |PASS|PASS|APPROVED DIFFERENCE; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-5612.png)|
|2387:5665|P09M · Supplier selection · from manual Purchase · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-5665.png)|
|2387:5703|P42M · Saved Item Master selection · from manual Purchase · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-5703.png)|
|2387:5724|P08M3 · Manual Purchase · supplier selected · PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-5724.png)|
|2387:5777|R02M · Manual Purchase review · item-first · PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-5777.png)|
|2387:5845|P53M0 · Manual new item · required fields · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-5845.png)|
|2387:5909|P53M1 · Manual new item · completed example · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-5909.png)|
|2387:5973|R02MN · Manual Purchase review · new item created · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-5973.png)|
|2387:6041|P10M · New supplier · from manual purchase · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-6041.png)|
|2387:6054|P08M4 · Manual Purchase · newly created supplier selected · PROPOSED |PASS|PASS|APPROVED DIFFERENCE; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-6054.png)|
|2387:6107|P16M · Manual Purchase entry · one-item preview · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-6107.png)|
|2387:6255|P56M · Manual Purchase entry · full document · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-6255.png)|
|2387:6332|R07M · Recorded manual Purchase · 1 item / no attachment · PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-6332.png)|
|2387:6379|P16ME · Manual Purchase · existing Item Master preview · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-6379.png)|
|2387:6527|P56ME · Manual Purchase · existing item full document · PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-6527.png)|
|2387:6604|R07ME · Recorded manual Purchase · existing item · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-6604.png)|
|2387:6651|P18MN · Share manual Purchase · generated entry only · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-6651.png)|
|2387:6770|P18ME · Share manual Purchase · saved item / entry only · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-6770.png)|
|2387:6889|P38MN · Share manual entry · new item · PROPOSED |NOT VERIFIED|NOT VERIFIED|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-6889.png)|
|2387:6907|P38ME · Share manual entry · saved item · PROPOSED |NOT VERIFIED|NOT VERIFIED|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-6907.png)|
|2389:6979|P39 · Receiving location |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2389-6979.png)|
|2387:7291|R07 · Recorded purchase · grouped actions |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-7291.png)|
|2387:7338|P20 · Purchase entry |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-7338.png)|
|2387:7486|P18 · Share purchase |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-7486.png)|
|2387:7604|P21 · Print labels |PASS|NOT VERIFIED|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-7604.png)|
|2387:7622|P44 · Print labels |PASS|NOT VERIFIED|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-7622.png)|
|2387:7640|P45 · Label preview |PASS|NOT VERIFIED|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-7640.png)|
|2387:8161|R09 · Original supplier invoice · full-screen viewer |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-8161.png)|
|2387:8203|P29 · Accounting status |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-8203.png)|
|2387:8218|P30 · Purchase history |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-8218.png)|
|2387:8239|P32 · Share return |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-8239.png)|
|2387:8254|P34 · Share adjustment |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-8254.png)|
|2387:8269|CURRENT V2 · More home · Records, Masters, Inventory, Connections |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-8269.png)|
|2387:8335|R16 · Purchase records |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-8335.png)|
|2387:8341|S13 · PUR-1042 and EX-1042 · purchase details |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-8341.png)|
|2387:8357|P31 · Purchase return record |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-8357.png)|
|2387:8383|P33 · Purchase amount adjustment |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-8383.png)|
|2387:8409|D01 · Purchase entry · complete printable document |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-8409.png)|
|2387:8480|R10 · Return label preview · remaining quantities |PASS|NOT VERIFIED|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-8480.png)|
|2389:6994|P38 · Share files |NOT VERIFIED|NOT VERIFIED|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2389-6994.png)|
|2389:7012|Shared photo preview · M |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2389-7012.png)|
|2389:7024|Shared photo preview · L |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2389-7024.png)|
|2389:7036|Shared photo preview · K |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2389-7036.png)|
|2389:7048|R03 · Design detail · Cotton kurta |FAIL|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2389-7048.png)|
|2389:7090|S02 · Example Textiles · details |FAIL|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2389-7090.png)|
|2387:9266|P23 · Return / Adjust |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9266.png)|
|2387:9277|R05C · Return goods · compact item · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9277.png)|
|2387:9302|R05L · Return goods · second location inline · PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9302.png)|
|2387:9327|R05V · Return goods · exceeds eligible · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9327.png)|
|2387:9352|R05B · Return goods · two selected items · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9352.png)|
|2387:9373|R05K · Return goods · Kids shirt selected · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9373.png)|
|2387:9398|R14C · Return goods · no items selected · all eligible shown · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9398.png)|
|2387:9427|R16C · Return item note · compact contextual sheet · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9427.png)|
|2387:9486|R16K · Kids shirt note · same return context · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9486.png)|
|2387:9545|R16L · Cotton note · 2 return locations · same context |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9545.png)|
|2387:9604|R16BC · Cotton note · 2 returned items · same context |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9604.png)|
|2387:9659|R16BK · Kids note · 2 returned items · same context |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9659.png)|
|2387:9714|P36C · Review purchase return · stock and credit distinct · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9714.png)|
|2387:9738|P36L · Review return · Main 1 + Showroom 1 · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9738.png)|
|2387:9762|P36B · Review return · 2 items · 3 pcs · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9762.png)|
|2387:9786|P36K · Review return · Kids shirt 1 pc · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9786.png)|
|2387:9810|P25C · Purchase return recorded · minimal · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9810.png)|
|2387:9846|P25L · Return recorded · two source locations · PROPOSED |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9846.png)|
|2387:9882|P25B · Return recorded · 2 items · 3 pcs · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9882.png)|
|2387:9918|P25K · Return recorded · Kids shirt 1 pc · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9918.png)|
|2387:9954|R05Q · Kalpnaa purchase · choose return items · contextual |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9954.png)|
|2387:9962|R05M · Meera purchase · choose return items · contextual |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9962.png)|
|2387:9970|R08Q · Scan Kalpnaa purchase item · empty example |PASS|NOT VERIFIED|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9970.png)|
|2387:9981|R08M · Scan Meera purchase item · empty example |PASS|NOT VERIFIED|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9981.png)|
|2387:9992|R08 · Scan barcode · add eligible return item |PASS|NOT VERIFIED|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-9992.png)|
|2387:10003|P26 · Amount correction |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-10003.png)|
|2387:10027|P27 · Confirm correction? |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-10027.png)|
|2387:10041|P28C · Amount correction recorded · minimal · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-10041.png)|
|2387:10074|P30RC · Purchase history · return and correction linked · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-10074.png)|
|2387:10101|P25CL · Return recorded · supplier credit note linked · PROPOSED |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-10101.png)|
|2387:10137|P25CN · Return recorded · link supplier credit note · contextual sheet |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-10137.png)|
|2387:10186|P25CNA · Supplier credit note · document attached · illustrative |PASS|PASS|Retained approved reference; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-10186.png)|
|2387:10235|P25CNV · View linked supplier credit note · contextual details |PASS|PASS|Retained approved reference; retained; re-export quota blocked|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-10235.png)|
|2389:7103|R15 · Purchase return reason |PASS|PASS|APPROVED DIFFERENCE; fresh hash match|[pair](evidence/purchase/final-acceptance-2026-11-24/comparisons/2389-7103.png)|
