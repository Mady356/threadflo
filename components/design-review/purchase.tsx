"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, ChevronRight, ImagePlus, Plus, Share2 } from "lucide-react";
import { available, money, nextId } from "./domain";
import { PartyPicker } from "./pickers";
import {
  AccountingSheet,
  ActivitySheet,
  AdjustSheet,
  ShareFiles,
} from "./record-sheets";
import { uid, useDraft, useReview } from "./store";
import type { Purchase, PurchaseLine } from "./types";
import {
  AttachmentPicker,
  Button,
  Card,
  Empty,
  Field,
  FileInput,
  Header,
  ItemRow,
  LinkButton,
  Notice,
  Photo,
  Qty,
  Row,
  SearchBox,
  Section,
  Select,
  Sheet,
  Tag,
} from "./ui";
function purchaseTotal(p: Purchase) {
  const base = p.lines.reduce((n, l) => n + Math.round(l.billed * l.cost), 0);
  return (
    base -
    p.discount +
    p.charges +
    p.lines.reduce(
      (n, l) => n + Math.round((l.billed * l.cost * l.tax) / 100),
      0,
    )
  );
}
function useInitialPurchase(): Purchase {
  const { state } = useReview();
  return {
    id: nextId("PUR", state.purchases, 1044),
    supplierId: "sup-2",
    invoiceNo: "MT/2811",
    date: "2026-11-01",
    lines: [
      {
        itemId: "fabric-blue",
        name: "Blue cotton fabric",
        article: "CT-102",
        billed: 20,
        received: 20,
        cost: 22000,
        tax: 5,
        hsn: "5208",
        location: "Main Godown",
        colours: [],
        photos: [],
      },
      {
        itemId: "kur-blue-m",
        name: "Blue embroidered kurta",
        article: "0087",
        billed: 12,
        received: 12,
        cost: 85000,
        tax: 5,
        hsn: "6206",
        location: "Main Godown",
        colours: [],
        photos: [],
      },
    ],
    discount: 0,
    charges: 0,
    taxMode: "CGST + SGST",
    total: 0,
    media: [],
  };
}
export function PurchaseModule() {
  const { view } = useReview();
  if (view.screen === "capture") return <Capture />;
  if (view.screen === "review") return <ReviewInvoice />;
  if (view.screen === "record") return <RecordedPurchase id={view.id!} />;
  return <PurchaseHome />;
}
function PurchaseHome() {
  const { state, go } = useReview(),
    [query, setQuery] = useState("");
  const records = state.purchases.filter((p) =>
    `${p.id} ${p.invoiceNo} ${state.parties.find((s) => s.id === p.supplierId)?.name}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  return (
    <>
      <Header title="Purchase" root />
      <div className="rv-scroll">
        <div className="rv-page">
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="Search supplier or invoice"
          />
          <div className="rv-spread">
            <h1 className="rv-title">Purchase</h1>
            <Tag tone="muted">Invoices & receipts</Tag>
          </div>
          <Section title="Recent purchases" />
          {records.map((p) => {
            const received = p.lines.reduce((n, l) => n + l.received, 0),
              billed = p.lines.reduce((n, l) => n + l.billed, 0);
            return (
              <Card key={p.id}>
                <button
                  className="rv-list-button"
                  onClick={() =>
                    go({ module: "Purchase", screen: "record", id: p.id })
                  }
                >
                  <div className="rv-grow">
                    <strong>
                      {state.parties.find((s) => s.id === p.supplierId)?.name}
                    </strong>
                    <small>
                      {p.invoiceNo} · {p.date}
                    </small>
                  </div>
                  <Tag>{received < billed ? "Part received" : "Recorded"}</Tag>
                  <ChevronRight size={16} />
                </button>
                <Row
                  label={
                    <span className="rv-muted">
                      {received} of {billed} received · {p.lines[0].location}
                    </span>
                  }
                  value={<strong>{money(p.total)}</strong>}
                />
              </Card>
            );
          })}
          {!records.length && <Empty>No purchases match this search.</Empty>}
        </div>
      </div>
      <div className="rv-dock">
        <Button
          primary
          className="block"
          onClick={() => go({ module: "Purchase", screen: "capture" })}
        >
          <Plus size={16} />
          New purchase
        </Button>
      </div>
    </>
  );
}
function Capture() {
  const { state, go, addMedia } = useReview(),
    [capture, setCapture] = useDraft("purchase-capture", {
      ids: [] as string[],
      demo: false,
    }),
    [message, setMessage] = useState("Starting camera…"),
    video = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null);
  const initial = useInitialPurchase();
  useEffect(() => {
    let active = true;
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia)
          throw Error(
            "Camera unavailable. Upload invoice pages or use manual entry.",
          );
        const media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
        stream.current = media;
        if (!active) {
          media.getTracks().forEach((t) => t.stop());
          return;
        }
        if (video.current) {
          video.current.srcObject = media;
          await video.current.play();
        }
        setMessage("Keep the whole invoice inside the frame.");
      } catch (e) {
        setMessage(
          (e as Error).name === "NotAllowedError"
            ? "Camera permission denied. Upload or enter the invoice manually."
            : (e as Error).message,
        );
      }
    }
    void start();
    return () => {
      active = false;
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  async function shot() {
    if (!video.current || video.current.readyState < 2) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.current.videoWidth;
    canvas.height = video.current.videoHeight;
    canvas.getContext("2d")?.drawImage(video.current, 0, 0);
    const blob = await new Promise<Blob | null>((r) =>
      canvas.toBlob(r, "image/jpeg", 0.95),
    );
    if (blob) {
      const m = await addMedia([
        new File([blob], `invoice-page-${capture.ids.length + 1}.jpg`, {
          type: "image/jpeg",
        }),
      ]);
      setCapture({ ids: [...capture.ids, ...m.map((m) => m.id)], demo: false });
    }
  }
  function review(manual = false) {
    const p = capture.demo
      ? { ...initial, media: capture.ids }
      : {
          ...initial,
          supplierId: "",
          invoiceNo: "",
          lines: [],
          media: manual ? [] : capture.ids,
        };
    localStorage.setItem(
      "threadflo-design-review-v1-draft-purchase-review",
      JSON.stringify(p),
    );
    go({ module: "Purchase", screen: "review" });
  }
  return (
    <>
      <Header title="Capture invoice" subtitle="Photograph every page" />
      <div className="rv-scroll">
        <div className="rv-page">
          <div className="rv-camera">
            <video
              ref={video}
              autoPlay
              muted
              playsInline
              aria-label="Invoice camera"
            />
          </div>
          <p className="rv-muted">{message}</p>
          <div className="rv-grid2 rv-mt">
            <Button onClick={shot} disabled={!stream.current}>
              <Camera size={16} />
              Capture page
            </Button>
            <FileInput
              label="Upload invoice"
              accept="image/*,application/pdf"
              onFiles={async (files) => {
                const media = await addMedia(files);
                setCapture({
                  ids: [...capture.ids, ...media.map((m) => m.id)],
                  demo: false,
                });
              }}
            />
          </div>
          <div className="rv-capture-pages">
            {capture.ids.map((id, i) => (
              <div key={id}>
                <Photo id={id} />
                <p className="rv-caption">Page {i + 1}</p>
                <LinkButton
                  onClick={() =>
                    setCapture({
                      ...capture,
                      ids: capture.ids.filter((x) => x !== id),
                    })
                  }
                >
                  Remove
                </LinkButton>
              </div>
            ))}
          </div>
          <Button
            className="block"
            onClick={() =>
              setCapture({ ids: ["milan-1", "milan-2"], demo: true })
            }
          >
            Use fictional demo invoice · 2 pages
          </Button>
          <LinkButton onClick={() => review(true)}>
            Enter invoice manually
          </LinkButton>
          <Notice>
            {capture.demo
              ? "Demo extraction fills the next editor. Every field remains reviewable."
              : "Live OCR is not connected in this review. Uploaded originals are preserved; enter and review the invoice facts manually."}
          </Notice>
        </div>
      </div>
      <div className="rv-dock">
        <span className="rv-muted">{capture.ids.length} pages captured</span>
        <Button primary disabled={!capture.ids.length} onClick={() => review()}>
          Review invoice
          <ChevronRight size={16} />
        </Button>
      </div>
    </>
  );
}
function ReviewInvoice() {
  const { state, commit, go, addMedia } = useReview(),
    initial = useInitialPurchase(),
    [draft, setDraft, clear] = useDraft("purchase-review", initial),
    [key] = useState(() => uid("purchase-confirm")),
    [supplier, setSupplier] = useState(false),
    [edit, setEdit] = useState<number | null>(null),
    [photo, setPhoto] = useState<number | null>(null),
    [colours, setColours] = useState<number[]>([]),
    [line, setLine] = useState<PurchaseLine | null>(null),
    [conflict, setConflict] = useState("");
  const total = purchaseTotal(draft);
  function patchLine(i: number, patch: Partial<PurchaseLine>) {
    setDraft({
      ...draft,
      lines: draft.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)),
    });
  }
  function openLine(index: number) {
    setEdit(index);
    setLine(
      index >= 0
        ? structuredClone(draft.lines[index])
        : {
            itemId: "",
            name: "",
            article: "",
            billed: 1,
            received: 1,
            cost: 0,
            tax: 5,
            hsn: "",
            location: state.business.godown,
            colours: [],
            photos: [],
          },
    );
  }
  function confirm() {
    const duplicate = state.purchases.find(
      (p) =>
        p.supplierId === draft.supplierId && p.invoiceNo === draft.invoiceNo,
    );
    if (duplicate) {
      setConflict(duplicate.id);
      return;
    }
    const p = { ...draft, id: nextId("PUR", state.purchases, 1044), total };
    if (commit(key, { type: "purchase", record: p })) {
      clear();
      localStorage.removeItem(
        "threadflo-design-review-v1-draft-purchase-capture",
      );
      go({ module: "Purchase", screen: "record", id: p.id });
    }
  }
  return (
    <>
      <Header
        title="Review invoice"
        subtitle={`${state.parties.find((s) => s.id === draft.supplierId)?.name || "Select supplier"} · ${draft.invoiceNo || "Draft"}`}
      />
      <div className="rv-scroll">
        <div className="rv-page">
          <Card>
            <div className="rv-spread">
              <div>
                <strong>Supplier</strong>
                <p className="rv-caption">
                  {state.parties.find((s) => s.id === draft.supplierId)?.name ||
                    "Required"}{" "}
                  ·{" "}
                  {state.parties.find((s) => s.id === draft.supplierId)
                    ?.gstin || "GSTIN optional"}
                </p>
              </div>
              <LinkButton onClick={() => setSupplier(true)}>
                Edit
                <ChevronRight size={14} />
              </LinkButton>
            </div>
            <div className="rv-grid2 rv-mt">
              <Field
                label="Invoice no. *"
                value={draft.invoiceNo}
                onChange={(e) =>
                  setDraft({ ...draft, invoiceNo: e.target.value })
                }
              />
              <Field
                label="Invoice date *"
                type="date"
                value={draft.date}
                onChange={(e) => setDraft({ ...draft, date: e.target.value })}
              />
            </div>
            <Select
              label="Default receive into"
              value={draft.lines[0]?.location ?? state.business.godown}
              onChange={(v) =>
                setDraft({
                  ...draft,
                  lines: draft.lines.map((l) => ({ ...l, location: v })),
                })
              }
              options={state.locations}
            />
          </Card>
          <Section
            title="Items"
            action={
              <LinkButton onClick={() => openLine(-1)}>
                <Plus size={14} />
                Add line
              </LinkButton>
            }
          />
          {draft.lines.map((l, i) => {
            const item = state.items.find((item) => item.id === l.itemId);
            return (
              <Card key={i}>
                <ItemRow
                  name={l.name}
                  code={`${item?.code ?? "Resolve item"} · ${l.billed} ${item?.unit ?? "pcs"} · ${money(l.cost)} / ${item?.unit ?? "pcs"}`}
                  photo={l.photos[0] ?? item?.photos[0]}
                  amount={money(l.billed * l.cost)}
                />
                <Row
                  label={`Invoiced ${l.billed} ${item?.unit ?? "pcs"}`}
                  value={
                    <div className="rv-flex">
                      <span className="rv-caption">Received</span>
                      <Qty
                        value={l.received}
                        label={`Received ${l.name}`}
                        max={l.billed}
                        onChange={(qty) => patchLine(i, { received: qty })}
                      />
                    </div>
                  }
                />
                <div className="rv-spread">
                  <LinkButton onClick={() => setPhoto(i)}>
                    <ImagePlus size={13} />
                    Photo
                  </LinkButton>
                  <LinkButton
                    onClick={() =>
                      setColours(
                        colours.includes(i)
                          ? colours.filter((n) => n !== i)
                          : [...colours, i],
                      )
                    }
                  >
                    {colours.includes(i) ? "Hide colours" : "Colours"}
                  </LinkButton>
                  <LinkButton onClick={() => openLine(i)}>
                    Edit
                    <ChevronRight size={13} />
                  </LinkButton>
                </div>
                {colours.includes(i) && (
                  <div className="rv-mt">
                    <p className="rv-caption">
                      Recorded variant · {item?.colour} · {item?.size}
                    </p>
                    <Row
                      label={item?.colour || "Unspecified"}
                      value={
                        <Qty
                          value={l.colours[0]?.qty ?? 0}
                          max={l.received}
                          label={`Colour quantity ${l.name}`}
                          onChange={(qty) =>
                            patchLine(i, {
                              colours: [{ colour: item?.colour ?? "", qty }],
                            })
                          }
                        />
                      }
                    />
                    <p className="rv-caption">
                      {l.received - (l.colours[0]?.qty ?? 0)} {item?.unit}{" "}
                      without a separate colour photograph
                    </p>
                    <Notice>
                      Different stocked colours or sizes use their existing
                      variant and a separate invoice line.
                    </Notice>
                  </div>
                )}
              </Card>
            );
          })}
          {!draft.lines.length && (
            <Empty>
              Add the actual invoice lines before confirming receipt.
            </Empty>
          )}
          <details className="rv-disclosure">
            <summary>Tax, discount & additional charges</summary>
            <div>
              <Select
                label="Tax treatment"
                value={draft.taxMode}
                onChange={(v) => setDraft({ ...draft, taxMode: v })}
                options={["CGST + SGST", "IGST"]}
              />
              <div className="rv-grid2">
                <Field
                  label="Invoice discount (INR)"
                  type="number"
                  min="0"
                  value={draft.discount / 100}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      discount: Math.round(Number(e.target.value) * 100),
                    })
                  }
                />
                <Field
                  label="Additional charges (INR)"
                  type="number"
                  min="0"
                  value={draft.charges / 100}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      charges: Math.round(Number(e.target.value) * 100),
                    })
                  }
                />
              </div>
              <Row
                label="GST on invoice lines"
                value={money(
                  draft.lines.reduce(
                    (n, l) => n + Math.round((l.billed * l.cost * l.tax) / 100),
                    0,
                  ),
                )}
              />
              <p className="rv-caption">
                Tax values are illustrative. Review each line’s rate and HSN.
              </p>
            </div>
          </details>
          <p className="rv-caption">
            Confirm Receipt adds only received quantities. Short deliveries stay
            outstanding. Original pages remain unchanged.
          </p>
        </div>
      </div>
      <div className="rv-dock">
        <div>
          <small>Invoice total</small>
          <strong>{money(total)}</strong>
        </div>
        <Button primary onClick={confirm}>
          Confirm receipt
          <ChevronRight size={15} />
        </Button>
      </div>
      {supplier && (
        <PartyPicker
          kind="Suppliers"
          onSelect={(p) => setDraft({ ...draft, supplierId: p.id })}
          onClose={() => setSupplier(false)}
        />
      )}{" "}
      {line && edit !== null && (
        <Sheet
          title="Edit invoice line"
          onClose={() => {
            setLine(null);
            setEdit(null);
          }}
          footer={
            <Button
              primary
              disabled={!line.itemId}
              onClick={() => {
                if (edit >= 0) patchLine(edit, line);
                else setDraft({ ...draft, lines: [...draft.lines, line] });
                setLine(null);
                setEdit(null);
              }}
            >
              Save line
            </Button>
          }
        >
          <Select
            label="Item Master match *"
            value={line.itemId}
            onChange={(id) => {
              const item = state.items.find((i) => i.id === id);
              if (item)
                setLine({
                  ...line,
                  itemId: id,
                  name: item.name,
                  article: item.article,
                  hsn: item.hsn,
                  tax: item.tax,
                });
            }}
            options={[
              { value: "", label: "Select an existing coded variant" },
              ...state.items.map((i) => ({
                value: i.id,
                label: `${i.name} · ${i.code}`,
              })),
            ]}
          />
          <Field
            label="Product / article description"
            value={line.name}
            onChange={(e) => setLine({ ...line, name: e.target.value })}
          />
          <Field
            label="Supplier article code"
            value={line.article}
            onChange={(e) => setLine({ ...line, article: e.target.value })}
          />
          <div className="rv-grid2">
            <Field
              label="Invoiced quantity"
              type="number"
              min="0.001"
              step="0.001"
              value={line.billed}
              onChange={(e) =>
                setLine({
                  ...line,
                  billed: Number(e.target.value),
                  received: Number(e.target.value),
                })
              }
            />
            <Field
              label="Purchase rate (INR)"
              type="number"
              min="0"
              step="0.01"
              value={line.cost / 100}
              onChange={(e) =>
                setLine({
                  ...line,
                  cost: Math.round(Number(e.target.value) * 100),
                })
              }
            />
          </div>
          <div className="rv-grid2">
            <Field
              label="HSN"
              value={line.hsn}
              onChange={(e) => setLine({ ...line, hsn: e.target.value })}
            />
            <Field
              label="GST %"
              type="number"
              min="0"
              max="100"
              value={line.tax}
              onChange={(e) =>
                setLine({ ...line, tax: Number(e.target.value) })
              }
            />
          </div>
          <Select
            label="Receiving location"
            value={line.location}
            onChange={(v) => setLine({ ...line, location: v })}
            options={state.locations}
          />
          <p className="rv-caption">
            New item: save a fully coded master from More → Items & Stock, then
            select it here. The invoice draft is preserved.
          </p>
          {edit >= 0 && (
            <Button
              className="block rv-mt"
              onClick={() => {
                setDraft({
                  ...draft,
                  lines: draft.lines.filter((_, i) => i !== edit),
                });
                setEdit(null);
                setLine(null);
              }}
            >
              Remove line
            </Button>
          )}
        </Sheet>
      )}
      {photo !== null && (
        <Sheet
          title="Product photos & gallery"
          subtitle={draft.lines[photo].name}
          onClose={() => setPhoto(null)}
        >
          <div className="rv-gallery-thumbs">
            {draft.lines[photo].photos.map((id) => (
              <Photo id={id} key={id} />
            ))}
          </div>
          <FileInput
            capture
            label="Take or upload product photos"
            onFiles={async (files) => {
              const m = await addMedia(files);
              patchLine(photo, {
                photos: [...draft.lines[photo].photos, ...m.map((m) => m.id)],
              });
            }}
          />
          <AttachmentPicker
            label="Other original media"
            ids={draft.lines[photo].photos}
            onChange={(ids) => patchLine(photo, { photos: ids })}
          />
        </Sheet>
      )}
      {conflict && (
        <Sheet
          title="Duplicate invoice found"
          onClose={() => setConflict("")}
          footer={
            <Button
              primary
              onClick={() =>
                go({ module: "Purchase", screen: "record", id: conflict })
              }
            >
              Open original purchase
            </Button>
          }
        >
          <Notice danger>
            This supplier and complete invoice number already identify{" "}
            {conflict}. Confirming again would duplicate the receipt.
          </Notice>
          <p className="rv-muted">
            Use Receive remaining on the original record for a later delivery.
          </p>
        </Sheet>
      )}
    </>
  );
}
function RecordedPurchase({ id }: { id: string }) {
  const { state, commit, go, toast } = useReview(),
    p = state.purchases.find((p) => p.id === id),
    [sheet, setSheet] = useState(""),
    [quantities, setQuantities] = useState<number[]>([]),
    [key] = useState(() => uid("receive-remaining"));
  if (!p)
    return (
      <>
        <Header title="Purchase unavailable" />
        <Empty>Open a purchase from the list.</Empty>
      </>
    );
  const received = p.lines.reduce((n, l) => n + l.received, 0),
    billed = p.lines.reduce((n, l) => n + l.billed, 0);
  return (
    <>
      <Header title="Recorded purchase" subtitle={p.id} />
      <div className="rv-scroll">
        <div className="rv-page">
          <Card>
            <div className="rv-spread">
              <strong>
                {state.parties.find((s) => s.id === p.supplierId)?.name}
              </strong>
              <Tag>{received < billed ? "Part received" : "Recorded"}</Tag>
            </div>
            <p className="rv-caption">
              {p.invoiceNo} · {p.date}
            </p>
          </Card>
          {p.lines.map((l) => (
            <Card key={l.itemId}>
              <ItemRow
                name={l.name}
                code={`${state.items.find((i) => i.id === l.itemId)?.code} · ${l.location}`}
                photo={state.items.find((i) => i.id === l.itemId)?.photos[0]}
                amount={`${l.received} ${state.items.find((i) => i.id === l.itemId)?.unit}`}
              />
              {l.received < l.billed && (
                <Row
                  label={`${l.received} of ${l.billed} received`}
                  value={
                    <Tag tone="warn">{l.billed - l.received} outstanding</Tag>
                  }
                />
              )}
            </Card>
          ))}
          <Card>
            <Row
              label={
                <div>
                  <strong>Accounting</strong>
                  <p className="rv-caption">
                    Original supplier bill queued automatically
                  </p>
                </div>
              }
              value={
                <LinkButton onClick={() => setSheet("accounting")}>
                  <Tag tone="warn">
                    {state.outbox.find((o) => o.sourceId === id)?.status ??
                      "Not connected"}
                  </Tag>
                  <ChevronRight size={13} />
                </LinkButton>
              }
            />
          </Card>
          <Button primary className="block" onClick={() => setSheet("share")}>
            <Share2 size={16} />
            Share
          </Button>
          <div className="rv-grid2 rv-mt">
            <Button onClick={() => setSheet("labels")}>Print labels</Button>
            <Button onClick={() => setSheet("adjust")}>Return / Adjust</Button>
          </div>
          <div className="rv-spread rv-mt">
            <LinkButton onClick={() => setSheet("original")}>
              Original invoice
            </LinkButton>
            {received < billed && (
              <LinkButton
                onClick={() => {
                  setQuantities(p.lines.map((l) => l.billed - l.received));
                  setSheet("receive");
                }}
              >
                Receive remaining
              </LinkButton>
            )}
            <LinkButton onClick={() => setSheet("activity")}>
              History
            </LinkButton>
          </div>
          <Row
            label="Original invoice total"
            value={<strong>{money(p.total)}</strong>}
          />
        </div>
      </div>
      {sheet === "share" && (
        <ShareFiles purchase={p} onClose={() => setSheet("")} />
      )}{" "}
      {sheet === "adjust" && (
        <AdjustSheet purchase={p} onClose={() => setSheet("")} />
      )}{" "}
      {sheet === "activity" && (
        <ActivitySheet id={p.id} onClose={() => setSheet("")} />
      )}{" "}
      {sheet === "accounting" && (
        <AccountingSheet id={p.id} onClose={() => setSheet("")} />
      )}{" "}
      {sheet === "original" && (
        <Sheet
          title="Original supplier invoice"
          subtitle="Unmodified fictional source pages"
          onClose={() => setSheet("")}
        >
          <div className="rv-stack">
            {p.media.map((id) => (
              <OriginalPage key={id} id={id} />
            ))}
            {!p.media.length && (
              <Empty>
                No original source attached to this manually entered purchase.
              </Empty>
            )}
          </div>
        </Sheet>
      )}
      {sheet === "receive" && (
        <Sheet
          title="Receive remaining"
          subtitle={p.id}
          onClose={() => setSheet("")}
          footer={
            <Button
              primary
              onClick={() => {
                if (
                  commit(key, { type: "purchaseReceive", id: p.id, quantities })
                ) {
                  toast(
                    "Remaining quantities received. The supplier bill was not posted twice.",
                  );
                  setSheet("");
                }
              }}
            >
              Confirm remaining receipt
            </Button>
          }
        >
          {p.lines.map((l, i) => (
            <Card key={i}>
              <strong>{l.name}</strong>
              <Row
                label={`${l.billed - l.received} outstanding`}
                value={
                  <Qty
                    label={`Receive remaining ${l.name}`}
                    value={quantities[i] ?? 0}
                    max={l.billed - l.received}
                    onChange={(q) =>
                      setQuantities(quantities.map((n, j) => (j === i ? q : n)))
                    }
                  />
                }
              />
            </Card>
          ))}
        </Sheet>
      )}
      {sheet === "labels" && (
        <Sheet
          title="Variant labels"
          subtitle={p.id}
          onClose={() => setSheet("")}
          footer={
            <Button
              primary
              onClick={() => {
                toast("Demo label request prepared. No physical job was sent.");
                setSheet("");
              }}
            >
              Prepare demo labels
            </Button>
          }
        >
          {p.lines.map((l) => (
            <Card key={l.itemId}>
              <strong>
                {state.items.find((i) => i.id === l.itemId)?.code}
              </strong>
              <p className="rv-caption">
                Shared variant barcode ·{" "}
                {state.items.find((i) => i.id === l.itemId)?.barcode}
              </p>
              <Row label="Label copies" value={l.received} />
            </Card>
          ))}
          <Notice>
            Identical variants share a barcode. Printer hardware is disconnected
            in this review.
          </Notice>
        </Sheet>
      )}
    </>
  );
}
function OriginalPage({ id }: { id: string }) {
  const { state } = useReview();
  const m = state.media.find((m) => m.id === id);
  return (
    <div>
      <p className="rv-caption">{m?.name}</p>
      <Photo id={id} large />
    </div>
  );
}
