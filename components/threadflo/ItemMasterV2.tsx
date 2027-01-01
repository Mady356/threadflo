"use client";
import {
  InventoryShareActions,
  InventoryShareToolbar,
  useInventoryShareSelection,
} from "@/components/share/InventoryShareSelection";
import { PassportSelectButton } from "@/components/os/BulkActionBar";
import { canShare, canShareWholesalePrice } from "@/lib/share/policy";
import { useStoreRecordRefresh } from "@/lib/use-store-record-refresh";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { Plus, ScanLine, Shirt, ChevronRight } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { useOSAccess } from "@/components/os/useOSAccess";
import { canReadMaster } from "@/lib/threadflo/access";
import { useCatalogueProfiles } from "@/lib/smart-capture/use-catalogue-profiles";
import { captureJSON } from "@/lib/smart-capture/client";
import { Screen, SearchInput, Empty, Button, Alert, ActionLink, DirectoryRecord } from "./ui";
import { ShareCatalogue } from "./checks/ShareCatalogue";
import { SlotLines } from "./agents/slots";
import { gstSetupOn } from "@/lib/tax/item-gst-switch";
import type { CatalogueDirectory } from "@/lib/item-master-contract";
import vocabulary from "@/lib/smart-capture/contracts/clothing-vocabulary.v1.json";
import { label } from "@/lib/passport/shared";
import "@/components/passport/item-master.css";
const SharedPassport = dynamic(
  () => import("@/components/passport/SharedPassport"),
  { loading: () => <p role="status">Loading product…</p> },
);
const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (m) => m.ProductCodeScannerDialog,
  ),
);

export function ItemCatalog() {
  const s = useOSStore(),
    access = useOSAccess(),
    params = useSearchParams();
  const q = params.get("q") || "",
    category = params.get("category") || "",
    selected = params.get("product") || "";
  const minimal = params.get("view") !== "inventory";
  const [data, setData] = useState<CatalogueDirectory | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [offset, setOffset] = useState(0),
    [version, setVersion] = useState(0),
    [scan, setScan] = useState(false),
    pageAfter = useRef(new Map<number, string>());
  const selection = useInventoryShareSelection(s.activeEntityId);
  const [sort, setSort] = useState("directory");
  const visible = [...(data?.rows || [])];
  if (sort === "code")
    visible.sort((a, b) =>
      (a.code || a.title).localeCompare(b.code || b.title, "en", {
        numeric: true,
      }),
    );
  if (sort === "stock")
    visible.sort((a, b) => (b.available ?? -1) - (a.available ?? -1));
  const canSharePhotos = canShare(
    s.activeUser.role as never,
    "product",
    "photos",
  );
  const dialog = useRef<HTMLDialogElement>(null),
    scope = useRef("");
  const ids = useMemo(() => data?.rows.map((r) => r.id) || [], [data]);
  const profiles = useCatalogueProfiles(s.activeEntityId, ids),
    photos = new Map(profiles.map((p) => [p.productId, p.photoUrl]));
  const permitted = canReadMaster(access, "products");
  const [refresh, setRefresh] = useState(0);
  useStoreRecordRefresh(
    Boolean(s.activeEntityId && permitted && !offset && !selected && !scan),
    () => {
      if (!busy) setRefresh((n) => n + 1);
    },
  );
  useEffect(() => {
    const refresh = () => setVersion((v) => v + 1);
    window.addEventListener("catalogue-changed", refresh);
    return () => window.removeEventListener("catalogue-changed", refresh);
  }, []);
  useEffect(() => {
    if (!s.activeEntityId || !permitted) return;
    const key = JSON.stringify([s.activeEntityId, q, category, minimal, version]);
    const changed = scope.current !== key;
    scope.current = key;
    if (changed) {
      setData(null);
      if (offset) {
        setOffset(0);
        return;
      }
    }
    const controller = new AbortController();
    setBusy(true);
    setError("");
    const timer = setTimeout(
      () =>
        void fetch(
          `/api/item-master?${new URLSearchParams({ entity: s.activeEntityId, q, category, offset: String(offset), view: minimal ? "designs" : "inventory", ...(minimal ? { keyset: "1", ...(offset && pageAfter.current.get(offset) ? { after: pageAfter.current.get(offset)! } : {}) } : {}) })}`,
          { cache: "no-store", signal: controller.signal },
        )
          .then(async (r) => {
            const b = await r.json();
            if (!r.ok) throw Error(b.error || "Item Master unavailable");
            return b as CatalogueDirectory;
          })
          .then((next) => {
            if (controller.signal.aborted) return;
            // Keyset: the next page starts after this page's last row, so
            // items added or archived meanwhile cannot hide a later item.
            if (!offset) pageAfter.current.clear();
            if (next.next != null && next.after) pageAfter.current.set(next.next, next.after);
            setData((old) => ({
              ...next,
              rows:
                offset && old
                  ? [
                      ...old.rows,
                      ...next.rows.filter(
                        (r) => !old.rows.some((x) => x.id === r.id),
                      ),
                    ]
                  : next.rows,
            }));
          })
          .catch((e) => {
            if (!controller.signal.aborted) setError(e.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setBusy(false);
          }),
      180,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [s.activeEntityId, q, category, minimal, offset, version, permitted, refresh]);
  useEffect(() => {
    if (selected) dialog.current?.showModal();
    else dialog.current?.close();
  }, [selected]);
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(key, value);
    else next.delete(key);
    // These are local view/filter states, not server route changes. Updating
    // history synchronously prevents a fast open/close from losing a search.
    window.history.replaceState(null, "", `/more/products?${next}`);
  };
  if (!permitted)
    return (
      <Screen title="Item Master" back="/more" detail>
        <Alert title="These records are hidden for your role" />
      </Screen>
    );
  return (
    <div className={`im-directory ${minimal ? "wf-items-master" : ""}`}>
      <Screen
        title={minimal ? "Items" : "Item Master"}
        back="/more"
        detail
        directory={minimal}
        action={
          data?.canCreate && !(minimal && q) ? (
            <ActionLink
              variant="secondary"
              className="tf-new-action"
              href="/more/products/new"
              aria-label="New item"
            >
              + New item
            </ActionLink>
          ) : null
        }
      >
        <div className="im-search" data-searching={minimal && Boolean(q)}>
          <SearchInput
            density={minimal ? "item" : "standard"}
            icon={minimal && q ? <img src="/approved/icons/catalogue-search.svg" alt="" className="wf-item-search-icon" width="11" height="11" /> : undefined}
            value={q}
            onChange={(v) => setParam("q", v)}
            placeholder={
              minimal
                ? "Search design or code"
                : "Search by name, code or category"
            }
          />
          {!minimal ? (
            <button
              aria-label="Scan item barcode"
              onClick={() => setScan(true)}
            >
              <ScanLine size={19} />
            </button>
          ) : null}
        </div>
        {!minimal ? (
          <div className="tf-chips">
            {[
              "",
              ...vocabulary.catalogue_kinds.filter((c) => c !== "unknown"),
            ].map((c) => (
              <button
                className="tf-chip"
                key={c}
                aria-pressed={category === c}
                onClick={() => setParam("category", c)}
              >
                {c ? label(c) : "All"}
              </button>
            ))}
          </div>
        ) : null}
        {minimal && !q ? <SlotLines slot="items" look="sales" params={{ entity: s.activeEntityId }} /> : null}
        {minimal && !q && canShareWholesalePrice(s.activeUser.role as never) ? (
          <ShareCatalogue key={s.activeEntityId} entity={s.activeEntityId} />
        ) : null}
        {minimal && !q && gstSetupOn() && ["owner", "admin", "manager"].includes(access.role) ? (
          <DirectoryRecord name="GST on your items" detail="Confirm it for many items at once" href="/more/products/gst" />
        ) : null}
        {error ? (
          <Alert title="Item Master could not be loaded">
            <p>{error}</p>
            <Button onClick={() => setVersion((v) => v + 1)}>Retry</Button>
          </Alert>
        ) : null}
        {busy && !data ? <p role="status">Loading items…</p> : null}
        {data ? (
          <>
            {!minimal ? (
              <>
                <p className="im-filter-note">
                  {data.branch} · available stock · as of{" "}
                  {new Date(data.at).toLocaleTimeString()}
                </p>
                <label className="im-filter-note">
                  Sort loaded items{" "}
                  <select
                    value={sort}
                    onChange={(event) => setSort(event.target.value)}
                  >
                    <option value="directory">Default</option>
                    <option value="code">Business code</option>
                    <option value="stock">Stock quantity</option>
                  </select>
                </label>
                {canSharePhotos && (
                  <InventoryShareToolbar
                    selection={selection}
                    shown={visible.map((row) => row.id)}
                  />
                )}
              </>
            ) : null}
            {visible.length ? (
              <div className="im-directory-list">
                {visible.map((row) => (
                  <div className="im-select-row" key={row.id}>
                    {!minimal && selection.active && (
                      <PassportSelectButton
                        label={`Select ${row.code || row.title}`}
                        selected={selection.ids.includes(row.id)}
                        onToggle={() => selection.toggleId(row.id)}
                      />
                    )}
                    <button
                      className="im-directory-row"
                      onClick={() => setParam("product", row.id)}
                    >
                      <span className="im-directory-photo">
                        {photos.get(row.id) ? (
                          <img
                            src={photos.get(row.id)!}
                            alt=""
                            loading="lazy"
                          />
                        ) : (
                          minimal ? null : <Shirt size={25} />
                        )}
                      </span>
                      <span>
                        <b>{row.title}</b>
                        <small>{row.code || "Code pending"}</small>
                        {!minimal ? (
                          <small>
                            {label(row.category)} ·{" "}
                            {row.available == null
                              ? "Availability unknown"
                              : `${row.available}${row.unit ? ` ${row.unit}` : ""} available`}
                          </small>
                        ) : null}
                      </span>
                      {minimal ? <img src="/approved/icons/catalogue-chevron.svg" alt="" className="wf-item-chevron" width="6" height="9" /> : <ChevronRight size={17} />}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <Empty
                title={q || category ? "No matching items" : "No items yet"}
              >
                {q || category
                  ? "Try a different name, code or category."
                  : "Create a basic product or let a Purchase generate it."}
                {data.canCreate ? (
                  <Link
                    className="tf-button tf-primary"
                    href="/more/products/new"
                  >
                    Add item
                  </Link>
                ) : null}
              </Empty>
            )}
            {minimal && q ? (
              <Button variant="secondary" className="wf-clear-item-search" onClick={() => setParam("q", "")}>Clear search</Button>
            ) : null}
            {data.next !== null ? (
              <Button disabled={busy} onClick={() => setOffset(data.next!)}>
                {busy ? "Loading…" : "Show more items"}
              </Button>
            ) : null}
            {!minimal ? (
              <p className="im-filter-note">
                Products created or matched in Purchase appear here
                automatically. Codes and labels live inside each product.
              </p>
            ) : null}
          </>
        ) : null}
        {!minimal && canSharePhotos && (
          <InventoryShareActions selection={selection} />
        )}
        {selected ? (
          <dialog
            ref={dialog}
            className="pp-dialog"
            onCancel={(e) => {
              e.preventDefault();
              dialog.current?.dispatchEvent(new Event("passport-close"));
            }}
          >
            <SharedPassport
              presentation="more"
              key={`${s.activeEntityId}:${selected}`}
              productId={selected}
              onClose={() => setParam("product", "")}
            />
          </dialog>
        ) : null}
        {scan ? (
          <Scanner
            open
            onClose={() => setScan(false)}
            onScanValue={async (value) => {
              // Resolve a printed product link locally; never navigate to a
              // scanned origin. The passport still authorises the exact UUID.
              let product = "";
              try {
                const path = new URL(value, window.location.origin).pathname;
                product =
                  path.match(
                    /^\/(?:more\/)?products\/([0-9a-f-]{36})(?:\/passport)?\/?$/i,
                  )?.[1] || "";
              } catch {
                /* Plain barcode text uses directory search. */
              }
              setParam(product ? "product" : "q", product || value);
              return true;
            }}
          />
        ) : null}
      </Screen>
    </div>
  );
}
export function ItemDetail({ id }: { id: string }) {
  const s = useOSStore(),
    router = useRouter();
  // A direct product URL resolves on the server, not from an incomplete store.
  if (/^[0-9a-f-]{36}$/i.test(id))
    return (
      <SharedPassport
        presentation="more"
        key={id}
        productId={id}
        onClose={() =>
          window.history.length > 1
            ? router.back()
            : router.push("/more/products")
        }
      />
    );
  const linked = s.products.filter((p) => p.item_master_id === id);
  return (
    <Screen title="Item Master" back="/more/products" detail>
      {linked.length ? (
        <>
          {linked.map((p) => (
            <Link
              className="tf-button"
              key={p.id}
              href={`/more/products/${p.id}`}
            >
              {p.title} · {p.business_product_code || "Code pending"}
            </Link>
          ))}
        </>
      ) : (
        <Empty title="Local catalogue draft">
          This older local item has no persisted product identity yet. Keep the
          draft; finish matching it through Purchase. No stock or code has been
          created here.
        </Empty>
      )}
    </Screen>
  );
}
export function AddItem() {
  const s = useOSStore(),
    access = useOSAccess(),
    router = useRouter(),
    params = useSearchParams();
  const [name, setName] = useState(""),
    [category, setCategory] = useState(""),
    [unit, setUnit] = useState("pcs"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pending = useRef<Record<string, unknown> | null>(null),
    parent = params.get("parent");
  async function save() {
    setBusy(true);
    setError("");
    try {
      pending.current ||= {
        action: "create",
        entity: s.activeEntityId,
        title: name,
        category,
        unit,
        parent,
        operationId: crypto.randomUUID(),
      };
      const result = await captureJSON("/api/item-master", pending.current);
      pending.current = null;
      window.dispatchEvent(new Event("catalogue-changed"));
      router.replace(`/more/products/${result.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create item");
      if ([400, 403, 404, 409].includes((e as { status?: number }).status || 0))
        pending.current = null;
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="im-directory">
      <Screen
        title={parent ? "Add variant" : "New item"}
        back="/more/products"
        detail
      >
        {!access.functionAccess.includes("item_master_create") ? (
          <Alert title="Your role cannot add items" />
        ) : (
          <form
            className="im-panel im-create"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <div className="im-panel-body">
              <h2>Basic product</h2>
              <p className="im-muted">
                Only the essential catalogue identity is needed here.
              </p>
              <label className="im-field">
                Product name
                <input
                  required
                  maxLength={240}
                  value={name}
                  disabled={busy || Boolean(pending.current)}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="im-field">
                Category
                <select
                  value={category}
                  disabled={busy || Boolean(pending.current)}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  <option value="">Not set</option>
                  {vocabulary.catalogue_kinds.map((c) => (
                    <option key={c} value={c}>
                      {label(c)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="im-field">
                Stock unit
                <input
                  required
                  maxLength={20}
                  value={unit}
                  disabled={busy || Boolean(pending.current)}
                  onChange={(e) => setUnit(e.target.value)}
                />
              </label>
              <p className="im-notice">
                Creates a product with Code pending. No receipt or stock is
                created. Supplier aliases are linked with their supplier through
                Purchase.
              </p>
              {error ? <p role="alert">{error}</p> : null}
              <button
                type="submit"
                className="tf-button tf-primary"
                disabled={busy || !name.trim() || !unit.trim()}
              >
                {busy
                  ? "Saving…"
                  : pending.current
                    ? "Retry same creation"
                    : "Create basic item"}
              </button>
            </div>
          </form>
        )}
      </Screen>
    </div>
  );
}
