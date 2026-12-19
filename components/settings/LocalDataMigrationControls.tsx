"use client";

import { businessToday } from "@/lib/threadflo/business-calendar";
import { useMemo, useState } from "react";
import { SoftCard } from "@/components/os/SoftCard";
import { buildLocalBackupBlob, previewLocalOperationalData } from "@/lib/migrate/local-operational-import";
import { loadTemporaryLocalData } from "@/services/data/temporaryLocalDataStore";

export function LocalDataMigrationControls() {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmImport, setConfirmImport] = useState(false);
  const [backupAcknowledged, setBackupAcknowledged] = useState(false);
  const [serverPreview, setServerPreview] = useState<Record<string, unknown> | null>(null);

  const localPreview = useMemo(() => previewLocalOperationalData(loadTemporaryLocalData()), []);

  const downloadBackup = () => {
    if (!localPreview.exportPayload) {
      setMessage("No local operational data found to export.");
      return;
    }
    const blob = buildLocalBackupBlob(localPreview.exportPayload);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `satvaseekr-local-backup-${businessToday()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setMessage("Local backup downloaded. Keep this file until migration is verified.");
  };

  const runPreview = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/operational/migrate-local", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "preview", localData: localPreview.exportPayload }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMessage(json.error || "Preview failed (backend may be unavailable).");
        return;
      }
      setServerPreview(json);
      setMessage("Server preview ready. Review counts before importing.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Preview failed");
    } finally {
      setBusy(false);
    }
  };

  const runImport = async () => {
    if (!confirmImport || !backupAcknowledged) {
      setMessage("Confirm backup download and import before continuing.");
      return;
    }
    if (localPreview.isDemo) {
      setMessage("Demo local data cannot be imported into a real merchant account.");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/operational/migrate-local", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "import",
          localData: localPreview.exportPayload,
          confirmImport: true,
          backupAcknowledged: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMessage(json.error || "Import failed.");
        return;
      }
      setMessage(`Import finished. Conflicts: ${json.conflictCount || 0}. Local source data was preserved.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Import failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SoftCard>
      <h3 className="text-xl font-black mb-2">Local → Supabase migration</h3>
      <p className="text-sm text-[var(--muted)] mb-3">
        Export and review browser-local operational data before importing into your authenticated business.
        Source localStorage is never auto-cleared.
      </p>
      <div className="text-sm space-y-1 mb-3">
        <div>Local products: {localPreview.recordCounts.products || 0}</div>
        <div>Local purchases: {localPreview.recordCounts.purchases || 0}</div>
        <div>Local sales: {localPreview.recordCounts.saleEntries || 0}</div>
        <div>Local stock units: {localPreview.recordCounts.inventoryUnits || 0}</div>
        <div>Demo data: {localPreview.isDemo ? "yes (blocked for real merchant import)" : "no"}</div>
        {localPreview.duplicateHints.slice(0, 3).map((hint) => (
          <div key={hint} className="text-amber-700">{hint}</div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 mb-3">
        <button type="button" className="btn" onClick={downloadBackup} disabled={busy}>Download backup JSON</button>
        <button type="button" className="btn" onClick={runPreview} disabled={busy}>Preview against server</button>
        <button type="button" className="btn" onClick={runImport} disabled={busy || localPreview.isDemo}>Import into my business</button>
      </div>
      <label className="flex items-center gap-2 text-sm mb-1">
        <input type="checkbox" checked={backupAcknowledged} onChange={(e) => setBackupAcknowledged(e.target.checked)} />
        I downloaded and stored a backup
      </label>
      <label className="flex items-center gap-2 text-sm mb-3">
        <input type="checkbox" checked={confirmImport} onChange={(e) => setConfirmImport(e.target.checked)} />
        I confirm import into the currently authenticated business
      </label>
      {message ? <p className="text-sm">{message}</p> : null}
      {serverPreview ? (
        <pre className="mt-2 text-xs overflow-auto max-h-40 bg-black/5 p-2 rounded">{JSON.stringify(serverPreview, null, 2)}</pre>
      ) : null}
    </SoftCard>
  );
}
