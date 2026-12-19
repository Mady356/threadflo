import { useCallback, useEffect, useState } from "react";
import {
  tallyPaymentMethods,
  type TallyLedger,
} from "@/lib/bridge/tally-setup";
import type { DesktopAdapter } from "./adapter";
import { BridgeAction, BridgeRow } from "./Chrome";

type Method = (typeof tallyPaymentMethods)[number];
type Read = {
  ledgers: TallyLedger[];
  mappings: { kind: string; local_key: string; remote_value: string }[];
};

export function TallyPaymentAccounts({
  adapter,
  id,
  back,
  onSaved,
}: {
  adapter: DesktopAdapter;
  id: string;
  back: () => void;
  onSaved?: () => void;
}) {
  const [ledgers, setLedgers] = useState<TallyLedger[] | null>(null);
  const [choices, setChoices] = useState<Partial<Record<Method, string>>>({});
  const [method, setMethod] = useState<Method | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const load = useCallback(async () => {
    if (!adapter.tallyReview) throw Error("Install the updated Bridge app.");
    const current = (await adapter.tallyReview(id, "read", "{}")) as Read;
    setLedgers(current.ledgers);
    setChoices(
      Object.fromEntries(
        current.mappings
          .filter((row) => row.kind === "payment_ledger")
          .map((row) => [row.local_key, row.remote_value]),
      ),
    );
    setUncertain(false);
    setError("");
  }, [adapter, id]);
  useEffect(() => {
    void load().catch((e) => setError(String(e)));
  }, [load]);
  async function save() {
    if (busy || uncertain || !adapter.tallyReview) return;
    setBusy(true);
    setError("");
    try {
      await adapter.tallyReview(
        id,
        "paymentMappings",
        JSON.stringify({
          confirm: true,
          mappings: tallyPaymentMethods.map((key) => ({
            localKey: key,
            remoteValue: choices[key] || "",
          })),
        }),
      );
      onSaved?.();
      back();
    } catch {
      setUncertain(true);
      setError(
        "Could not confirm the save. Refresh the saved mappings before trying again.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (method && ledgers?.length)
    return (
      <div className="bd-screen">
        <h2>Choose {method} ledger</h2>
        <BridgeRow
          title="Leave unconfigured"
          status={!choices[method] ? "Selected" : "Select"}
          onClick={() => {
            setChoices({ ...choices, [method]: "" });
            setMethod(null);
          }}
        />
        {ledgers.map((ledger) => (
          <BridgeRow
            key={ledger.name}
            title={ledger.name}
            detail={ledger.parent}
            status={choices[method] === ledger.name ? "Selected" : "Select"}
            onClick={() => {
              setChoices({ ...choices, [method]: ledger.name });
              setMethod(null);
            }}
          />
        ))}
      </div>
    );
  return (
    <div className="bd-screen">
      <p className="bd-muted">
        Review each destination for the payment methods you use.
      </p>
      {error && <p role="alert">{error}</p>}
      {!ledgers && !error && <p role="status">Loading payment accounts…</p>}
      {ledgers?.length === 0 && (
        <p>
          Read the ledgers in Accounting setup before assigning payment
          accounts.
        </p>
      )}
      {tallyPaymentMethods.map((key) => (
        <BridgeRow
          key={key}
          title={key}
          detail={choices[key] || "Not configured"}
          status={ledgers?.length ? "Change" : undefined}
          onClick={ledgers?.length ? () => setMethod(key) : undefined}
        />
      ))}
      <div className="bd-actions bd-tally-actions">
        <BridgeAction
          role="primary"
          disabled={busy || uncertain || !ledgers?.length}
          onClick={() => void save()}
        >
          Done
        </BridgeAction>
        <BridgeAction role="contextual" disabled={busy} onClick={back}>Back</BridgeAction>
        {error && (
          <BridgeAction
            onClick={() => void load().catch((e) => setError(String(e)))}
          >
            Refresh saved mappings
          </BridgeAction>
        )}
      </div>
    </div>
  );
}
