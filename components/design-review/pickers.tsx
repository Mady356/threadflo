"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, Check, ChevronRight, Plus } from "lucide-react";
import { available, money, nextId } from "./domain";
import { useReview, uid } from "./store";
import type { Item, Party, PartyKind } from "./types";
import {
  Button,
  Card,
  Empty,
  Field,
  ItemRow,
  Notice,
  SearchBox,
  Select,
  Sheet,
  Tag,
} from "./ui";
export function PartyPicker({
  kind,
  onSelect,
  onClose,
}: {
  kind: PartyKind;
  onSelect: (p: Party) => void;
  onClose: () => void;
}) {
  const { state, commit } = useReview(),
    [query, setQuery] = useState(""),
    [editing, setEditing] = useState<Party | null>(null);
  const singular =
    kind === "Customers"
      ? "customer"
      : kind === "Suppliers"
        ? "supplier"
        : "karigar";
  const list = state.parties.filter(
    (p) =>
      p.kind === kind &&
      !p.archived &&
      `${p.name} ${p.phone} ${p.gstin}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  function fresh() {
    setEditing({
      id: uid(singular),
      kind,
      name: query && !/^\d+$/.test(query) ? query : "",
      phone: /^\d+$/.test(query) ? query : "",
      code:
        kind === "Suppliers"
          ? `MH${String(state.parties.filter((p) => p.kind === kind).length + 1).padStart(4, "0")}`
          : nextId(kind === "Customers" ? "CUS" : "K", state.parties, 104),
      address: "",
      gstin: "",
      work: "",
    });
  }
  return (
    <Sheet
      title={editing ? `New ${singular}` : `Select ${singular}`}
      onClose={onClose}
      footer={
        editing ? (
          <Button
            primary
            onClick={() => {
              if (commit(uid(), { type: "party", record: editing })) {
                onSelect(editing);
                onClose();
              }
            }}
          >
            Save and select {singular}
          </Button>
        ) : undefined
      }
    >
      {editing ? (
        <>
          <Field
            label="Name *"
            value={editing.name}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
          />
          <Field
            label="Phone *"
            type="tel"
            value={editing.phone}
            onChange={(e) => setEditing({ ...editing, phone: e.target.value })}
          />
          <Field
            label="Address"
            value={editing.address}
            onChange={(e) =>
              setEditing({ ...editing, address: e.target.value })
            }
          />
          {kind === "Karigars" ? (
            <Field
              label="Work types"
              value={editing.work}
              onChange={(e) => setEditing({ ...editing, work: e.target.value })}
            />
          ) : (
            <Field
              label="GSTIN (if registered)"
              value={editing.gstin}
              onChange={(e) =>
                setEditing({ ...editing, gstin: e.target.value })
              }
            />
          )}
          <Field label="Stable master code" value={editing.code} readOnly />
          <Notice>
            This creates the same master used throughout Threadflo. No stock or
            financial record is created.
          </Notice>
        </>
      ) : (
        <>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="Search name or phone"
          />
          <Button className="block" onClick={fresh}>
            <Plus size={16} />
            New {singular}
          </Button>
          <Card className="rv-mt">
            {list.map((p) => (
              <button
                className="rv-list-button"
                key={p.id}
                onClick={() => {
                  onSelect(p);
                  onClose();
                }}
              >
                <div className="rv-grow">
                  <strong>{p.name}</strong>
                  <small>
                    +91 {p.phone} · {p.code}
                  </small>
                  {p.work && <small>{p.work}</small>}
                </div>
                <ChevronRight size={16} />
              </button>
            ))}
            {!list.length && <Empty>No matching {kind.toLowerCase()}.</Empty>}
          </Card>
        </>
      )}
    </Sheet>
  );
}
export function ItemPicker({
  onSelect,
  onClose,
  title = "Select item",
  location,
  includeMaterials = true,
  initialItemId = "",
  initialQty = 1,
}: {
  onSelect: (item: Item, qty: number) => void;
  onClose: () => void;
  title?: string;
  location?: string;
  includeMaterials?: boolean;
  initialItemId?: string;
  initialQty?: number;
}) {
  const { state } = useReview(),
    [query, setQuery] = useState(""),
    [selected, setSelected] = useState<Item | null>(
      () => state.items.find((i) => i.id === initialItemId) ?? null,
    ),
    [qty, setQty] = useState(initialQty);
  const items = state.items.filter(
    (i) =>
      (includeMaterials || i.group === "Finished") &&
      `${i.name} ${i.code} ${i.barcode} ${i.article} ${i.colour} ${i.size} ${i.aliases.join(" ")}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return (
    <Sheet
      title={title}
      onClose={onClose}
      footer={
        selected ? (
          <Button
            primary
            onClick={() => {
              onSelect(selected, qty);
              onClose();
            }}
            disabled={qty <= 0}
          >
            Use selected item
          </Button>
        ) : undefined
      }
    >
      <SearchBox
        value={query}
        onChange={setQuery}
        placeholder="Search name, code, supplier article or barcode"
      />
      {selected ? (
        <>
          <ItemRow
            name={selected.name}
            code={selected.code}
            photo={selected.photos[0]}
            amount={<Check size={18} />}
          />
          <Field
            label={`Quantity (${selected.unit})`}
            type="number"
            min="0.001"
            step="0.001"
            value={qty}
            onChange={(e) => setQty(Number(e.target.value))}
          />
          <p className="rv-muted">
            {available(selected, location)} {selected.unit} available
            {location ? ` · ${location}` : ""}
          </p>
          <Button className="block rv-mt" onClick={() => setSelected(null)}>
            Change item
          </Button>
        </>
      ) : (
        items.map((i) => (
          <ItemRow
            key={i.id}
            name={i.name}
            code={`${i.code} · ${i.size} · ${available(i, location)} ${i.unit} available`}
            photo={i.photos[0]}
            amount={
              i.cohorts[0]?.price === null ? (
                <Tag tone="warn">Price pending</Tag>
              ) : undefined
            }
            onClick={() => setSelected(i)}
          />
        ))
      )}
      {!items.length && (
        <Empty>No matching item. Partial codes show suggestions only.</Empty>
      )}
    </Sheet>
  );
}
type Detector = {
  detect: (video: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
};
export function Scanner({
  onSelect,
  onClose,
}: {
  onSelect: (item: Item) => void;
  onClose: () => void;
}) {
  const { state } = useReview(),
    [code, setCode] = useState(""),
    [message, setMessage] = useState("Starting camera…"),
    video = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null),
    selected = useRef(false);
  function resolve(value: string) {
    if (!value.trim()) {
      setMessage("Enter a complete barcode or business code.");
      return;
    }
    const matches = state.items.filter(
      (i) =>
        i.barcode === value || i.code === value || i.aliases.includes(value),
    );
    if (matches.length === 1) {
      selected.current = true;
      onSelect(matches[0]);
      onClose();
    } else
      setMessage(
        matches.length
          ? "This code matches several variants. Use item search to choose the correct colour and size."
          : "Code not found. Search an existing item; unknown codes never create products.",
      );
  }
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setInterval> | undefined;
    const api = window as unknown as {
      BarcodeDetector?: new (options: { formats: string[] }) => Detector;
    };
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia)
          throw Error("Camera is unavailable. Enter a code below.");
        stream.current = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
        if (!active) {
          stream.current.getTracks().forEach((t) => t.stop());
          return;
        }
        if (video.current) {
          video.current.srcObject = stream.current;
          await video.current.play();
        }
        if (!api.BarcodeDetector) {
          setMessage(
            "Automatic decoding is unavailable in this browser. Enter the printed barcode below.",
          );
          return;
        }
        const detector = new api.BarcodeDetector({
          formats: ["ean_13", "code_128", "qr_code"],
        });
        setMessage("Point the camera at a variant barcode.");
        let busy = false;
        timer = setInterval(async () => {
          if (
            busy ||
            selected.current ||
            !video.current ||
            video.current.readyState < 2
          )
            return;
          busy = true;
          try {
            const found = await detector.detect(video.current);
            if (found[0] && active) resolve(found[0].rawValue);
          } catch {
            setMessage("Could not decode this barcode. Enter the code below.");
          } finally {
            busy = false;
          }
        }, 500);
      } catch (e) {
        setMessage(
          (e as Error).name === "NotAllowedError"
            ? "Camera permission was denied. Enter the code below."
            : (e as Error).message,
        );
      }
    }
    void start();
    return () => {
      active = false;
      if (timer) clearInterval(timer);
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, []); // Camera lifetime is exactly the lifetime of this sheet.
  return (
    <Sheet title="Scan barcode" onClose={onClose}>
      <div className="rv-camera">
        <video ref={video} playsInline muted aria-label="Barcode camera" />
      </div>
      <Notice>{message}</Notice>
      <Field
        label="Printed barcode or complete business code"
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
      <Button primary className="block" onClick={() => resolve(code.trim())}>
        Find variant
      </Button>
      <Button
        className="block rv-mt"
        onClick={() => resolve(state.items[2].barcode)}
      >
        <Camera size={16} />
        Use labelled demo barcode
      </Button>
      <p className="rv-caption rv-mt">
        Demo: {state.items[2].barcode} · {state.items[2].code}
      </p>
    </Sheet>
  );
}
