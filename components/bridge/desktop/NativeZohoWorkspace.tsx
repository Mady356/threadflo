import { useEffect, useRef, useState } from "react";
import { ZohoScreen, type ZohoScreenModel } from "./ZohoScreen";
import {
  discoveryResources,
  discoverMappings,
  groups,
  type ActivityRow,
  type Decision,
  type DiscoveryData,
  type DiscoveryRecord,
  type ReviewGroup,
  type ZohoReviewSession,
} from "../../../lib/bridge/zoho/discovery";
import { ZOHO_REGIONS } from "../../../lib/integrations/accounting/providers/zoho-books/config";

type View =
  | "organization"
  | "home"
  | "reading"
  | "review"
  | "groups"
  | "group"
  | "choose"
  | "ready"
  | "failed"
  | "activity"
  | "issue"
  | "disconnect";
type Action = NonNullable<ZohoScreenModel["actions"]>[number];
const text = (line: string) => <p className="bd-muted">{line}</p>;
const titleCase = (s: string) =>
  s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
const errorText = (e: unknown) =>
  e instanceof Error
    ? e.message
    : "Check your connection to Zoho Books and try again.";
export function NativeZohoWorkspace({
  initial,
  back,
  request,
  browserUrl,
}: {
  initial: ZohoReviewSession;
  back: () => void;
  request: (operation: string, payload: string) => Promise<unknown>;
  browserUrl: string;
}) {
  const [session, setSession] = useState(initial),
    [view, setView] = useState<View>(
      initial.confirmed ? "home" : "organization",
    );
  const [decisions, setDecisions] = useState<Decision[]>([]),
    [group, setGroup] = useState<ReviewGroup>(groups[0]);
  const [focus, setFocus] = useState(""),
    [choice, setChoice] = useState(""),
    [search, setSearch] = useState(""),
    [from, setFrom] = useState<View>("review");
  const [jobs, setJobs] = useState<ActivityRow[]>([]),
    [next, setNext] = useState<number | null>(null),
    [job, setJob] = useState<ActivityRow | null>(null);
  const [limit, setLimit] = useState(50);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState(initial.organizationId || "");
  const mounted = useRef(true),
    serial = useRef(0),
    writeLock = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      serial.current++;
    };
  }, []);
  const call = <T,>(
    operation: string,
    payload: Record<string, unknown> = {},
    s = session,
  ) =>
    request(
      operation,
      JSON.stringify({ grant: s.grant, revision: s.revision, ...payload }),
    ) as Promise<T>;
  const go = (v: View) => {
    serial.current++;
    setError("");
    setView(v);
    setSearch("");
    setLimit(50);
  };
  const note = (message: string) => text(message);
  const run = async (operation: () => Promise<void>) => {
    if (writeLock.current) return;
    writeLock.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (e) {
      if (mounted.current) setError(errorText(e));
    } finally {
      writeLock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  async function read() {
    go("reading");
    const id = serial.current;
    try {
      const fresh = (await request(
        "session",
        "{}",
      )) as ZohoReviewSession | null;
      if (!fresh || fresh.grant !== session.grant)
        throw Error(
          "Device access changed. Reopen the original connection in Threadflo.",
        );
      if (id !== serial.current) return;
      setSession(fresh);
      const data = {} as DiscoveryData;
      for (const resource of discoveryResources) {
        data[resource] = [];
        const seen = new Set<string>();
        let page: number | null = 0;
        do {
          const result: { rows: DiscoveryRecord[]; next: number | null } =
            await call("page", { resource, page }, fresh);
          if (id !== serial.current) return;
          for (const row of result.rows) {
            const identity = (row.type || "") + ":" + row.id;
            if (seen.has(identity))
              throw Error(
                "The record list changed during discovery. Try again.",
              );
            seen.add(identity);
            data[resource].push(row);
          }
          if (result.next !== null && result.next !== page + 1)
            throw Error("Incomplete accounting record page.");
          page = result.next;
        } while (page !== null);
      }
      setDecisions(discoverMappings(data));
      go("review");
    } catch (e) {
      if (id === serial.current) {
        go("failed");
        setError(errorText(e));
      }
    }
  }
  const unresolved = decisions.filter((d) => !d.remoteId);
  const current = decisions.find((d) => d.id === focus);
  const orgDetail = [
    Object.values(ZOHO_REGIONS).find((r) => r.api === session.region)?.name,
    session.currency,
  ]
    .filter(Boolean)
    .join(" · ");
  const orgName = session.organization || session.organizationId;
  function choose(d: Decision, previous: View) {
    setFocus(d.id);
    setFrom(previous);
    go("choose");
    setChoice(d.remoteId || "");
  }
  async function approve() {
    if (unresolved.length) return;
    let s = session;
    for (const d of decisions.filter((d) => d.remoteId !== d.saved)) {
      const mapping = d.kind === "account" || d.kind === "tax";
      s = await call<ZohoReviewSession>(
        mapping ? "mapping" : "link",
        {
          confirm: true,
          kind: d.kind,
          remoteId: d.remoteId,
          ...(mapping ? { key: d.key } : { localId: d.key }),
        },
        s,
      );
      if (!mounted.current) return;
      setSession(s);
      setDecisions((previous) =>
        previous.map((x) => (x.id === d.id ? { ...x, saved: d.remoteId } : x)),
      );
    }
    if (!s.reviewed || job?.needsMappingReview)
      s = await call<ZohoReviewSession>(
        "configure",
        { enabled: s.enabled, confirm: true },
        s,
      );
    if (mounted.current) {
      setSession(s);
      go(s.enabled ? "home" : "ready");
    }
  }
  async function activity(page = 0) {
    const result = await call<{ rows: ActivityRow[]; next: number | null }>(
      "activity",
      { page },
    );
    if (!mounted.current) return;
    setJobs((previous) =>
      page
        ? [
            ...new Map(
              [...previous, ...result.rows].map((j) => [j.id, j]),
            ).values(),
          ]
        : result.rows,
    );
    setNext(result.next);
    go("activity");
  }
  const primary = (label: string, activate?: () => void): Action => ({
    label,
    activate: busy ? undefined : activate,
    role: "primary",
  });
  const secondary = (label: string, activate: () => void): Action => ({
    label,
    activate: busy ? undefined : activate,
  });
  const later = secondary("Finish later", () => go("home"));
  const link = (
    <a
      href={browserUrl}
      target="_blank"
      rel="noreferrer"
      className="br-btn bd-action secondary"
    >
      Open Threadflo settings
    </a>
  );
  const viewMappings = {
    title: "Suggested mappings",
    detail: "Accounts, taxes, customers, suppliers and items",
    status: "View all",
    choose: () => go("groups"),
  };
  let model: ZohoScreenModel,
    previous: undefined | (() => void) = () => go("home");
  switch (view) {
    case "organization":
      previous = back;
      model = {
        title: "Select organization",
        text: [
          "Choose the Zoho Books organization for this Threadflo workspace.",
        ],
        rows: session.organizations.map((org) => ({
          id: org.id,
          title: org.name || org.id,
          detail: [
            Object.values(ZOHO_REGIONS).find((r) => r.api === session.region)
              ?.name,
            org.currency,
          ]
            .filter(Boolean)
            .join(" · "),
          status: selected === org.id ? "Selected" : "Select ›",
          pressed: selected === org.id,
          choose: () => setSelected(org.id),
        })),
        actions: [
          primary(
            "Continue",
            selected
              ? () =>
                  run(async () => {
                    const s = await call<ZohoReviewSession>("select", {
                      organization: selected,
                      confirm: true,
                    });
                    setSession(s);
                    go("home");
                  })
              : undefined,
          ),
        ],
      };
      break;
    case "home":
      previous = back;
      model = session.enabled
        ? {
            title: "Zoho Books",
            rows: [
              { title: "Connection", detail: orgName, status: "Connected" },
              {
                title: "Accounting sync",
                detail: "New transactions",
                status: "Active",
              },
              {
                title: "Accounting setup",
                detail: "Approved accounts, taxes and record links",
                status: "Manage",
                choose: read,
              },
              {
                title: "Sync activity",
                detail: "Recent accounting jobs in Threadflo",
                status: "View",
                choose: () => run(() => activity()),
              },
            ],
            actions: [
              secondary("Pause sync", () =>
                run(async () => {
                  const s = await call<ZohoReviewSession>("configure", {
                    enabled: false,
                    confirm: true,
                  });
                  setSession(s);
                }),
              ),
              {
                label: "Disconnect",
                role: "contextual",
                activate: () => go("disconnect"),
              },
            ],
          }
        : {
            title: "Zoho Books",
            rows: [
              { title: "Status", status: "Connected" },
              {
                title: "Organization",
                detail: [orgName, orgDetail].filter(Boolean).join(" · "),
                status: "Selected",
              },
              {
                title: "Account mapping",
                detail: "Review before enabling sync",
                status: "Review",
                choose: read,
              },
              ...(session.reviewed
                ? [
                    {
                      title: "Accounting sync",
                      status: "Paused",
                      detail: "Review before resuming",
                      choose: () => go("ready"),
                    },
                    {
                      title: "Sync activity",
                      status: "View",
                      choose: () => run(() => activity()),
                    },
                  ]
                : []),
            ],
          };
      break;
    case "reading":
      previous = () => go("home");
      model = {
        title: "Preparing accounting setup",
        heading: "Reading Zoho Books records…",
        text: [
          "Finding existing accounts, tax groups, customers, suppliers and items.",
          "Nothing is being written to your accounting system.",
        ],
        actions: [
          { label: "Cancel", role: "contextual", activate: () => go("home") },
        ],
      };
      break;
    case "failed":
      model = {
        title: "Could not read accounting setup",
        heading: "Could not load existing records",
        text: [
          "Check your connection to Zoho Books and try again.",
          session.enabled
            ? "Existing synchronization settings are unchanged."
            : "Synchronization remains off until required mappings are reviewed.",
        ],
        actions: [primary("Try again", read), later],
      };
      break;
    case "review":
      model = {
        title: "Review accounting setup",
        ...(unresolved.length
          ? {
              intro: [
                "Threadflo found suggested matches. " +
                  unresolved.length +
                  " " +
                  (unresolved.length === 1
                    ? "decision needs"
                    : "decisions need") +
                  " your attention.",
              ],
              heading: "Needs attention · " + unresolved.length,
            }
          : {
              heading: "All required matches found",
              text: [
                "No decisions need your attention. Review the proposed matches before enabling sync.",
              ],
            }),
        rows: [
          ...unresolved.slice(0, limit).map((d) => ({
            id: d.id,
            title:
              (d.kind === "supplier"
                ? "Supplier · "
                : d.kind === "customer"
                  ? "Customer · "
                  : "") + d.name,
            detail: d.candidates.length
              ? d.candidates.length +
                " possible existing " +
                (d.kind === "supplier"
                  ? "vendor records"
                  : d.kind === "account"
                    ? "accounts"
                    : "records")
              : "No eligible existing match",
            status: "Choose",
            choose: () => choose(d, "review"),
          })),
        ],
        trailingRows: [viewMappings],
        actions: [
          ...(unresolved.length > limit
            ? [secondary("Show more decisions", () => setLimit(limit + 50))]
            : []),
          primary(
            "Review & continue",
            unresolved.length ? undefined : () => go("groups"),
          ),
          later,
        ],
      };
      break;
    case "groups":
      previous = () => go("review");
      model = {
        title: "Review all mappings",
        text: [
          "Confirm these destinations and existing record links before continuing.",
        ],
        rows: groups.map((g) => ({
          title: g,
          detail:
            g === groups[0]
              ? decisions
                  .filter((d) => d.group === g)
                  .map(
                    (d) =>
                      d.candidates.find((c) => c.id === d.remoteId)?.name ||
                      d.name,
                  )
                  .join(" · ")
              : g === groups[1]
                ? "Existing Zoho tax IDs"
                : g === groups[2]
                  ? "Existing Zoho contact IDs"
                  : "Existing Zoho item IDs",
          status: "Review",
          choose: () => {
            setGroup(g);
            go("group");
          },
        })),
        footer: note("Expand any group to inspect or change each exact match."),
        actions: [
          primary(
            "Approve mappings",
            unresolved.length ? undefined : () => run(approve),
          ),
          later,
        ],
      };
      break;
    case "group": {
      const entries = decisions.filter(
        (d) =>
          d.group === group &&
          d.name.toLowerCase().includes(search.toLowerCase()),
      );
      previous = () => go("groups");
      model = {
        title: group,
        text: [
          group === "Items"
            ? "Review existing Zoho items matched to Threadflo records."
            : "Review existing records matched to Threadflo.",
        ],
        search: {
          label: group === "Items" ? "Search items" : "Search records",
          value: search,
          change: setSearch,
        },
        rows: entries.slice(0, limit).map((d) => {
          const remote = d.candidates.find((c) => c.id === d.remoteId);
          return {
            id: d.id,
            title: d.name,
            detail: remote
              ? "Zoho: " +
                remote.name +
                (remote.code ? " · " + remote.code : "")
              : "No existing match selected",
            status: d.saved && d.kind === "item" ? "View" : "Change",
            choose: () => choose(d, "group"),
          };
        }),
        footer: note(
          group === "Items"
            ? "Unmatched items must be resolved before affected records are posted."
            : "Choose a record to inspect its exact destination.",
        ),
        actions: [
          ...(entries.length > limit
            ? [secondary("Show more records", () => setLimit(limit + 50))]
            : []),
          primary("Done", () => go("groups")),
        ],
      };
      break;
    }
    case "choose": {
      previous = () => go(from);
      const d = current!,
        isMaster = ["item", "supplier", "customer"].includes(d.kind);
      const taken = new Set(
        isMaster
          ? decisions
              .filter((x) => x.id !== d.id && x.kind === d.kind)
              .map((x) => x.remoteId)
          : [],
      );
      const candidates = d.candidates.filter((c) => !taken.has(c.id));
      const filtered = candidates.filter((c) =>
        [c.name, c.detail, c.code, c.id]
          .join(" ")
          .toLowerCase()
          .includes(search.toLowerCase()),
      );
      const chosen = candidates.find((c) => c.id === choice);
      const field =
        d.kind === "account"
          ? "accounts"
          : d.kind === "supplier"
            ? "vendors"
            : d.kind === "item"
              ? "items"
              : "records";
      model = {
        title:
          "Choose " + (d.kind === "account" ? d.name.toLowerCase() : d.kind),
        heading: isMaster ? d.name : undefined,
        text: [
          d.kind === "account" && d.key === "sales"
            ? "Which existing Zoho account should receive sales from Threadflo?"
            : d.kind === "supplier"
              ? "Choose the existing Zoho vendor that matches this supplier."
              : "Choose the matching existing Zoho record.",
        ],
        search: { label: "Search " + field, value: search, change: setSearch },
        rows: filtered.slice(0, limit).map((c) => ({
          id: c.id,
          title: c.name,
          detail: c.detail || c.code || "Zoho ID " + c.id,
          status: choice === c.id ? "Selected" : "Select ›",
          pressed: choice === c.id,
          choose: () => setChoice(c.id),
        })),
        footer: isMaster
          ? note(
              d.saved
                ? "This original record link is preserved. Reconcile changes in Threadflo."
                : d.kind === "supplier"
                  ? "If neither matches, leave unresolved. No duplicate vendor is created."
                  : "Only existing Zoho records can be selected.",
            )
          : undefined,
        actions: [
          ...(filtered.length > limit
            ? [secondary("Show more records", () => setLimit(limit + 50))]
            : []),
          primary(
            "Confirm selection",
            chosen
              ? () => {
                  setDecisions((ds) =>
                    ds.map((x) =>
                      x.id === d.id ? { ...x, remoteId: chosen.id } : x,
                    ),
                  );
                  go(from);
                }
              : undefined,
          ),
          ...(isMaster ? [secondary("Resolve later", () => go(from))] : []),
        ],
      };
      break;
    }
    case "ready":
      model = {
        title: "Review synchronization",
        rows: [
          {
            title: "Organization",
            detail: [orgName, orgDetail].filter(Boolean).join(" · "),
            status: "Selected",
          },
          {
            title: "Accounting setup",
            detail: "All required mappings reviewed and approved",
            status: "Review",
            choose: read,
          },
          { title: "Connection", detail: "Cloud accounting", status: "Ready" },
        ],
        footer: (
          <>
            {note(
              "New supported Threadflo transactions will be sent to this organization.",
            )}
            {note("Zoho synchronization can continue when Bridge is closed.")}
          </>
        ),
        actions: [
          primary("Enable sync", () =>
            run(async () => {
              const s = await call<ZohoReviewSession>("configure", {
                enabled: true,
                confirm: true,
              });
              setSession(s);
              go("home");
            }),
          ),
          secondary("Review mappings", read),
        ],
      };
      break;
    case "activity":
      model = {
        title: "Sync activity",
        rows: jobs.map((j) => ({
          id: j.id,
          title: titleCase(j.kind) + " · " + j.reference,
          detail: new Date(j.created).toLocaleString(undefined, {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          }),
          status:
            j.status === "completed"
              ? "Synced"
              : ["uncertain", "blocked"].includes(j.status)
                ? "Review"
                : titleCase(j.status),
          choose: ["uncertain", "blocked"].includes(j.status)
            ? () => {
                setJob(j);
                go("issue");
              }
            : undefined,
        })),
        text: jobs.length ? undefined : ["No synchronization activity yet."],
        footer: note(
          "Records with errors remain in the activity list until resolved.",
        ),
        actions:
          next === null
            ? undefined
            : [secondary("Load more", () => run(() => activity(next)))],
      };
      break;
    case "issue":
      previous = () => go("activity");
      model = {
        title: "Review sync issue",
        heading: titleCase(job!.kind) + " · " + job!.reference,
        rows: [
          {
            title: "Status",
            detail: job!.error || titleCase(job!.status),
            status: "Needs attention",
          },
          { title: "Destination", detail: orgName, status: "Zoho Books" },
        ],
        footer: note(
          job!.status === "uncertain"
            ? "Recheck the original transaction in Zoho before retrying. An uncertain write is never submitted again."
            : "Correct the mapping and retry the same transaction. Do not create a duplicate.",
        ),
        actions: [
          primary("Review mapping", read),
          primary(
            job!.status === "uncertain"
              ? "Recheck original transaction"
              : "Retry sync",
            job!.needsMappingReview
              ? undefined
              : () =>
                  run(async () => {
                    const s = await call<ZohoReviewSession>("retry", {
                      jobId: job!.id,
                      confirm: true,
                    });
                    setSession(s);
                    await activity();
                  }),
          ),
        ],
      };
      break;
    case "disconnect":
      model = {
        title: "Disconnect Zoho Books",
        heading: "Disconnect " + orgName + "?",
        text: [
          "New synchronization will stop. Existing accounting records remain in Zoho Books.",
        ],
        footer: (
          <>
            {note(
              "Resolve pending sync jobs before disconnecting. Confirm in Threadflo settings.",
            )}
            {link}
          </>
        ),
        actions: [secondary("Cancel", () => go("home"))],
      };
      break;
  }
  if (view === "review" && !unresolved.length) model.rows = undefined;
  if (error && view === "failed")
    model.afterActions = (
      <details>
        <summary>Error details</summary>
        <p role="alert">{error}</p>
      </details>
    );
  else if (error)
    model.footer = (
      <>
        {model.footer}
        <p role="alert">{error}</p>
        {view === "failed" ? null : link}
      </>
    );
  return <ZohoScreen native model={model} back={busy ? undefined : previous} />;
}
