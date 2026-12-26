# Staging-only trial configuration

Provisioning and processing require explicit authorization. Use a separate staging deployment and data target with synthetic tenant accounts only. Keep the current provider credential inventory outside this task. Store a new restricted service credential in the staging secret store with only the approved model and inference access. Verify deployment identity, private storage, access roles, existing queue migrations and egress before loading the credential.

| Setting | Invoice-only synthetic run |
|---|---|
| `SATVASEEKR_APP_ENV` / `NEXT_PUBLIC_SATVASEEKR_APP_ENV` | Both `staging`. The private value must be exactly `staging` for the invoice-specific credential path. |
| `NEXT_PUBLIC_SUPABASE_URL`, anon/publishable key, server service role | Approved isolated synthetic staging project. Match `THREADFLO_EXPECTED_SUPABASE_REF` on the independent worker. Keep the service role server-only. |
| `THREADFLO_STAGING_INVOICE_PROVIDER` | `1` only for the approved invoice batch. |
| `THREADFLO_STAGING_INVOICE_OPENAI_API_KEY` | Inject the separately issued secret on the process that claims invoice jobs. Omit the variable from checked-in files and browser configuration. |
| `OPENAI_API_KEY` | Empty in this deployment so the shared OCR and live Ask paths stay off. |
| `INTELLIGENCE_ASK_ENABLED` | Leave unset. Ask is off unless this is exactly `1` (added 25 December 2026; see `docs/INTELLIGENCE_V4.md`, section 4). A paid Ask run sets it to `1` on purpose for that run only. |
| `OPENAI_VISION_MODEL` | Pin the pre-existing approved model during the entire run. The repository defaults to GPT-4.1 mini. Confirm the exact authorized snapshot and its remaining service window before spending. |
| `OPENAI_OCR_SERVICE_TIER` | Leave unset. The invoice-only credential path uses the standard tier regardless of a shared premium setting. |
| Local test adapters and JEV | Unset fixture database URLs, test auth tokens, `INTELLIGENCE_TEST_PROVIDER` and the JEV experiment flag in staging. |

The staging-specific credential is used by the queued compact invoice extractor. Exercise the normal Purchase upload and enqueue flow with one complete PDF or ordered page images. The web function can claim invoice jobs after the POST. A separately supervised invoice process would use `THREADFLO_WORKER_KIND=invoice` and the same queue. Lease fencing prevents concurrent publication for one job. Use one controlled intake operator for this batch and count every attempt, including retries.

The configured GPT-4.1 mini snapshot is deprecated and has a published shutdown date of **14 January 2027**. That limits the shelf life of any acceptance evidence. If it becomes unavailable, obtain a separate model decision. [OpenAI deprecation schedule](https://developers.openai.com/api/docs/deprecations)

## Cost and stop conditions

- Propose 24 first attempts plus at most four explicitly logged retries, one active document at a time. Approve a hard spend ceiling in advance. A proposed ceiling is **USD 2** for this fixture set. Confirm enforcement at the credential level, set an operator stop below the ceiling that reserves the maximum remaining in-flight cost, and disable the credential at the end of the window. Treat project alerts as monitoring. Stop on unexplained usage, the first unexpected egress or write, or a charge the ledger cannot reconcile. [OpenAI project controls](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)
- At the published standard rate, estimate each successful request as `(0.40 × input tokens + 1.60 × output tokens) / 1,000,000` USD, using the full rate for cached input as a conservative assumption. Illustratively, 5,000 input and 2,000 output tokens cost USD 0.0052 before retries, or USD 0.1456 for 28 equal requests. These token counts are examples. Export actual API usage back to the attempt ledger, including billed rejects and interrupted responses. The local run used no paid requests. [GPT-4.1 mini model rates](https://developers.openai.com/api/docs/models/gpt-4.1-mini)
- One observed Vision attempt took 49.7 seconds. At fully utilized serial execution that is about 72 starts per runner-hour before retry overhead. An illustrative instance price of USD 0.50 per hour would imply USD 0.0069 in runtime per attempt; at 50% utilization, about USD 0.014. For a dedicated always-on runner the same assumed rate would cost USD 360 per 30-day month before database, storage and supervision. This is a capacity calculation from one synthetic job and a hypothetical hourly rate. Host quotes, sustained throughput, idle utilization, accelerator memory and actual cost remain open. Use an existing approved host for the next rehearsal. Paid provisioning needs separate approval.
- For paid Ask, use a separate authorized run and equivalent ledger. Current reports require no model call per requested report. Hosted compute/data charges depend on the selected deployment and were not measured here.

Stop accepting new trial requests when a limit is reached, let or cancel the one in-flight attempt according to the approved stop plan, and remove the staging secret through the approved secret store. Keep private originals, draft review history, and audit records under the agreed retention policy. Keep provider data sharing and training export disabled. Verify consent independently for any future merchant dataset.
