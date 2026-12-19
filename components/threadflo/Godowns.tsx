"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { useAuth } from "@/lib/auth";
import { useCatalogueProfiles } from "@/lib/smart-capture/use-catalogue-profiles";
import type { LocationStockRow } from "@/lib/threadflo/more-stock";
import {
  GodownMaster,
  type GodownLocation,
  type GodownSave,
} from "./GodownMaster";
import { GodownEditor } from "./GodownEditor";
import { Button, Empty, NewAction, Photo } from "./ui";
import { StockSearch } from "./StockSearch";
import { MoreSelect, MoreSurface } from "./MoreSurface";
type GodownView = "stock" | "directory" | "details";
export function Godowns({ initialLocationId }: { initialLocationId?: string }) {
  const boot = useWorkspaceBootstrap(),
    auth = useAuth(),
    entity = boot.data?.activeEntityId || "";
  return (
    <ScopedGodowns
      key={`${auth.user?.businessId}:${auth.user?.id}:${entity}`}
      entity={entity}
      initialLocationId={initialLocationId}
    />
  );
}
function ScopedGodowns({
  entity,
  initialLocationId,
}: {
  entity: string;
  initialLocationId?: string;
}) {
  const boot = useWorkspaceBootstrap(),
    auth = useAuth(),
    params = useSearchParams(),
    canWrite = ["owner", "admin", "manager"].includes(auth.user?.role || "");
  const [locations, setLocations] = useState<GodownLocation[]>([]),
    [location, setLocation] = useState(
      initialLocationId || params.get("location") || "",
    ),
    [query, setQuery] = useState(params.get("q") || ""),
    [rows, setRows] = useState<LocationStockRow[]>([]),
    [next, setNext] = useState<number | null>(null),
    pageAfter = useRef(new Map<number, string>()),
    [offset, setOffset] = useState(0),
    [mode, setMode] = useState<GodownView>(() => {
      const view = params.get("view");
      return view === "directory" || view === "details" ? view : "stock";
    }),
    [saved, setSaved] = useState<GodownSave | null>(null),
    [verifiedLocation, setVerifiedLocation] = useState(""),
    [adding, setAdding] = useState(false),
    [editing, setEditing] = useState(false),
    [loadingLocations, setLoadingLocations] = useState(true),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [locationError, setLocationError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const ids = useMemo(
      () => Array.from(new Set(rows.flatMap((row) => [row.id, row.family]))),
      [rows],
    ),
    profiles = useCatalogueProfiles(entity, ids),
    photos = new Map(
      profiles.map((profile) => [profile.productId, profile.photoUrl]),
    );
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoadingLocations(true);
    setLocationError("");
    async function load() {
      const all: GodownLocation[] = [];
      let page: number | null = 0;
      while (page !== null && !controller.signal.aborted) {
        const response: Response = await fetch(
            `/api/workspace/locations?${new URLSearchParams({ entity, offset: String(page) })}`,
            { cache: "no-store", signal: controller.signal },
          ),
          body: {
            locations: (GodownLocation & { location_type?: string })[];
            next?: number | null;
            error?: string;
          } = await response.json();
        if (!response.ok) throw Error(body.error || "Godowns unavailable.");
        all.push(
          ...body.locations.filter(
            (row: { location_type?: string }) =>
              !["external_party", "transit"].includes(row.location_type || ""),
          ),
        );
        page = body.next ?? null;
      }
      if (!controller.signal.aborted) {
        setLocations(all);
        setLocation((current) =>
          (current && mode === "details") ||
          all.some((row) => row.id === current)
            ? current
            : all.find(
                (row) =>
                  row.id ===
                  boot.data?.entities.find((branch) => branch.id === entity)
                    ?.default_godown_id,
              )?.id ||
              all[0]?.id ||
              "",
        );
      }
    }
    void load()
      .catch((reason) => {
        if (!controller.signal.aborted) setLocationError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingLocations(false);
      });
    return () => controller.abort();
  }, [entity, attempt, boot.data?.entities, mode]);
  useEffect(() => {
    if (!entity || !location) return;
    const controller = new AbortController();
    setLoading(true);
    setVerifiedLocation("");
    setError("");
    const timer = setTimeout(() => {
      void fetch(
        `/api/workspace/stock?${new URLSearchParams({ entity, location, q: query, offset: String(offset), keyset: "1", ...(offset && pageAfter.current.get(offset) ? { after: pageAfter.current.get(offset)! } : {}) })}`,
        { cache: "no-store", signal: controller.signal },
      )
        .then(async (response) => {
          const body = await response.json();
          if (!response.ok) throw Error(body?.error || "Stock unavailable.");
          if (
            !Array.isArray(body?.rows) ||
            body.rows.some(
              (row: LocationStockRow | null) =>
                !row ||
                typeof row.id !== "string" ||
                typeof row.family !== "string" ||
                !Number.isFinite(row.available),
            )
          )
            throw Error(
              "The stock list could not be verified. Retry to refresh it.",
            );
          if (!controller.signal.aborted) {
            setRows((old) =>
              offset
                ? [
                    ...old,
                    ...body.rows.filter(
                      (row: LocationStockRow) =>
                        !old.some((prior) => prior.id === row.id),
                    ),
                  ]
                : body.rows,
            );
            setVerifiedLocation(!query && offset === 0 ? location : "");
            // Remember the row each next page starts after, so stock that sells
            // out or is archived above the cursor cannot hide a later item.
            if (!offset) pageAfter.current.clear();
            if (body.next != null && body.after) pageAfter.current.set(body.next, body.after);
            setNext(body.next ?? null);
          }
        })
        .catch((reason) => {
          if (!controller.signal.aborted) setError(reason.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [entity, location, query, offset, attempt]);
  function change(value: string, key: "location" | "q") {
    if (key === "location") setLocation(value);
    else setQuery(value);
    setOffset(0);
    setRows([]);
    setNext(null);
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    window.history.replaceState(
      window.history.state,
      "",
      url.pathname + url.search,
    );
  }
  function navigate(view: GodownView, id = location, clearQuery = false) {
    setMode(view);
    setLocation(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("location", id);
    if (view === "stock") url.searchParams.delete("view");
    else url.searchParams.set("view", view);
    if (clearQuery) url.searchParams.delete("q");
    window.history.replaceState(
      window.history.state,
      "",
      url.pathname + url.search,
    );
  }
  const groups = Array.from(new Set(rows.map((row) => row.family))).map(
      (family) => ({
        family,
        rows: rows.filter((row) => row.family === family),
      }),
    ),
    returnPath = `/more/locations?${new URLSearchParams({ location, ...(query ? { q: query } : {}) })}`;
  const editor = (adding || editing) && (
    <GodownEditor
      key={`${entity}:${editing ? location : "new"}`}
      entity={entity}
      id={editing ? location : undefined}
      onClose={() => {
        setAdding(false);
        setEditing(false);
      }}
      onSaved={(row) => {
        setSaved({ location: row, created: adding });
        setLocations((old) => [row, ...old.filter((l) => l.id !== row.id)]);
        navigate(adding ? "directory" : "details", row.id, true);
        setVerifiedLocation("");
        setQuery("");
        setOffset(0);
        setRows([]);
        setNext(null);
        setAttempt((n) => n + 1);
        boot.refresh();
      }}
    />
  );
  if (mode !== "stock")
    return (
      <>
        <GodownMaster
          entity={entity}
          mode={mode}
          saved={saved}
          locations={locations}
          current={locations.find((row) => row.id === location)}
          emptyStock={
            verifiedLocation === saved?.location.id &&
            !rows.length &&
            next === null &&
            !error
          }
          loading={loadingLocations}
          error={locationError}
          retry={() => setAttempt((n) => n + 1)}
          select={(id) => {
            setOffset(0);
            setRows([]);
            setNext(null);
            navigate("details", id);
          }}
          directory={() => {
            setSaved(null);
            navigate("directory");
          }}
          stock={() => navigate("stock")}
          create={canWrite ? () => setAdding(true) : undefined}
          edit={canWrite ? () => setEditing(true) : undefined}
        />
        {editor}
      </>
    );
  return (
    <MoreSurface
      title="Godowns"
      node="2965:38419"
      className="more-stock-register"
      operationalHeader
      action={
        canWrite && entity ? (
          <NewAction onClick={() => setAdding(true)} />
        ) : null
      }
    >
      {boot.error ? (
        <p role="alert">
          {boot.error}
          <Button onClick={boot.retry}>Retry workspace</Button>
        </p>
      ) : null}
      {loadingLocations ? (
        <p role="status">Loading godowns…</p>
      ) : locationError ? (
        <p role="alert">
          {locationError}
          <Button onClick={() => setAttempt((n) => n + 1)}>
            Retry godowns
          </Button>
        </p>
      ) : locations.length ? (
        <>
          <div className="more-location-picker">
            <MoreSelect
              label="Selected godown"
              value={location}
              options={locations.map((row) => ({
                value: row.id,
                label: row.name,
              }))}
              onChange={(value) => change(value, "location")}
            >
              <button
                type="button"
                className="more-text-action"
                onClick={() => {
                  setSaved(null);
                  navigate("details");
                }}
              >
                View godown details
              </button>
            </MoreSelect>
          </div>
          <StockSearch
            value={query}
            onChange={(value) => change(value, "q")}
            placeholder="Search items or code"
          />
          {loading ? <p role="status">Loading location stock…</p> : null}
          {error ? (
            <p role="alert">
              Stock unavailable, not zero. {error}
              <Button onClick={() => setAttempt((n) => n + 1)}>
                Retry stock
              </Button>
            </p>
          ) : null}
          {!error
            ? groups.map((group) => (
                <section key={group.family}>
                  <div className="more-stock-design">
                    <Photo
                      src={
                        photos.get(group.family) || photos.get(group.rows[0].id)
                      }
                    />
                    <span>
                      <h2>{group.rows[0].design}</h2>
                      <small>
                        {[
                          group.rows[0].design_code,
                          `${group.rows.length} ${group.rows.length === 1 ? "variant" : "variants"}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                  </div>
                  {group.rows.map((row) => (
                    <Link
                      className="more-stock-variant"
                      key={row.id}
                      href={`/more/products/${row.id}?return=${encodeURIComponent(returnPath)}`}
                    >
                      <span>
                        <strong>
                          {[row.colour, row.size].filter(Boolean).join(" / ") ||
                            row.title}
                        </strong>
                        <small>{row.code || "Code not set"}</small>
                      </span>
                      <b>
                        {row.available} {row.unit}
                      </b>
                      <span aria-hidden="true">›</span>
                    </Link>
                  ))}
                </section>
              ))
            : null}
          {!loading && !error && !rows.length ? (
            <p className="more-stock-empty">{query ? "No matching items" : "No stock records at this godown"}</p>
          ) : null}
          {next !== null && !error ? (
            <Button disabled={loading} onClick={() => setOffset(next)}>
              Load more items
            </Button>
          ) : null}
        </>
      ) : (
        <Empty title="No godowns yet" />
      )}
      {editor}
    </MoreSurface>
  );
}
