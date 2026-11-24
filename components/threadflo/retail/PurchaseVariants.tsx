"use client";
import { useEffect, useId, useState } from "react";
import { number, type VoucherLine } from "@/lib/threadflo/voucher-config";
import {
  receiptPartitions,
  partitionErrors,
  type ReceiptPartition,
} from "@/lib/threadflo/receipt-partitions";
import {
  Button,
  TaskHeader,
  Sheet,
  EditableField,
  TertiaryAction,
} from "../ui";
import { ProductionFlow } from "../production/ProductionFlow";
import { PrimaryActionBar } from "../foundation";
type Props = {
  line: VoucherLine;
  location: string;
  adding: boolean;
  entity: string;
  onClose: () => void;
  onChange: (rows: ReceiptPartition[]) => void;
  onPhoto: (id: string) => void;
};
/** The same receipt partitions own colour/size and location; no variant quantities are inferred. */
export function PurchaseVariants({
  line,
  location,
  adding,
  entity,
  onClose,
  onChange,
  onPhoto,
}: Props) {
  const [rows, setRows] = useState<ReceiptPartition[]>(() =>
      adding
        ? [
            {
              id: crypto.randomUUID(),
              colour: "",
              size: "",
              quantity: 0,
              location,
            },
          ]
        : receiptPartitions(line),
    ),
    [error, setError] = useState("");
  const [existing,setExisting]=useState(()=>receiptPartitions(line));
  const
    all = adding ? [...existing, ...rows] : rows,
    assigned = all.reduce((sum, row) => sum + number(row.quantity), 0),
    issue = partitionErrors({
      ...line,
      receiptPartitions: JSON.stringify(all),
    })[0];
  const choiceId=useId(),[savedColours,setSavedColours]=useState<string[]>([]),[choiceState,setChoiceState]=useState('');
  useEffect(()=>{
    if(!adding||!line.pid||!entity)return;
    const controller=new AbortController();setChoiceState('Loading saved colours…');
    void fetch(`/api/purchase-invoices/masters?kind=item-colours&entity=${encodeURIComponent(entity)}&product=${encodeURIComponent(line.pid)}`,{signal:controller.signal}).then(async response=>{if(!response.ok)throw Error('Saved choices unavailable · enter the colour explicitly.');const body=await response.json();setSavedColours(body.colours||[]);setChoiceState(body.hasMore?'Showing the first 100 saved colours · you can type another colour.':'');}).catch(error=>{if(!controller.signal.aborted)setChoiceState(error instanceof Error?error.message:'Saved choices unavailable.');});
    return()=>controller.abort();
  },[adding,line.pid,entity]);
  const choices=[...new Set([...savedColours,...existing.map(row=>row.colour)].filter(Boolean))];
  const patch = (id: string, changes: Partial<ReceiptPartition>) =>
    setRows((value) =>
      value.map((row) => (row.id === id ? { ...row, ...changes } : row)),
    );
  function save() {
    if (issue) {
      setError(issue);
      return;
    }
    if (adding && rows.some((row) => !row.colour.trim() || row.quantity <= 0)) {
      setError("Enter the colour and a positive quantity for each size.");
      return;
    }
    onChange(all);
    onClose();
  }
  const fields = (
    <div className="purchase-variant-fields">
      {adding ? (
        <EditableField label="Colour">
          <input
            aria-label="New colour"
            maxLength={80}
            list={choiceId}
            value={rows[0]?.colour || ""}
            onChange={(event) =>
              setRows((value) =>
                value.map((row) => ({ ...row, colour: event.target.value })),
              )
            }
          />
          <datalist id={choiceId}>{choices.map(colour=><option key={colour} value={colour}/>)}</datalist>
        </EditableField>
      ) : null}
      {adding?<TertiaryAction disabled={Boolean(issue)||!rows[0]?.colour.trim()||rows.some(row=>row.quantity<=0)} onClick={()=>{onChange(all);onClose();onPhoto(rows[0].id);}}><img src="/approved/icons/plus.svg" width="15" height="15" alt=""/>Add photo</TertiaryAction>:null}
      {rows.map((row, index) => (
        <section
          key={row.id}
          className={
            adding ? "purchase-variant-size" : "purchase-return-summary"
          }
        >
          {!adding ? (
            <>
              <button
                className="purchase-photo-slot"
                type="button"
                aria-label={`Photo for ${row.colour || "variant"} ${row.size || ""}`}
                onClick={() => {
                  onChange(all);
                  onPhoto(row.id);
                }}
              >
                {row.photo ? (
                  <img src={row.photo} alt="" />
                ) : (
                  <>
                    <img
                      src="/approved/icons/plus.svg"
                      width="22"
                      height="22"
                      alt=""
                    />
                    <small>Add photo</small>
                  </>
                )}
              </button>
              <strong>
                {line.name} ·{" "}
                {[row.colour, row.size].filter(Boolean).join(" / ") ||
                  "Variant"}
              </strong>
              <small>{line.code||'Business code available after matching'}</small>
              <div className="purchase-preparation-fields">
                <EditableField label="Colour">
                  <input
                    aria-label={`Variant ${index + 1} colour`}
                    maxLength={80}
                    value={row.colour}
                    onChange={(event) =>
                      patch(row.id, { colour: event.target.value })
                    }
                  />
                </EditableField>
                <EditableField label="Size">
                  <input
                    aria-label={`Variant ${index + 1} size`}
                    maxLength={80}
                    value={row.size || ""}
                    onChange={(event) =>
                      patch(row.id, { size: event.target.value })
                    }
                  />
                </EditableField>
              </div>
            </>
          ) : (
            <EditableField label="Size">
              <input
                aria-label={`New size ${index + 1}`}
                maxLength={80}
                value={row.size || ""}
                onChange={(event) =>
                  patch(row.id, { size: event.target.value })
                }
              />
            </EditableField>
          )}
          <EditableField label={`Quantity · ${line.unit || "pcs"}`}>
            <input
              aria-label={`Variant ${index + 1} quantity`}
              type="number"
              min="0"
              step="any"
              value={row.quantity}
              onChange={(event) =>
                patch(row.id, { quantity: Number(event.target.value) })
              }
            />
          </EditableField>
          {!adding && rows.length > 1 ? (
            <Button
              variant="navigation"
              onClick={() =>
                setRows((value) => value.filter((part) => part.id !== row.id))
              }
            >
              Remove variant
            </Button>
          ) : null}
        </section>
      ))}
      {adding ? (
        <TertiaryAction
          disabled={all.length >= 50}
          onClick={() =>
            setRows((value) => [
              ...value,
              {
                id: crypto.randomUUID(),
                colour: value[0]?.colour || "",
                size: "",
                quantity: 0,
                location,
              },
            ])
          }
        >
          <img src="/approved/icons/plus.svg" width="15" height="15" alt="" />
          Add another size
        </TertiaryAction>
      ) : null}
      {adding&&existing.length>0?<details open={Boolean(issue)} className="purchase-variant-reconcile"><summary>Existing quantities · {existing.reduce((sum,row)=>sum+number(row.quantity),0)} {line.unit||'pcs'}</summary>{existing.map((row,index)=><EditableField key={row.id} label={[row.colour||'Unspecified colour',row.size].filter(Boolean).join(' · ')}><input aria-label={`Existing variant ${index+1} quantity`} type="number" min="0" step="any" value={row.quantity} onChange={event=>setExisting(value=>value.map(part=>part.id===row.id?{...part,quantity:Number(event.target.value)}:part))}/></EditableField>)}</details>:null}
      {adding?<div className="purchase-variant-code"><small>Business code preview</small><strong>{line.code||'Available after matching'}</strong><small>Same supplier article · one item across colours and sizes</small></div>:null}
      {adding&&rows[0]?.colour?<small>{choices.some(colour=>colour.trim().toLowerCase()===rows[0].colour.trim().toLowerCase())?'Existing colour · quantities remain assigned to this purchase':'New colour · saved with this item when received'}</small>:null}
      {adding&&choiceState?<small role="status">{choiceState}</small>:null}
      <small>
        {assigned}/{line.receivedQty ?? line.qty} {line.unit || "pcs"} allocated
        · adjust quantities before confirming.
      </small>
      {issue || error ? <p role="alert">{issue || error}</p> : null}
    </div>
  );
  if (adding)
    return (
      <div className="purchase-add-colour-overlay" data-figma-node="2387:2484">
      <Sheet title="Add colour" onClose={onClose}>
        <div className="purchase-add-colour-content">
        <small>
          {line.name} · Supplier article {line.supplierCode}
        </small>
        {fields}
        </div>
        <Button
          variant="primary"
          disabled={
            Boolean(issue) ||
            rows.some((row) => !row.colour.trim() || row.quantity <= 0)
          }
          onClick={save}
        >
          Add colour
        </Button>
        <Button variant="navigation" onClick={onClose}>
          Cancel
        </Button>
      </Sheet>
      </div>
    );
  return (
    <ProductionFlow label="Colours & sizes" onClose={onClose}>
      <TaskHeader
        title="Colours & sizes"
        context={`${line.name} · supplier article ${line.supplierCode || "Not set"}`}
        onBack={onClose}
      />
      <div
        className="purchase-return-content purchase-return-focused purchase-colour-size-editor"
        data-figma-node="2387:2573"
      >
        {fields}
      </div>
      <PrimaryActionBar flow>
        <Button variant="primary" disabled={Boolean(issue)} onClick={save}>
          Done
        </Button>
      </PrimaryActionBar>
    </ProductionFlow>
  );
}
