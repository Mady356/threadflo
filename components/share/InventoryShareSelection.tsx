"use client";

import { useEffect, useState } from "react";
import { BulkActionBar, PassportSelectionToolbar } from "@/components/os/BulkActionBar";
import { PRODUCT_SHARE_LIMIT } from "@/lib/share/product-photos";
import { ProductShareSheet } from "./ProductShareSheet";

export function useInventoryShareSelection(scope: string) {
  const [active, setActive] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [sharing, setSharing] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const clear = () => { setActive(false); setIds([]); };
  useEffect(() => { clear(); setSharing([]); setNote(""); }, [scope]);
  return {
    active, ids, sharing, note, clear,
    toggle: () => active ? clear() : setActive(true),
    toggleId: (id: string) => setIds(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]),
    selectShown: (shown: string[]) => setIds(current => [...new Set([...current, ...shown])]),
    share: () => setSharing([...ids]),
    close: () => setSharing([]),
    setNote,
  };
}

export function InventoryShareToolbar({ selection, shown }: { selection: ReturnType<typeof useInventoryShareSelection>; shown: string[] }) {
  return <PassportSelectionToolbar active={selection.active} selectedCount={selection.ids.length} totalCount={shown.length}
    onToggle={selection.toggle} onClear={selection.clear} onSelectAll={() => selection.selectShown(shown)} label="Select products" />;
}

export function InventoryShareActions({ selection }: { selection: ReturnType<typeof useInventoryShareSelection> }) {
  return <>
    <BulkActionBar aboveNavigation count={selection.ids.length} onClear={selection.clear} actions={[{
      label: "Share selected", onClick: selection.share, disabled: selection.ids.length > PRODUCT_SHARE_LIMIT,
      disabledReason: selection.ids.length > PRODUCT_SHARE_LIMIT ? `Choose up to ${PRODUCT_SHARE_LIMIT} products per share.` : undefined,
    }]} />
    {selection.sharing.length > 0 && <ProductShareSheet ids={selection.sharing} onClose={selection.close} onDone={selection.setNote} />}
    {selection.note && <p role="status">{selection.note}</p>}
  </>;
}
