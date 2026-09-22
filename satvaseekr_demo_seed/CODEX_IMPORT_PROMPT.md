# Codex prompt — seed Satvaseekr with realistic test data

Use the attached `satvaseekr_synthetic_demo.json` and `demo_manifest.json` to make the currently sparse Worker/Owner screens usable in a **separate synthetic demo organization**.

**First inspect the existing Supabase/Next.js schema, RLS, domain services, existing demo seed utilities and Owner analytics calculations.** The provided JSON is schema-neutral, not a direct database dump. Implement a safe, repeatable seed adapter that maps fixture IDs and fields to the real schema and does not modify the genuine Palki tenant.

Requirements:

1. Add an explicitly labelled demo business (`is_demo=true` or the repo's equivalent), four locations, 10 purchase suppliers, eight **distinct external workers**, 60 fictional customers, 94 Item Masters and linked product/history records. Preserve relationships and supplier item code vs internal code.
2. Load purchase entries and the subsequent transfer/job-issue/job-receive/sales/return records in chronological order via the existing domain service layer **or** use one controlled demo-only import of their corresponding movement ledger. Never double-generate movements. Finalize only transactions whose fixture `status` says finalized/submitted. Never invent OCR attachments for the manual fixtures.
3. Preserve job issued quantities, received quantities, due dates, outstanding balances and worker links. The Owner Production page must calculate open/overdue figures from the same job records as the Worker OS. Supplier reports must use purchase suppliers, not karigars.
4. Calculate all Owner metrics and reports from the imported records, including inventory ageing, category and supplier breakdown, sales trend, customer purchase value, production status and links to Product/Customer Passports. Do not hard-code `demo_manifest.json` values into components.
5. Add the sample projects and chats **only if** compatible Ask Satvaseekr tables already exist; otherwise keep them as a separate optional fixture. User prompts are synthetic; AI responses should be generated when actually asked, not seeded as facts.
6. In the Owner laptop and phone modes, ensure product names link to Product Passports, customers link to Customer Passports, jobs link to the relevant operational records, and the floating assistant receives correct context. Reports should display genuine derived calculations for this test tenant.
7. Add a demo-only 'Reset demo data' pathway with a strong explicit guard: only delete records owned by the synthetic demo organization. Never allow the reset or seed operation to run against a real merchant. Make seeding idempotent.
8. Block all external financial/payment/messaging integrations for this tenant. Keep demo records out of real accounting sync and real commercial reports.
9. Use `demo_manifest.json` as a regression oracle. Report actual computed Owner inventory value, 90+ ageing value, open and overdue jobs, due-next-week jobs, quantities outside with workers, September sales and number of customers with completed sales, and explain any discrepancy. Validate mobile and desktop against the same source.
10. Run typecheck, lint, build and the relevant automated tests. Report any feature that is not implemented, rather than claiming fake success.

Do not create static fake dashboard cards. The objective is to exercise a real, linked **purchase → stock → transfer/production → sale/return → Owner insight → Passport → contextual Ask** journey.
