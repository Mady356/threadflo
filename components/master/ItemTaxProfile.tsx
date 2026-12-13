"use client";

import { businessDateOf } from "@/lib/threadflo/business-calendar";
import { useEffect, useState } from "react";
import { FullScreenTask } from "@/components/threadflo/FullScreenTask";
import { Button } from "@/components/threadflo/ui";
import { captureJSON } from "@/lib/smart-capture/client";
import {
  classificationHint,
  productForms,
  profileAt,
  type TaxProfile,
} from "@/lib/tax/classification";

type Result = {
  itemId?: string;
  canReview: boolean;
  category: string;
  profiles: TaxProfile[];
};
const today = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export function ItemTaxProfile({
  productId,
  more = false,
  fact = false,
  identity,
}: {
  productId: string;
  more?: boolean;
  fact?: boolean;
  identity?: { name: string; code: string };
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Result>();
  const [draft, setDraft] = useState<TaxProfile>();
  const [rate, setRate] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const url = `/api/products/${encodeURIComponent(productId)}/tax-profile`;
  useEffect(() => {
    if (!open && !more) return;
    let active = true;
    setMessage("");
    void captureJSON(url)
      .then((result) => {
        if (active) setData(result as unknown as Result);
      })
      .catch((error) => {
        if (active) setMessage(error.message);
      });
    return () => {
      active = false;
    };
  }, [open, more, url, retry]);

  const current = data && profileAt(data.profiles, today());
  const set = <K extends keyof TaxProfile>(key: K, value: TaxProfile[K]) => {
    setDraft((previous) => previous && { ...previous, [key]: value });
  };
  async function save() {
    if (!draft || !data) return;
    setBusy(true);
    setMessage("");
    try {
      const recorded = (await captureJSON(url, {
        ...draft,
        rate: draft.rule === "fixed" && rate.trim() ? Number(rate) : undefined,
        previous: data.profiles[0]?.id ?? null,
      })) as unknown as TaxProfile;
      setData({ ...data, profiles: [recorded, ...data.profiles] });
      setDraft(undefined);
      setMessage("Tax review saved.");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function beginReview(status: "approved" | "needs review") {
    if (!data?.canReview || busy) return;
    setRate(current?.rate == null ? "" : String(current.rate));
    setDraft({
      ...(current || {
        hsn: "",
        description: "",
        category: data.category,
        form: "other",
        construction: "",
        fibre: "",
        rule: "apparel",
        treatment: "standard",
        source: "manual",
        reference: "",
      }),
      id: crypto.randomUUID(),
      status,
      effectiveFrom: today(),
      evidence: "",
    });
  }
  const editor = (
    <div className="mt-3 space-y-3 text-sm">
      {message && (
        <p role="status">
          {message}{" "}
          <button
            className="underline"
            onClick={() => {
              setDraft(undefined);
              setRetry((value) => value + 1);
            }}
          >
            Reload
          </button>
        </p>
      )}
      {!data && !message && <p>Loading tax classification…</p>}
      {data && !data.itemId && (
        <p>
          Link this product to its Item Master before approving a tax
          classification.
        </p>
      )}
      {data?.itemId && (
        <p>
          {current
            ? `${current.hsn || "HSN pending"} · ${current.description || current.form} · effective ${current.effectiveFrom}`
            : "Unreviewed. An approved classification is needed for a tax invoice."}
        </p>
      )}
      {data?.canReview && !draft && (
        <button
          type="button"
          className="pe-secondary"
          onClick={() => beginReview("approved")}
        >
          Review classification
        </button>
      )}
      {draft && (
        <form
          className="pe-editor grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label>
            HSN / SAC
            <input
              inputMode="numeric"
              value={draft.hsn}
              onChange={(event) => set("hsn", event.target.value)}
            />
          </label>
          <label>
            Classification
            <input
              value={draft.description}
              onChange={(event) => set("description", event.target.value)}
            />
          </label>
          <label>
            Category
            <input
              value={draft.category}
              onChange={(event) => set("category", event.target.value)}
            />
          </label>
          <label>
            Product form
            <select
              value={draft.form}
              onChange={(event) =>
                set("form", event.target.value as TaxProfile["form"])
              }
            >
              {productForms.map((form) => (
                <option key={form}>{form}</option>
              ))}
            </select>
          </label>
          <label>
            Construction
            <select
              value={draft.construction}
              onChange={(event) =>
                set(
                  "construction",
                  event.target.value as TaxProfile["construction"],
                )
              }
            >
              <option value="">Unspecified</option>
              {["woven", "knitted", "crocheted", "other"].map((form) => (
                <option key={form}>{form}</option>
              ))}
            </select>
          </label>
          <label>
            Material / fibre
            <input
              value={draft.fibre}
              onChange={(event) => set("fibre", event.target.value)}
            />
          </label>
          <p className="sm:col-span-2 text-muted">
            {classificationHint(draft.form, draft.construction)}
          </p>
          <label>
            Tax rule
            <select
              value={draft.rule}
              onChange={(event) =>
                set("rule", event.target.value as TaxProfile["rule"])
              }
            >
              <option value="apparel">Chapter 61 / 62 · per piece</option>
              <option value="fixed">
                Reviewed fixed rate or special treatment
              </option>
            </select>
          </label>
          {draft.rule === "fixed" && (
            <>
              <label>
                Treatment
                <select
                  value={draft.treatment}
                  onChange={(event) =>
                    set(
                      "treatment",
                      event.target.value as TaxProfile["treatment"],
                    )
                  }
                >
                  {[
                    "standard",
                    "nil",
                    "exempt",
                    "zero rated",
                    "reverse charge",
                  ].map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                GST %
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={rate}
                  onChange={(event) => setRate(event.target.value)}
                />
              </label>
            </>
          )}
          <label>
            Effective from
            <input
              type="date"
              required
              value={draft.effectiveFrom}
              onChange={(event) => set("effectiveFrom", event.target.value)}
            />
          </label>
          <label>
            Source
            <select
              value={draft.source}
              onChange={(event) =>
                set("source", event.target.value as TaxProfile["source"])
              }
            >
              {[
                "manual",
                "supplier invoice",
                "ERP import",
                "approved rule suggestion",
              ].map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select
              value={draft.status}
              onChange={(event) =>
                set("status", event.target.value as TaxProfile["status"])
              }
            >
              {["approved", "needs review", "suggested", "unreviewed"].map(
                (value) => (
                  <option key={value}>{value}</option>
                ),
              )}
            </select>
          </label>
          <label>
            Legal reference
            <input
              value={draft.reference}
              onChange={(event) => set("reference", event.target.value)}
            />
          </label>
          <label className="sm:col-span-2">
            Review reason and evidence
            <textarea
              rows={2}
              required
              maxLength={700}
              value={draft.evidence}
              onChange={(event) => set("evidence", event.target.value)}
            />
          </label>
          <div className="flex gap-2">
            <button type="submit" className="pe-primary" disabled={busy}>
              {busy ? "Saving…" : "Save review"}
            </button>
            <button
              type="button"
              className="pe-secondary"
              disabled={busy}
              onClick={() => setDraft(undefined)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {data && data.profiles.length > 0 && (
        <details>
          <summary className="cursor-pointer">Review history</summary>
          <ul className="mt-2 space-y-2">
            {data.profiles.map((profile) => (
              <li key={profile.id}>
                <strong>
                  {profile.effectiveFrom} · {profile.hsn || "HSN pending"} ·{" "}
                  {profile.status}
                </strong>
                <div>
                  {profile.reference} · {profile.source}
                </div>
                <div>{profile.evidence}</div>
                <small>
                  {businessDateOf(profile.reviewedAt)} · Reviewer{" "}
                  {profile.reviewedBy}
                </small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
  if (identity && more && open) {
    const reviewed = current?.status === "approved";
    const fields = [
      ["HSN / SAC", current?.hsn || "Needs review"],
      [
        "Category",
        (current?.category || data?.category || "Not recorded").replaceAll(
          "_",
          " ",
        ),
      ],
      [
        "GST rate",
        reviewed && current.rule === "fixed" && current.rate != null
          ? current.rate + "%"
          : reviewed
            ? "Depends on sale value and date"
            : "Needs review for sale value and date",
      ],
      [
        "Reviewed by",
        reviewed ? current.reviewedBy || "Verified" : "Not yet verified",
      ],
    ];
    return (
      <FullScreenTask
        title="Tax details"
        node="2965:35930"
        className="more-item-tax-task"
        locked={busy}
        onBack={() => {
          setOpen(false);
          setDraft(undefined);
        }}
        footer={
          !draft && data?.canReview ? (
            <Button
              variant="primary"
              onClick={() =>
                beginReview(reviewed ? "approved" : "needs review")
              }
            >
              {reviewed ? "Review classification" : "Save for review"}
            </Button>
          ) : undefined
        }
      >
        <section className="more-tax-identity">
          <strong>{identity.code || identity.name}</strong>
          <small>{identity.name} · Design classification</small>
        </section>
        {draft ? (
          editor
        ) : (
          <>
            <h2>Classification</h2>
            {data ? (
              <dl>
                {fields.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              !message && <p role="status">Loading tax classification…</p>
            )}
            {!reviewed && (
              <div>
                <strong>Don’t guess a rate</strong>
                <p>
                  Classification and value/date conditions must be verified
                  before issuing a statutory invoice.
                </p>
              </div>
            )}
            {message && (
              <p role="status">
                {message}{" "}
                <Button onClick={() => setRetry((n) => n + 1)}>Reload</Button>
              </p>
            )}
            {data && !data.itemId && (
              <p>
                Link this product to its Item Master before approving a tax
                classification.
              </p>
            )}
            {Boolean(data?.profiles.length) && (
              <details>
                <summary>Tax review history</summary>
                {data?.profiles.map((profile) => (
                  <p key={profile.id}>
                    {profile.effectiveFrom} · {profile.hsn || "HSN pending"} ·{" "}
                    {profile.status} {profile.evidence}
                  </p>
                ))}
              </details>
            )}
          </>
        )}
      </FullScreenTask>
    );
  }
  return (
    <details
      className={
        more
          ? "more-tax-classification"
          : "rounded-xl bg-white p-4 ring-1 ring-border/70"
      }
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary
        className={
          fact
            ? "more-fact more-fact-action"
            : more
              ? "more-menu-row"
              : "cursor-pointer text-sm font-semibold"
        }
      >
        {fact ? (
          <>
            <span>Tax status</span>
            <strong>
              {message
                ? "Unavailable"
                : !data
                  ? "Checking…"
                  : current?.status === "approved"
                    ? "Approved"
                    : "Needs review"}
            </strong>
          </>
        ) : more ? (
          <>
            <span>
              <strong>Tax classification</strong>
              <small>
                {message
                  ? "Classification unavailable"
                  : !data
                    ? "Checking classification…"
                    : current
                      ? `${current.hsn || "HSN pending"} · ${current.status}`
                      : "Needs review"}
              </small>
            </span>
            <span aria-hidden="true">›</span>
          </>
        ) : (
          <>HSN and GST classification{current ? ` · ${current.status}` : ""}</>
        )}
      </summary>
      {editor}
    </details>
  );
}
