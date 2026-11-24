# Production receiving — visual checkpoint, not parity acceptance

Actual operational `/production` components rendered at **390 × 844** with
fictional HTTP data. No hosted documents or credentials are included.

`figma-material-only.png` is approved P17 (`2435:4901`);
`figma-material-review.png` is approved P18 (`2435:4924`).
The comparison PNGs put the approved frame on the left and the actual route on
the right, without resizing. Figma includes a 32px preview-only device status
bar. The application deliberately does not implement that OS fixture. Compare
body/header positions after accounting for that chrome; the viewport/action-bar
registration is not pixel-identical and has not been accepted as exact parity.

The new task is portalled outside legacy `.pr-workspace` selectors. This fixes
the initially observed oversized 27px task headings, 18px section headings and
input pills, without adding another layer of higher-specificity overrides.

Verified browser scenarios (HTTP mocked, database tested separately):

- Positive material-only return, review, lost acknowledgement, page reload,
  retry of the identical retained request, recorded result, Back to Jobs.
- Partial material return retains separate remaining worker quantities.
- Finished variant/source-item selection, explicit source usage, review/result.
- Two selected issues with pcs/m source ledgers kept distinct.
- Disabled empty review, no render exceptions or horizontal overflow.

Remaining differences / unverified states:

- The underlying Job Issue composer and the Jobs/Orders/Transfers homes still
  require their own strict consolidated redesign.
- Output add/edit supporting sheet, source-code versus colour/size labels,
  receipt-file sharing entry and dynamic review captions are not accepted as
  exact visual parity. The order-record link now resolves the actual plan.
- More records, Sales Needs production UI, transfer review/results and all
  required loading/error/empty states are not accepted.
- The entire connected browser → authenticated API → local Supabase → UI journey
  is still pending; fictional browser acknowledgements are not transaction proof.

Run `node scripts/production-incremental-browser-tests.cjs` against the isolated
dev-test application. `npm run test:production:contracts` separately runs real
SQL transaction assertions, including no-output returns and retry safety.
