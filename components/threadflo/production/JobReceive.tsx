"use client";
import { useEffect, useState } from "react";
import { ChevronLeft, Trash2 } from "lucide-react";
import { Button, Photo, Sheet } from "../ui";
import { PlaceSelect, type Place } from "../PlaceSelect";
import { closedSource } from "@/lib/production/closed-receipt";
import { materialRemaining, type Job } from "@/lib/production/workspace";
import type { ProductionData } from "./useProduction";
import { ProductionFlow } from "./ProductionFlow";
import { OutputVariantPicker } from "./OutputVariantPicker";

type Output = {
  id: string;
  orderGroupId: string;
  orderGroupIds?: string[];
  allocationStatus?: 'unresolved';
  name: string;
  quantity: number;
  unit: string;
  stage: "wip" | "finished";
  photo?: string;
  productId?: string;
  outputStatus?: "available" | "held";
};
type Material = {
  inputId: string;
  unused: string;
  used: string;
  scrap: string;
};
export function JobReceive({
  job,
  data,
  user,
  disabled,
  error,
  uncertain,
  onClose,
  record,
  retry,
  check,
  stageOnly=false,
}: {
  job: Job;
  data: ProductionData;
  user: string;
  disabled: boolean;
  error: string;
  uncertain: boolean;
  onClose: () => void;
  record: (payload: Record<string, unknown>) => Promise<boolean>;
  retry: () => void;
  check: () => void;
  stageOnly?:boolean;
}) {
  const [review,setReview]=useState(false);
  const cache = `threadflo:job-receive:v1:${user}:${job.entity}:${job.id}:${job.revision}`;
  const [location, setLocation] = useState(job.source),
    [places, setPlaces] = useState<Place[]>(data.locations),
    [materials, setMaterials] = useState<Material[]>(
      job.inputs.map((input) => ({
        inputId: input.id,
        unused: "",
        used: "0",
        scrap: "0",
      })),
    ),
    [outputs, setOutputs] = useState<Output[]>([]),
    [adding, setAdding] = useState<Output | null>(null),
    [source, setSource] = useState<string | null>(null),
    [uploading, setUploading] = useState(false),
    [localError, setLocalError] = useState(""),
    [restored, setRestored] = useState(false),
    [persisted, setPersisted] = useState(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(cache) || "null");
      if (saved) {
        if (!Array.isArray(saved.materials) || !Array.isArray(saved.outputs))
          throw Error("Invalid draft");
        setLocation(saved.location || job.source);
        setMaterials(
          job.inputs.map((input) => {
            const row = saved.materials.find(
              (row: Material) => row?.inputId === input.id,
            );
            return {
              inputId: input.id,
              unused: String(row?.unused ?? ""),
              used: "0",
              scrap: "0",
            };
          }),
        );
        setOutputs(
          saved.outputs.filter(
            (output: Output) =>
              output &&
              typeof output.id === "string" &&
              typeof output.name === "string" &&
              Number.isFinite(output.quantity) &&
              output.quantity > 0 &&
              ["wip", "finished"].includes(output.stage),
          ),
        );
      }
    } catch {
      setLocalError("Could not restore this device receipt.");
    }
    setRestored(true);
  }, [cache, job.source,job.inputs]);
  useEffect(() => {
    if (!restored) return;
    try {
      localStorage.setItem(
        cache,
        JSON.stringify({ location, materials, outputs }),
      );
      setPersisted(true);
    } catch {
      setPersisted(false);
      setLocalError(
        "Receipt recovery storage unavailable. Keep this page open.",
      );
    }
  }, [cache, location, materials, outputs, restored]);
  const patch = (id: string, key: "unused" | "used" | "scrap", value: string) =>
    setMaterials((current) =>
      current.map((row) =>
        row.inputId === id ? { ...row, [key]: value } : row,
      ),
    );
  async function upload(file: File) {
    if (!adding) return;
    setUploading(true);
    setLocalError("");
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch(
          `/api/production/media?${new URLSearchParams({ entity: job.entity, job: job.id })}`,
          { method: "POST", body: form },
        ),
        body = await response.json();
      if (!response.ok) throw Error(body.error || "Photo upload failed");
      setAdding((current) =>
        current ? { ...current, photo: body.url } : null,
      );
    } catch (e) {
      setLocalError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }
  const reconciled = () =>
    job.inputs.map((input) => ({
      inputId: input.id,
      ...closedSource(
        materialRemaining(input),
        materials.find((row) => row.inputId === input.id)?.unused,
        input.unit,
      ),
    }));
  let valid = true;
  try {
    const rows = reconciled();
    if (outputs.length && !rows.some((row) => row.used > 0)) valid = false;
  } catch {
    valid = false;
  }
  const changed = job.inputs.some((input) => materialRemaining(input) > 0);
  const receiptPayload=()=>({location,finalReceipt:true,reconciliation:'closed',materials:reconciled(),outputs});
  async function confirm(){if(await record(receiptPayload())){try{localStorage.removeItem(cache);}catch{}onClose();}}
  if(review)return <ProductionFlow label="Review Job Receive" onClose={()=>{if(!disabled&&!uncertain)setReview(false);}} locked={disabled||uncertain}><header className="final-task-header"><button aria-label="Back to edit" disabled={disabled||uncertain} onClick={()=>setReview(false)}><img src="/approved/icons/people-back.svg" width="20" height="20" alt=""/></button><h1>Job Receive</h1></header><div className="pr-flow-body final-receive-summary"><h2>Review received items</h2><p>{job.reference} · No stock moved yet</p>{job.inputs.map(input=>{const row=reconciled().find(r=>r.inputId===input.id)!;return <section className="final-receive-card" key={input.id}><strong>{input.name}</strong><p>{materialRemaining(input)} {input.unit} given</p><p>Came back {row.unused} {input.unit} · Consumed {row.used} {input.unit}</p></section>;})}{outputs.map(output=><section className="final-receive-card" key={output.id}><strong>{output.name}</strong><p>{output.quantity} {output.unit} · {output.stage==='wip'?'Needs more work':'Finished'} · {output.outputStatus==='held'?'Quality hold':'Received'}</p></section>)}<p>To {places.find(p=>p.id===location)?.name}</p>{error?<p role="alert">{error}</p>:null}{uncertain?<><Button onClick={check}>Check save status</Button><Button onClick={retry}>Retry identical request</Button></>:null}</div><footer className="pr-flow-dock"><Button variant="primary" disabled={disabled||uncertain} onClick={()=>void confirm()}>Confirm Job Receive</Button><Button disabled={disabled||uncertain} onClick={()=>setReview(false)}>Back to edit</Button></footer></ProductionFlow>;
  return (
    <ProductionFlow
      label="Job Receive"
      onClose={onClose}
      locked={disabled || uploading}
    >
      <header className="pr-flow-header">
        <button
          aria-label="Back from Job Receive"
          disabled={disabled || uploading}
          onClick={onClose}
        >
          <ChevronLeft size={19} />
        </button>
        <h2>Job Receive</h2>
      </header>
      <div className="pr-flow-body pr-receive-body">
        <div className="pr-detail-facts">
          <div>
            <span>
              {job.reference} ·{" "}
              {data.workers.find((worker) => worker.id === job.worker)?.name ||
                "Karigar"}
            </span>
            <button type="button" disabled={disabled} onClick={onClose}>
              View issue ›
            </button>
          </div>
          <div>
            <span>Received on</span>
            <strong>
              {new Date().toLocaleDateString("en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })}
            </strong>
          </div>
          <div>
            <span>To godown</span>
            <PlaceSelect
              label="To godown"
              entity={job.entity}
              value={location}
              locations={places}
              onCreated={(place) => setPlaces((current) => [...current, place])}
              onChange={setLocation}
              disabled={disabled}
            />
          </div>
        </div>
        {error || localError ? (
          <p role="alert" className="pr-warning">
            {error || localError}
          </p>
        ) : null}
        {uncertain ? (
          <div className="pr-receive-retry">
            <p>
              Receipt status is not confirmed. Check or retry the identical
              request before editing.
            </p>
            <Button disabled={disabled && !uncertain} onClick={check}>
              Check save status
            </Button>
            <Button onClick={retry}>Retry identical request</Button>
          </div>
        ) : null}
        {job.orderGroups?.map((group) => (
          <section key={group.id}>
            <div
              className={
                job.orderGroups?.length === 1 ? "sr-only" : "pr-receive-order"
              }
            >
              <Photo
                src={
                  data.products.find(
                    (product) =>
                      product.id === group.snapshot.items[0]?.productId,
                  )?.metadata?.thumbnail_url
                }
              />
              <div>
                <strong>
                  {group.snapshot.name || group.snapshot.items[0]?.description}
                </strong>
                <small>{group.snapshot.reference}</small>
              </div>
            </div>
            <div className="pr-detail-order">
              <h3 className="sr-only">Sources</h3>
              {job.inputs
                .filter((input) => input.orderGroupId === group.id)
                .map((input) => {
                  const row = materials.find(
                    (row) => row.inputId === input.id,
                  )!;
                  const given = materialRemaining(input);
                  let consumed: number | null = null;
                  try {
                    consumed = closedSource(given, row.unused, input.unit).used;
                  } catch {}
                  return (
                    <fieldset
                      className="pr-receive-material"
                      disabled={disabled || uncertain}
                      key={input.id}
                    >
                      <strong>{input.name}</strong>
                      <div className="wf-review-row"><small>Given · {given} {input.unit}</small><button type="button" className="wf-text-action" onClick={() => setSource(input.id)}>Source ›</button></div>
                      <div className="pr-two">
                        <label className="pr-field">
                          Came back · {input.unit}
                          <input
                            aria-label={`Came back ${input.name}`}
                            type="number"
                            min="0"
                            step="any"
                            max={given}
                            value={row.unused}
                            onChange={(event) =>
                              patch(input.id, "unused", event.target.value)
                            }
                          />
                        </label>
                        <div className="pr-consumed">
                          <span>Consumed · {input.unit}</span>
                          <output>{consumed ?? "Review quantity"}</output>
                        </div>
                      </div>
                    </fieldset>
                  );
                })}
              <Button
                disabled={disabled || uncertain}
                onClick={() => {
                  setMaterials((current) =>
                    current.map((row) => ({
                      ...row,
                      unused: String(
                        materialRemaining(
                          job.inputs.find((input) => input.id === row.inputId)!,
                        ),
                      ),
                      used: "0",
                      scrap: "0",
                    })),
                  );
                  setOutputs([]);
                }}
              >
                Receive all
              </Button>
            </div>
            <div className="pr-detail-order pr-output-card">
              <div className="pr-receive-other">
                <div>
                  <strong>New / changed items</strong>
                </div>
                <Button
                  disabled={disabled || uncertain}
                  onClick={() =>
                    setAdding({
                      id: crypto.randomUUID(),
                      orderGroupId: group.id,
                      name: "",
                      quantity: 1,
                      unit: "pcs",
                      stage: "wip",
                    })
                  }
                >
                  + Add
                </Button>
              </div>
              {outputs
                .filter((output) => output.orderGroupId === group.id)
                .map((output) => (
                  <div className="pr-detail-material" key={output.id}>
                    <div>
                      <strong>{output.name}</strong>
                      <small>
                        {output.quantity} {output.unit} ·{" "}
                        {output.stage === "wip"
                          ? "Needs more work"
                          : "Finished"}
                      </small>
                      {output.orderGroupIds?.length ? <small>Shared · allocation unresolved · {output.orderGroupIds.map(id => job.orderGroups?.find(group => group.id === id)?.snapshot.reference).join(' + ')}</small> : null}
                    </div>
                    <button className="wf-text-action" disabled={disabled || uncertain} aria-label={`Edit ${output.name}`} onClick={() => setAdding(structuredClone(output))}>Edit ›</button>
                    <button
                      disabled={disabled || uncertain}
                      aria-label={`Remove ${output.name}`}
                      onClick={() =>
                        setOutputs((rows) =>
                          rows.filter((row) => row.id !== output.id),
                        )
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              {job.outputs
                .filter(
                  (output) =>
                    output.orderGroupId === group.id && output.returned > 0,
                )
                .map((output) => (
                  <p className="pr-receive-hint" key={output.id}>
                    Previously received · {output.name} · {output.returned}{" "}
                    {output.unit}
                  </p>
                ))}
            </div>
          </section>
        ))}
      </div>
      <footer className="pr-flow-dock">
        <Button
          variant="primary"
          disabled={
            disabled ||
            uncertain ||
            !location ||
            !changed ||
            !valid ||
            !restored
          }
          onClick={()=>{if(stageOnly)void record(receiptPayload());else setReview(true);}}
        >
          {stageOnly?'Use these receipt details':'Review received items'}
        </Button>
        <Button
          disabled={disabled || uncertain || !restored || !persisted}
          onClick={onClose}
        >
          Save draft
        </Button>
      </footer>
      {adding ? (
        <Sheet
          title="Received item"
          paused={Boolean(source) || uploading}
          onClose={() => {
            if (!uploading) setAdding(null);
          }}
        >
          <div className="pr-received-item-form">
            <p className="pr-receive-hint">
              {
                job.orderGroups?.find(
                  (group) => group.id === adding.orderGroupId,
                )?.snapshot.name
              }{" "}
              ·{" "}
              {
                job.orderGroups?.find(
                  (group) => group.id === adding.orderGroupId,
                )?.snapshot.reference
              }
            </p>
            <label className="pr-field">
              Description
              <input
                placeholder="e.g. Embroidered blue kurta"
                maxLength={500}
                value={adding.name}
                onChange={(event) =>
                  setAdding({ ...adding, name: event.target.value })
                }
              />
            </label>
            {job.orderGroups && job.orderGroups.length > 1 ? <fieldset className="wf-shared-sources" disabled={disabled || uncertain}><legend>Source orders</legend>{job.orderGroups.map(group => <label key={group.id}><input type="checkbox" checked={(adding.orderGroupIds || [adding.orderGroupId]).includes(group.id)} onChange={event => {const current=adding.orderGroupIds||[adding.orderGroupId],ids=event.target.checked?[...current,group.id]:current.filter(id=>id!==group.id);if(ids.length)setAdding({...adding,orderGroupId:ids[0],orderGroupIds:ids,...(ids.length>1?{allocationStatus:'unresolved' as const}:{allocationStatus:undefined})});}}/>{group.snapshot.reference} · {group.snapshot.name}</label>)}</fieldset> : null}
            {adding.orderGroupIds && adding.orderGroupIds.length > 1 ? <><p className="wf-tax-callout">One physical output · Shared · allocation unresolved. Record it once; each source order keeps its link. No per-order cost allocation is made by this receipt.</p><button className="wf-text-action" onClick={() => setSource('all')}>Review both source material balances ›</button></> : null}
            <div className="pr-two">
              <label className="pr-field">
                Quantity
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={adding.quantity}
                  onChange={(event) =>
                    setAdding({
                      ...adding,
                      quantity: Number(event.target.value),
                    })
                  }
                />
              </label>
              <label className="pr-field">
                Unit
                <select
                  value={adding.unit}
                  onChange={(event) =>
                    setAdding({ ...adding, unit: event.target.value })
                  }
                >
                  {["pcs", "m", "sets", "kg"].map((unit) => (
                    <option key={unit}>{unit}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="pr-field">
              Work status
              <select
                value={adding.stage}
                onChange={(event) =>
                  setAdding({
                    ...adding,
                    stage: event.target.value as Output["stage"],
                  })
                }
              >
                <option value="wip">Needs more work</option>
                <option value="finished">Finished</option>
              </select>
            </label>
            {adding.stage === "finished" ? (
              <OutputVariantPicker
                entity={job.entity}
                value={adding.productId || ""}
                onChange={(id) => setAdding({ ...adding, productId: id })}
              />
            ) : null}
            <label className="pr-field">
              Availability
              <select
                value={adding.outputStatus || "available"}
                onChange={(event) =>
                  setAdding({
                    ...adding,
                    outputStatus: event.target.value as Output["outputStatus"],
                  })
                }
              >
                <option value="available">Received</option>
                <option value="held">Quality hold</option>
              </select>
            </label>
            <label className="pr-field">
              Photo (optional)
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={uploading}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void upload(file);
                }}
              />
            </label>
            {uploading ? (
              <p role="status">Saving photo privately…</p>
            ) : adding.photo ? (
              <p className="pr-receive-hint">Photo attached</p>
            ) : null}
            <div className="pr-received-item-actions">
              <Button disabled={uploading} onClick={() => setAdding(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={
                  uploading ||
                  !adding.name.trim() ||
                  !Number.isFinite(adding.quantity) ||
                  adding.quantity <= 0 ||
                  (adding.stage === "finished" && !adding.productId)
                }
                onClick={() => {
                  setOutputs((current) => current.some(output => output.id === adding.id) ? current.map(output => output.id === adding.id ? adding : output) : [...current, adding]);
                  setAdding(null);
                }}
              >
                {outputs.some(output => output.id === adding.id) ? "Save to receipt" : "Add to receipt"}
              </Button>
            </div>
          </div>
        </Sheet>
      ) : null}
      {source ? <Sheet title="Source material" onClose={() => setSource(null)}>{job.inputs.filter(input => source==='all' || input.id === source).map(input => <section className="wf-review-card" key={input.id}><strong>{input.name}</strong><small>{input.code || "Code not set"}</small><div className="wf-review-row"><span>Originally given</span><strong>{input.quantity} {input.unit}</strong></div><div className="wf-review-row"><span>Remaining with worker</span><strong>{materialRemaining(input)} {input.unit}</strong></div><small>{job.orderGroups?.find(group => group.id === input.orderGroupId)?.snapshot.reference} · {job.reference}</small><p className="wf-caption">Came back is recorded in the original unit. Given − Came back = Consumed; a changed output is recorded separately, never converted into the original unit.</p></section>)}</Sheet> : null}
    </ProductionFlow>
  );
}
