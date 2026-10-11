"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { useProduction } from "./production/useProduction";
import { MoveEditor } from "./production/ProductionEditors";
import { WorkflowBrand } from "./WorkflowBrand";
import { Button } from "./ui";
import "./production/production.css";
import "./workflows.css";

export function StockMoveWorkspace() {
  const auth = useAuth(),
    workspace = useWorkspaceBootstrap(),
    params = useSearchParams(),
    router = useRouter();
  const entity = params.get("entity") || workspace.data?.activeEntityId || "",
    product = params.get("product") || "";
  const home = useMemo(() => ({ query: "", filter: "Active", page: 1 }), []);
  const api = useProduction(entity, auth.user?.id || "", home),
    search = api.search;
  const [ready, setReady] = useState(false),
    [notice, setNotice] = useState("");
  const hasData = Boolean(api.data);
  useEffect(() => {
    if (api.recovered) {
      setReady(false);
      setNotice(api.recovered.action === "move" ? "Original stock move confirmed saved." : "Previous operation confirmed saved. Reopen stock movement to start a new transfer.");
    }
  }, [api.recovered]);
  const [initial, setInitial] = useState({ ids: [] as string[], location: "" });
  useEffect(() => {
    if (!entity || !auth.user || !hasData) return;
    let active = true;
    setReady(false);
    void search("stock", {
      mode: "move",
      ...(product ? { product } : {}),
      ...(params.get("location") ? { location: params.get("location")! } : {}),
    })
      .then((result: any) => {
        if (!active) return;
        const rows = result.rows || result.stocks || [];
        const selected = product
          ? rows.filter((s: any) => s.product_id === product)
          : [];
        const locations = Array.from(new Set<string>(selected.map((s: any) => s.location_id)));
        setInitial({
          ids: selected.length === 1 ? [selected[0].id] : [],
          location:
            params.get("location") ||
            (locations.length === 1 ? locations[0] : ""),
        });
        setReady(true);
      })
      .catch((e) => {
        if (active) setNotice(e.message);
      });
    return () => {
      active = false;
    };
  }, [entity, product, params, search, auth.user, hasData]);
  const onSearch = useCallback(
    (q: string, location: string) => {
      void search("stock", {
        q,
        mode: "move",
        ...(location ? { location } : {}),
      }).catch((e) => setNotice(e.message));
    },
    [search],
  );
  return (
    <section className="wf-stock pr-sheet-content">
      <WorkflowBrand entity={entity} disabled={api.busy||api.uncertain} onChange={value=>router.push(`/more/products/stock-move?entity=${encodeURIComponent(value)}`)} />
      <header className="pr-header">
        <Button
          onClick={() =>
            router.push(
              product ? `/more/products/${product}` : "/more/products",
            )
          }
        >
          Back
        </Button>
        <h1>Move stock</h1>
      </header>
      {product ? (
        <p>
          Stock context:{" "}
          {api.data?.products.find((p) => p.id === product)?.title ||
            "Selected product"}
          . Select the exact lot and condition; you can add other items to the
          same transfer.
        </p>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {api.error ? <p role="alert">{api.error}</p> : null}
      {api.uncertain ? (
        <div className="pr-warning">
          <p>
            Save outcome uncertain. Check the original operation before
            submitting again.
          </p>
          <Button onClick={() => void api.check()}>Check save status</Button>
          <Button onClick={async () => {const result=await api.retry();if(result){setReady(false);setNotice(result.action === "move" ? "Original stock move confirmed saved." : "Previous operation confirmed saved. Reopen stock movement to start a new transfer.");}}}>
            Retry identical request
          </Button>
        </div>
      ) : null}
      {api.data && ready && !api.recovered ? (
        <MoveEditor
          key={entity + product}
          data={api.data}
          initialStockIds={initial.ids}
          initialLocation={initial.location}
          onSearch={onSearch}
          disabled={api.busy || api.uncertain}
          cancel={() => router.push("/more/products")}
          record={async (payload) => {
            const result = await api.command({
              id: crypto.randomUUID(),
              operationId: crypto.randomUUID(),
              revision: 0,
              action: "move",
              payload,
            });
            if (result) {
              setNotice(
                "Stock move recorded. Identity, condition and reservations preserved.",
              );
              setReady(false);
              return true;
            }
            return false;
          }}
        />
      ) : (
        <p role="status">
          {notice || "Loading authorised stock and locations…"}
        </p>
      )}
    </section>
  );
}
