"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { csvHeaders, MAX_FILE_BYTES, type ImportKind, type ReportScope } from "@/lib/intelligence/cash-reconciliation/import-format";
import { formatPaise } from "@/lib/intelligence/cash-reconciliation/settlement";
import type { importCashFile, recentBankEvidence } from "@/lib/server/cash-imports";

type Receipt = Awaited<ReturnType<typeof importCashFile>>;
type Credits = Awaited<ReturnType<typeof recentBankEvidence>>;
const batchLink = (id: string) => "/intelligence?view=cash&batch=" + encodeURIComponent(id);
const examples = {
  bank: "Demo INR account,Demo courier,BANK-COD-01,COD-104,2026-12-10,950.00",
  cod: "Demo INR account,Demo courier,REMIT-01,COD-104,2026-12-10,ORDER-104,1000.00,50.00",
  cod_allocations: "DEMO-ALLOC,DEMO-AWB,1000.00,1000.00,500.00,DEMO-REMIT,20.00,480.00,Completed,2026-12-10,DEMO-UTR",
};

export function CashImports({ entity, onImported }: { entity: string; onImported: () => void }) {
  const [kind, setKind] = useState<ImportKind>("bank");
  const [accounts, setAccounts] = useState<ReportScope>({ bank: "", provider: "" });
  const [file, setFile] = useState<File | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [credits, setCredits] = useState<Credits>([]);
  const [error, setError] = useState("");
  const [readError, setReadError] = useState("");
  const [busy, setBusy] = useState(false);
  const endpoint = "/api/intelligence/cash-reconciliation?entity=" + encodeURIComponent(entity) + "&import=";

  const needsAccounts = kind === "cod_allocations";
  const canUpload = file && !busy && (!needsAccounts || (accounts.bank.trim() && accounts.provider.trim()));

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const response = await fetch(endpoint + "bank", { cache: "no-store", signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setCredits(data);
      setReadError("");
    })().catch((e) => {
      if (!controller.signal.aborted) setReadError(e.message || "Bank evidence could not be loaded.");
    });
    return () => controller.abort();
  }, [endpoint, receipt]);

  async function upload() {
    if (!file || !canUpload) return;
    setReceipt(null);
    setError("");
    if (file.size > MAX_FILE_BYTES) {
      setError("File exceeds 128 KiB.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(endpoint + kind, {
        method: "POST",
        headers: {
          "Content-Type": "text/csv",
          "X-Cash-File-Name": encodeURIComponent(file.name),
          ...(needsAccounts ? {
            "X-Cash-Bank-Account": encodeURIComponent(accounts.bank),
            "X-Cash-Courier-Account": encodeURIComponent(accounts.provider),
          } : {}),
        },
        body: file,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setReceipt(data);
      onImported();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Import settlement evidence">
      <h2>Import settlement evidence</h2>
      <p>Use synthetic INR records. Each import adds evidence to this store for reconciliation.</p>
      <label htmlFor="cash-import-source">Source</label>{" "}
      <select
        id="cash-import-source"
        disabled={busy}
        value={kind}
        onChange={(e) => {
          setKind(e.target.value as ImportKind);
          setFile(null);
          setReceipt(null);
          setError("");
        }}
      >
        <option value="bank">Bank statement credits</option>
        <option value="cod">Courier COD remittance</option>
        <option value="cod_allocations">Courier COD allocation report</option>
      </select>
      <p>Upload a UTF-8 CSV with up to 200 rows. Use the same bank and courier accounts as the statement.</p>
      {needsAccounts && <fieldset className="in-order-states">
        <legend>Accounts for this report</legend>
        <label>Bank account{" "}
          <input value={accounts.bank} maxLength={120} disabled={busy}
            onChange={event => setAccounts(current => ({ ...current, bank: event.target.value }))} />
        </label>
        <label>Courier account{" "}
          <input value={accounts.provider} maxLength={120} disabled={busy}
            onChange={event => setAccounts(current => ({ ...current, provider: event.target.value }))} />
        </label>
      </fieldset>}
      <a
        download={kind + "-example.csv"}
        href={"data:text/csv;charset=utf-8," + encodeURIComponent(csvHeaders[kind] + "\n" + examples[kind] + "\n")}
      >
        Download example CSV
      </a>
      <p>
        <label>
          CSV file{" "}
          <input
            key={kind}
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setReceipt(null);
              setError("");
            }}
          />
        </label>
      </p>
      <button type="button" disabled={!canUpload} onClick={() => void upload()}>
        {busy ? "Importing…" : "Import evidence"}
      </button>
      {error && <p role="alert">{error}</p>}
      {receipt && (
        <section aria-label="Import receipt">
          <h3>Import receipt</h3>
          <p title={receipt.digest}>
            File {receipt.digest.slice(0, 12)} · {receipt.results.filter((r) => r.added).length} new ·{" "}
            {receipt.results.filter((r) => !r.added).length} already recorded
          </p>
          <ul>
            {receipt.results.map((r) => (
              <li key={r.line}>
                Row {r.line} · {r.reference} · {r.status}
                {r.batch && (
                  <>
                    {" "}
                    · <Link href={batchLink(r.batch)}>View settlement</Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {readError && <p role="alert">{readError}</p>}
      {credits.length > 0 && (
        <details>
          <summary>Recent imported bank credits (up to 200)</summary>
          <ul>
            {credits.map((c) => (
              <li key={JSON.stringify([c.bank_account, c.statement_record])}>
                {c.bank_account} · {c.statement_record} · {formatPaise(c.amount_paise)}
                {" · "}
                {c.status} · file{" "}
                <span title={c.import_digest}>{c.import_name ?? c.import_digest.slice(0, 12)}</span>, row{" "}
                {c.import_line}
                {c.batch && (
                  <>
                    {" "}
                    · <Link href={batchLink(c.batch)}>View settlement</Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
