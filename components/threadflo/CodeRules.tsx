"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { captureJSON } from "@/lib/smart-capture/client";
import {
  codeRuleForGroup,
  itemBusinessCode,
  validNamingRule,
  type ItemNamingRule,
  type NamingField,
  type GroupCodeRule,
} from "@/lib/threadflo/item-naming";
import { MoreDisclosure, MoreSelect, MoreSurface } from "./MoreSurface";
import { Button, DirectoryRecord, SearchInput, Sheet } from "./ui";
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
type Group = "finished" | "material";
type FormatHistory = Partial<
  Record<
    Group,
    { revision: number; sequence: number; previous: GroupCodeRule | null }
  >
>;
function separatorName(value: string) {
  return (
    separatorChoices.find((option) => option.value === value)?.label || value
  );
}
const separatorChoices = [
  { value: "-", label: "Hyphen ( - )" },
  { value: "/", label: "Slash ( / )" },
  { value: " ", label: "Space" },
  { value: "", label: "None" },
];
function primarySeparators(group: Group, value: string) {
  const values = group === "material" ? ["", "-", "/"] : ["-", "/"];
  const choices = values.map((separator) =>
    separatorChoices.find((choice) => choice.value === separator)!,
  );
  if (!values.includes(value))
    choices.push({
      value,
      label:
        separatorChoices.find((choice) => choice.value === value)?.label ||
        `${value} (saved separator)`,
    });
  return choices;
}
type Save = {
  rule: ItemNamingRule;
  revision: number;
  operationId: string;
  group: Group;
};
type Lookup = {
  id: string;
  title: string;
  code: string;
  colour?: string;
  size?: string;
  alias: boolean;
};
export function CodeRules() {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "",
    scope = `threadflo:code-rules:v1:${auth.user?.businessId}:${auth.user?.id}`;
  return (
    <ScopedCodeRules key={`${scope}:${entity}`} entity={entity} scope={scope} />
  );
}
function ScopedCodeRules({ entity, scope }: { entity: string; scope: string }) {
  const [rule, setRule] = useState<ItemNamingRule | null>(null),
    [revision, setRevision] = useState(0),
    [formatHistory, setFormatHistory] = useState<FormatHistory>({}),
    [editable, setEditable] = useState(false),
    [supported, setSupported] = useState(false),
    [open, setOpen] = useState<Group | "find" | null>(null),
    [editing, setEditing] = useState<Group | null>(null),
    [draft, setDraft] = useState<GroupCodeRule>({
      fields: ["design", "colour", "size"],
      separator: "-",
    }),
    [advanced, setAdvanced] = useState(false),
    [pending, setPending] = useState<Save | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [reload, setReload] = useState(0);
  const [code, setCode] = useState(""),
    [results, setResults] = useState<Lookup[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [lookupBusy, setLookupBusy] = useState(false),
    [lookupError, setLookupError] = useState(""),
    [lookupAttempt, setLookupAttempt] = useState(0),
    [product, setProduct] = useState("");
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    setRule(null);
    setError("");
    try {
      const recovery = JSON.parse(localStorage.getItem(scope) || "null");
      if (recovery?.operationId && validNamingRule(recovery.rule)) {
        setPending(recovery);
        const group: Group =
          recovery.group === "material" ? "material" : "finished";
        setOpen(group);
        setEditing(group);
        setDraft(structuredClone(codeRuleForGroup(recovery.rule, group)));
      }
    } catch {
      setError("Rule recovery storage unavailable.");
    }
    void captureJSON("/api/item-naming")
      .then((body) => {
        if (!live) return;
        if (!validNamingRule(body.rule) || !Number.isInteger(body.revision))
          throw Error("Saved code policy is invalid.");
        setRule(body.rule);
        setRevision(Number(body.revision));
        setFormatHistory((body.formatHistory || {}) as FormatHistory);
        setEditable(Boolean(body.editable));
        setSupported(Boolean(body.groupRules));
      })
      .catch((reason) => {
        if (live) setError(reason.message);
      });
    return () => {
      live = false;
    };
  }, [scope, reload]);
  useEffect(() => {
    if (open !== "find" || !entity || !code.trim()) return;
    const controller = new AbortController();
    setLookupBusy(true);
    setLookupError("");
    const timer = setTimeout(() => {
      void fetch(
        `/api/item-code-lookup?${new URLSearchParams({ entity, code: code.trim(), offset: String(offset) })}`,
        { cache: "no-store", signal: controller.signal },
      )
        .then(async (response) => {
          const body = await response.json();
          if (!response.ok)
            throw Error(body.error || "Code lookup unavailable.");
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
            setNext(body.next ?? null);
          }
        })
        .catch((reason) => {
          if (!controller.signal.aborted) setLookupError(reason.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLookupBusy(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, entity, code, offset, lookupAttempt]);
  // Illustrative inputs for the current and proposed formats. They never issue a SKU.
  const example = (format: GroupCodeRule, group: Group, offset = 0) => {
    if (!rule) return "";
    const sequence = Math.max(
      1,
      (formatHistory[group]?.sequence || 1) + offset,
    );
    return itemBusinessCode(
      { ...rule, ...format },
      {
        who: "Supplier",
        product: group === "material" ? "Cloth" : "Kurta",
        design:
          group === "material"
            ? "CL-" + String(sequence).padStart(2, "0")
            : "CK" + (17 + sequence),
        colour: "NV",
        size: sequence % 2 ? "M" : "L",
      },
    );
  };
  function search(value: string) {
    setCode(value);
    setOffset(0);
    setResults([]);
    setNext(null);
    setLookupError("");
    if (!value.trim()) setLookupBusy(false);
  }
  function toggle(selected: Group | "find") {
    if (busy || pending || editing) return;
    setOpen(open === selected ? null : selected);
    setNotice("");
  }
  function edit(group: Group) {
    if (!rule || !editable || !supported || pending) return;
    setDraft(structuredClone(codeRuleForGroup(rule, group)));
    setEditing(group);
    setNotice("");
    setError("");
  }
  const proposed =
    rule && editing
      ? { ...rule, groups: { ...rule.groups, [editing]: draft } }
      : null;
  const changed = Boolean(
    rule &&
    editing &&
    JSON.stringify(codeRuleForGroup(rule, editing)) !== JSON.stringify(draft),
  );
  const valid = Boolean(proposed && validNamingRule(proposed));
  async function save() {
    if (
      lock.current ||
      !rule ||
      (!pending && (!editing || !changed || !valid || !editable))
    )
      return;
    const request: Save = pending || {
      rule: proposed!,
      revision,
      operationId: crypto.randomUUID(),
      group: editing!,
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
      setReload((value) => value + 1);
      setEditing(null);
      setNotice(
        "New format saved. Old codes and barcodes keep working.",
      );
    } catch (reason) {
      setError((reason as Error).message);
      if ([400, 409].includes((reason as { status?: number }).status || 0)) {
        localStorage.removeItem(scope);
        setPending(null);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <MoreSurface
      className="more-settings-task more-code-settings"
      title="Codes & names"
      back="/more/settings"
      node={editing ? "2965:39053" : "2965:38886"}
      action={
        editing ? (
          <Button
            disabled={busy || Boolean(pending)}
            onClick={() => {
              setEditing(null);
              setError("");
            }}
          >
            Cancel
          </Button>
        ) : null
      }
    >
      {error ? (
        <div role="alert">
          <p>{error}</p>
          <Button
            disabled={Boolean(pending) || busy}
            onClick={() => {
              setEditing(null);
              setReload((n) => n + 1);
            }}
          >
            Reload rules
          </Button>
        </div>
      ) : null}
      {!rule && !error ? <p role="status">Loading rules…</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {pending ? (
        <div role="status">
          <p>
            Save not confirmed. Check or retry the retained request before
            editing.
          </p>
          <Button disabled={busy} onClick={() => void save()}>
            Check / retry original rule
          </Button>
        </div>
      ) : null}
      {rule
        ? (["finished", "material"] as const).map((group) => {
            const format = codeRuleForGroup(rule, group),
              active = editing === group;
            return (
              <MoreDisclosure
                key={group}
                title={
                  group === "finished"
                    ? "Finished goods"
                    : "Purchased materials"
                }
                description={`${example(format, group)} · ${formatHistory[group] ? "v" + formatHistory[group]!.revision : revision ? "Policy v" + revision : "Default"}`}
                open={open === group}
                onToggle={() => toggle(group)}
                disabled={
                  busy ||
                  Boolean(pending) ||
                  Boolean(editing && editing !== group)
                }
              >
                {active ? (
                  <>
                    <h2 className="more-code-editor-title">
                      {group === "finished" ? "Finished goods" : "Purchased materials"} · new format
                    </h2>
                    <>
                        <fieldset
                          className="more-form"
                          disabled={busy || Boolean(pending)}
                        >
                          {draft.fields.map((field, index) => (
                            <label key={index}>
                              <span>Part {index + 1}</span>
                              <select
                                aria-label={`Part ${index + 1}`}
                                value={field}
                                onChange={(event) => {
                                  const selected = event.target.value;
                                  if (selected === "advanced") {
                                    setAdvanced(true);
                                    return;
                                  }
                                  setDraft({
                                    ...draft,
                                    fields: draft.fields.map((old, i) =>
                                      i === index ? selected as NamingField : old,
                                    ),
                                  });
                                }}
                              >
                                {Object.entries(names).map(([key, label]) => (
                                  <option
                                    key={key}
                                    value={key}
                                    disabled={
                                      draft.fields.includes(
                                        key as NamingField,
                                      ) && key !== field
                                    }
                                  >
                                    {label}
                                  </option>
                                ))}
                                <option value="advanced">Advanced configuration…</option>
                              </select>
                            </label>
                          ))}
                          <div className="more-settings-choice">
                            <MoreSelect
                              fieldLabel="Separator"
                              label="Separator"
                              value={draft.separator}
                              disabled={busy || Boolean(pending)}
                              options={primarySeparators(
                                group,
                                draft.separator,
                              )}
                              onChange={(value) =>
                                setDraft({ ...draft, separator: value })
                              }
                            />
                          </div>
                        </fieldset>
                        <div className="more-fact">
                          <span>New codes will look like</span>
                          <strong>{example(draft, group, 1)}</strong>
                        </div>
                        <p className="more-caption">
                          Old codes and barcodes keep working.
                        </p>
                        <Button
                          variant="primary"
                          disabled={
                            !changed || !valid || busy || Boolean(pending)
                          }
                          onClick={() => void save()}
                        >
                          Save new format
                        </Button>
                      </>
                  </>
                ) : (
                  <>
                    <div
                      className={
                        format.fields.length > 1
                          ? "more-code-blocks"
                          : "more-fact"
                      }
                    >
                      <span>Code is made of</span>
                      <strong>
                        {format.fields.map((field) => names[field]).join(" · ")}
                      </strong>
                    </div>
                    <div className="more-fact">
                      <span>Separator</span>
                      <strong>{separatorName(format.separator)}</strong>
                    </div>
                    <div className="more-fact">
                      <span>Example</span>
                      <strong>{example(format, group)}</strong>
                    </div>
                    {formatHistory[group]?.previous && (
                      <div className="more-fact">
                        <span>Earlier format example</span>
                        <strong>
                          {example(formatHistory[group]!.previous!, group, -1)}
                        </strong>
                      </div>
                    )}
                    <p className="more-caption">
                      A new format is used for new items only.
                    </p>
                    {editable ? (
                      <Button
                        className="more-code-edit-rule"
                        disabled={
                          !supported || Boolean(pending) || Boolean(editing)
                        }
                        onClick={() => edit(group)}
                      >
                        Change format
                      </Button>
                    ) : (
                      <p className="more-caption">
                        Only an owner or admin can change these rules.
                      </p>
                    )}
                    {!supported ? (
                      <p role="status">
                        Group-rule saving is unavailable until migration 099 is
                        applied.
                      </p>
                    ) : null}
                  </>
                )}
              </MoreDisclosure>
            );
          })
        : null}
      {rule ? (
        <MoreDisclosure
          title="Find by code"
          description="Search a current or old code"
          open={open === "find"}
          disabled={busy || Boolean(pending) || Boolean(editing)}
          onToggle={() => toggle("find")}
        >
          <div className="more-code-search">
            <SearchInput
              value={code}
              onChange={search}
              iconSrc="/approved/icons/people-search.svg"
              label="Enter current or old code"
              placeholder="Enter current or old code"
            />
            <button
              type="button"
              aria-label="Clear code search"
              onClick={() => search("")}
            >
              <img
                src="/approved/icons/advance-clear.svg"
                width="44"
                height="44"
                alt=""
              />
            </button>
          </div>
          {!code && (
            <p className="more-caption">
              Type a current or old item code.
            </p>
          )}
          {lookupError ? (
            <p role="alert">
              {lookupError}
              <Button onClick={() => setLookupAttempt((n) => n + 1)}>
                Retry lookup
              </Button>
            </p>
          ) : null}
          {lookupBusy ? <p role="status">Finding exact matches…</p> : null}
          {results.length > 1 ? (
            <p className="more-code-match-count">
              {results.length}
              {next !== null ? "+" : ""} matches · confirm the exact colour and
              size
            </p>
          ) : null}
          {results.map((row) => {
            const variant = [row.colour, row.size].filter(Boolean).join(" / ");
            return (
              <DirectoryRecord
                key={row.id}
                name={variant && !row.title.endsWith(variant) ? row.title + " · " + variant : row.title}
                detail={row.code + " · " + (row.alias ? "Old code" : "Current code")}
                onClick={() => setProduct(row.id)}
              />
            );
          })}
          {code.trim() && !lookupBusy && !lookupError && !results.length ? (
            <p>No exact matches.</p>
          ) : null}
          {next !== null ? (
            <Button disabled={lookupBusy} onClick={() => setOffset(next)}>
              Load more exact matches
            </Button>
          ) : null}
        </MoreDisclosure>
      ) : null}
      <p className="more-caption">
        A new format is used for new items only. Old codes and barcodes keep
        working.
      </p>
      {product ? (
        <Passport
          key={product}
          presentation="more"
          productId={product}
          onClose={() => setProduct("")}
        />
      ) : null}
      {editing && advanced ? (
        <Sheet title="Advanced configuration" onClose={() => setAdvanced(false)}>
          <fieldset className="more-form" disabled={busy || Boolean(pending)}>
            {draft.fields.map((_, index) => (
              <Button
                key={index}
                disabled={draft.fields.length === 1}
                onClick={() =>
                  setDraft({
                    ...draft,
                    fields: draft.fields.filter((_, i) => i !== index),
                  })
                }
              >
                Remove part {index + 1}
              </Button>
            ))}
            {draft.fields.length < 5 ? (
              <Button
                onClick={() => {
                  const field = (Object.keys(names) as NamingField[]).find(
                    (value) => !draft.fields.includes(value),
                  );
                  if (field)
                    setDraft({
                      ...draft,
                      fields: [...draft.fields, field],
                    });
                }}
              >
                Add naming part
              </Button>
            ) : null}
            <label>
              <span>Other separator</span>
              <select
                value={draft.separator}
                onChange={(event) =>
                  setDraft({ ...draft, separator: event.target.value })
                }
              >
                {!separatorChoices.some(
                  (choice) => choice.value === draft.separator,
                ) ? (
                  <option value={draft.separator}>
                    {draft.separator} (saved separator)
                  </option>
                ) : null}
                {separatorChoices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Custom separator</span>
              <input
                maxLength={8}
                value={draft.separator}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    separator: event.target.value,
                  })
                }
              />
            </label>
          </fieldset>
          <Button onClick={() => setAdvanced(false)}>Done</Button>
        </Sheet>
      ) : null}
    </MoreSurface>
  );
}
