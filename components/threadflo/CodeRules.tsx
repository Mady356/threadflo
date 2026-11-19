"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from 'next/link';
import { useAuth } from "@/lib/auth";
import { useOSStore } from "@/lib/os-store";
import { captureJSON } from "@/lib/smart-capture/client";
import {
  codeRuleForGroup,
  itemBusinessCode,
  validNamingRule,
  type ItemNamingRule,
  type NamingField,
  type GroupCodeRule,
} from "@/lib/threadflo/item-naming";
import { ProductionFlow } from "./production/ProductionFlow";
import { Button, SearchInput } from "./ui";
const Passport = dynamic(() => import("@/components/passport/SharedPassport"), {
  loading: () => <p role="status">Loading item…</p>,
});
const names: Record<NamingField, string> = {
  who: "Supplier / designer",
  product: "Product",
  design: "Design code",
  colour: "Colour code",
  size: "Size",
};
type Lookup = {
  id: string;
  title: string;
  code: string;
  colour?: string;
  size?: string;
  alias: boolean;
};
type Save = { rule: ItemNamingRule; revision: number; operationId: string;group?:'finished'|'material' };
export function CodeRules() {
  const s = useOSStore(),
    auth = useAuth(),
    scope = `threadflo:code-rules:v1:${auth.user?.businessId}:${auth.user?.id}`;
  const [rule, setRule] = useState<ItemNamingRule | null>(null),
    [revision, setRevision] = useState(0),
    [editable, setEditable] = useState(false),
    [supported, setSupported] = useState(false),
    [view, setView] = useState<"index" | "rule" | "edit" | "review" | "find">(
      "index",
    ),
    [group, setGroup] = useState<"finished" | "material">("finished"),
    [draft, setDraft] = useState<GroupCodeRule>({
      fields: ["design", "colour", "size"],
      separator: "-",
    }),
    [pending, setPending] = useState<Save | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false),
    [code, setCode] = useState(""),
    [results, setResults] = useState<Lookup[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [lookupBusy, setLookupBusy] = useState(false),
    [product, setProduct] = useState(""),
    [reload, setReload] = useState(0),
    lock = useRef(false);
  useEffect(() => {
    let live = true;
    setRule(null);
    setPending(null);
    try {
      const recovery = JSON.parse(localStorage.getItem(scope) || "null");
      if (recovery?.operationId && validNamingRule(recovery.rule)) {
        setPending(recovery);
        const recoveredGroup=recovery.group==='material'?'material':'finished';setGroup(recoveredGroup);setDraft(structuredClone(codeRuleForGroup(recovery.rule,recoveredGroup)));
        setView("review");
      }
    } catch {
      setError("Rule recovery storage unavailable.");
    }
    void captureJSON("/api/item-naming")
      .then((body) => {
        if (live) {
          if (!validNamingRule(body.rule))
            throw Error("Saved code policy is invalid.");
          setRule(body.rule);
          setRevision(Number(body.revision));
          setEditable(Boolean(body.editable));
          setSupported(Boolean(body.groupRules));
        }
      })
      .catch((reason) => {
        if (live) setError(reason.message);
      });
    return () => {
      live = false;
    };
  }, [scope, reload]);
  useEffect(() => {
    if (view !== "find") return;
    const controller = new AbortController(),
      timer = setTimeout(() => {
        setLookupBusy(true);
        void fetch(
          `/api/item-code-lookup?${new URLSearchParams({ entity: s.activeEntityId, code, offset: String(offset) })}`,
          { cache: "no-store", signal: controller.signal },
        )
          .then(async (response) => {
            const body = await response.json();
            if (!response.ok)
              throw Error(body.error || "Code lookup unavailable");
            if (!controller.signal.aborted) {
              setResults((old) =>
                offset
                  ? [
                      ...old,
                      ...body.rows.filter(
                        (row: Lookup) =>
                          !old.some((prior) => prior.id === row.id),
                      ),
                    ]
                  : body.rows,
              );
              setNext(body.next);
              setError("");
            }
          })
          .catch((reason) => {
            if (!controller.signal.aborted) setError(reason.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setLookupBusy(false);
          });
      }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [view, code, offset, s.activeEntityId]);
  function open(selected: "finished" | "material") {
    if (!rule) return;
    setGroup(selected);
    setDraft(structuredClone(codeRuleForGroup(rule, selected)));
    setView("rule");
    setSaved(false);
    setError("");
  }
  const parts = {
      who: "Supplier",
      product: group === "material" ? "Cloth" : "Kurta",
      design: group === "material" ? "CL01" : "CK19",
      colour: "NV",
      size: "L",
    },
    example = (format: GroupCodeRule) =>
      rule ? itemBusinessCode({ ...rule, ...format }, parts) : "",
    title =
      view === "index"
        ? "Codes & names"
        : view === "find"
          ? "Find by code"
          : view === "review"
            ? "Review new format"
            : group === "finished"
              ? "Finished goods"
              : "Purchased materials";
  async function save() {
    if (lock.current || !rule) return;
    const request = pending || {
      rule: {
        ...rule,
        groups: {
          ...rule.groups,
          [group]: { fields: draft.fields, separator: draft.separator },
        },
      },
      revision,
      operationId: crypto.randomUUID(),
      group,
    };
    try {
      localStorage.setItem(scope, JSON.stringify(request));
    } catch {
      setError("Could not retain this rule save. Nothing submitted.");
      return;
    }
    lock.current = true;
    setPending(request);
    setBusy(true);
    setError("");
    try {
      const body = await captureJSON("/api/item-naming", request);
      if (!validNamingRule(body.rule) || !Number.isInteger(body.revision))
        throw Error(
          "Rule acknowledgement is invalid. Retry the retained request.",
        );
      localStorage.removeItem(scope);
      setPending(null);
      setRule(body.rule);
      setRevision(Number(body.revision));
      setView("rule");
      setSaved(true);
    } catch (reason) {
      setError((reason as Error).message);
      if (
        [400, 403, 409].includes((reason as { status?: number }).status || 0)
      ) {
        localStorage.removeItem(scope);
        setPending(null);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const change = (fields: NamingField[]) => setDraft({ ...draft, fields });
  return (
    <section className="wf-code-rules">
      <header className="wf-task-header">
        {view === "index" ? (
          <a className="tf-back" href="/more" aria-label="Back to More">
            <img src="/approved/icons/back.svg" alt="" width="20" height="20" />
          </a>
        ) : (
          <button
            aria-label="Back"
            disabled={busy}
            onClick={() => setView(view === "review" ? "edit" : "index")}
          >
            <img src="/approved/icons/back.svg" alt="" width="20" height="20" />
          </button>
        )}
        <div>
          <h1>{title}</h1>
          <small>
            {view === "index"
              ? "Code rules vary by item group."
              : view === "find"
                ? "Current codes and retained aliases"
                : `${group === "finished" ? "Finished goods" : "Purchased materials"} · ${view === "review" ? "draft " : ""}v${revision + (view === "review" ? 1 : 0)}`}
          </small>
        </div>
      </header>
      <div className="wf-code-body">
        {error ? (
          <p role="alert">
            {error}
            <Button
              disabled={Boolean(pending)}
              onClick={() => setReload((value) => value + 1)}
            >
              Reload rules
            </Button>
          </p>
        ) : null}
        {!rule && !error ? <p role="status">Loading rules…</p> : null}
        {pending ? (
          <section className="wf-tax-callout" role="status">
            <strong>Save status not confirmed</strong>
            <p>
              Editing is paused. Check the same rule version before making
              another change.
            </p>
            <Button disabled={busy} onClick={() => void save()}>
              Check / retry original rule
            </Button>
          </section>
        ) : null}
        {view === "index" && rule ? (
          <>
            {(["finished", "material"] as const).map((selected) => (
              <button
                className="wf-code-index-row"
                key={selected}
                onClick={() => open(selected)}
              >
                <strong>
                  {selected === "finished"
                    ? "Finished goods"
                    : "Purchased materials"}{" "}
                  <span>›</span>
                </strong>
                <small>
                  {codeRuleForGroup(rule, selected)
                    .fields.map((field) => names[field])
                    .join(" · ")}
                </small>
              </button>
            ))}
            <button
              className="wf-code-index-row"
              onClick={() => setView("find")}
            >
              <strong>
                Find by code <span>›</span>
              </strong>
              <small>Current codes and retained aliases</small>
            </button>
          </>
        ) : null}
        {view === "rule" && rule ? (
          <>
            {saved ? (
              <p role="status">
                New version saved. Existing codes are unchanged.
              </p>
            ) : null}
            <div className="wf-master-field">
              Code blocks
              <strong>
                {codeRuleForGroup(rule, group)
                  .fields.map((field) => names[field])
                  .join(", ")}
              </strong>
            </div>
            <div className="wf-master-field">
              Separator
              <strong>
                {codeRuleForGroup(rule, group).separator || "None"}
              </strong>
            </div>
            <div className="wf-master-field">
              Example<strong>{example(codeRuleForGroup(rule, group))}</strong>
            </div>
            <section className="wf-tax-callout">
              <strong>New rules apply to future items</strong>
              <p>Existing codes and aliases stay linked to their records.</p>
            </section>
            <Button
              disabled={Boolean(pending)}
              onClick={() => {
                setView("edit");
                setSaved(false);
              }}
            >
              Try a new variant
            </Button>
            {editable ? (
              <Button
                disabled={!supported || Boolean(pending)}
                onClick={() => setView("edit")}
              >
                Edit rule
              </Button>
            ) : (
              <p>Only an owner or admin can change code rules.</p>
            )}
            {!supported ? (
              <p role="status">
                Group-rule saving requires migration 099. Current codes and
                lookup are unchanged.
              </p>
            ) : null}
              {editable?<Link className="wf-master-context-link" href="/more/naming-logic/labels">Supplier, product &amp; colour labels ›</Link>:null}
          </>
        ) : null}
        {(view === "edit" || view === "review") && rule ? (
          <>
            {view === "edit" ? (
              <>
                <p className="wf-master-caption">Code blocks</p>
                {draft.fields.map((field, index) => (
                  <div className="wf-code-part" key={index}>
                    <label className="wf-master-field">
                      Part {index + 1}
                      <select
                        value={field}
                        disabled={Boolean(pending) || !editable}
                        onChange={(event) =>
                          change(
                            draft.fields.map((old, i) =>
                              i === index
                                ? (event.target.value as NamingField)
                                : old,
                            ),
                          )
                        }
                      >
                        {Object.entries(names).map(([key, label]) => (
                          <option
                            key={key}
                            value={key}
                            disabled={
                              draft.fields.includes(key as NamingField) &&
                              key !== field
                            }
                          >
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Button
                      disabled={
                        Boolean(pending) ||
                        !editable ||
                        draft.fields.length === 1
                      }
                      onClick={() =>
                        change(draft.fields.filter((_, i) => i !== index))
                      }
                    >
                      Remove
                    </Button>
                  </div>
                ))}
                {draft.fields.length < 5 ? (
                  <Button
                    disabled={Boolean(pending) || !editable}
                    onClick={() =>
                      change([
                        ...draft.fields,
                        Object.keys(names).find(
                          (field) =>
                            !draft.fields.includes(field as NamingField),
                        ) as NamingField,
                      ])
                    }
                  >
                    Add naming part
                  </Button>
                ) : null}
                <label className="wf-master-field">
                  Separator
                  <input
                    maxLength={8}
                    disabled={Boolean(pending) || !editable}
                    value={draft.separator}
                    onChange={(event) =>
                      setDraft({ ...draft, separator: event.target.value })
                    }
                  />
                </label>
              </>
            ) : (
              <div className="wf-master-field">
                Separator<strong>{draft.separator || "None"}</strong>
              </div>
            )}
            <div className="wf-master-field">
              Preview for a new design<strong>{example(draft)}</strong>
            </div>
            <div className="wf-master-field">
              Saved code stays the same
              <strong>{example(codeRuleForGroup(rule, group))}</strong>
            </div>
            <section className="wf-tax-callout">
              <strong>Applies to new designs</strong>
              <p>
                Saved designs, aliases, and linked records stay as they are.
              </p>
            </section>
            <Button
              variant="primary"
              disabled={!editable || !supported || busy || Boolean(pending)}
              onClick={() =>
                view === "edit" ? setView("review") : void save()
              }
            >
              {busy
                ? "Saving…"
                : view === "edit"
                  ? "Review new format"
                  : "Save rule"}
            </Button>
          </>
        ) : null}
        {view === "find" ? (
          <>
            <SearchInput
              value={code}
              onChange={(value) => {
                setCode(value);
                setOffset(0);
              }}
              placeholder="Enter current or old code"
            />
            {lookupBusy ? <p role="status">Finding exact matches…</p> : null}
            {!lookupBusy && code && !results.length && !error ? (
              <p>No matching codes in this branch.</p>
            ) : null}
            {results.length > 1 ? (
              <section className="wf-tax-callout">
                <strong>Confirm the exact variant</strong>
                <p>Check the colour and size before choosing.</p>
              </section>
            ) : null}
            {results.map((row) => (
              <button
                className="wf-code-index-row"
                key={row.id}
                onClick={() => setProduct(row.id)}
              >
                <strong>
                  {row.title}
                  {row.colour || row.size
                    ? ` · ${[row.colour, row.size].filter(Boolean).join(" / ")}`
                    : ""}
                  <span>›</span>
                </strong>
                <small>
                  {row.code || "Code not set"} ·{" "}
                  {row.alias ? "Retained alias match" : "Current code"}
                </small>
              </button>
            ))}
            {next !== null ? (
              <Button disabled={lookupBusy} onClick={() => setOffset(next)}>
                More matching items
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
      {product ? (
        <ProductionFlow label="Matched item" onClose={() => setProduct("")}>
          <Passport productId={product} onClose={() => setProduct("")} />
        </ProductionFlow>
      ) : null}
    </section>
  );
}
