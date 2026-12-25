"use client";
import { useEffect, useState } from "react";
import type { CatalogueView } from "@/lib/app-checks/catalogue";
import { CATALOGUE_LIMIT } from "@/lib/app-checks/catalogue-limit";
import { useCheck, useChecksOn } from "@/lib/app-checks/use-check";
import { downloadFiles } from "@/lib/share/native";
import { Button } from "../ui";
import { CheckPage, CheckRow, CheckSection, CheckValue } from "./CheckViews";
import "./catalogue.css";

const designs = (count: number) => `${count.toLocaleString("en-IN")} ${count === 1 ? "design" : "designs"}`;

/** One row on Items. The designs are counted only when it is opened, so Items itself stays as quick as before. */
export function ShareCatalogue({ entity }: { entity: string }) {
  const on = useChecksOn(entity);
  const [open, setOpen] = useState(false);
  if (!on) return null;
  return <>
    <CheckRow title="Share a catalogue" detail="A PDF with wholesale prices" onOpen={() => setOpen(true)} />
    {open ? <OpenCatalogue entity={entity} onClose={() => setOpen(false)} /> : null}
  </>;
}

function OpenCatalogue({ entity, onClose }: { entity: string; onClose: () => void }) {
  const { data, loading, failed, retry } = useCheck<CatalogueView>("catalogue", entity, {});
  if (data?.ready) return <CataloguePage view={data} entity={entity} onClose={onClose} />;
  return <CheckPage title="Share a catalogue" context="Wholesale prices" onClose={onClose}
    footer={failed ? <Button variant="primary" onClick={retry}>Try again</Button> : undefined}>
    {loading ? <p role="status">Checking your designs…</p>
      : failed ? <p role="alert">Your designs could not be checked.</p>
      : <p>{data ? "No design is ready yet." : "No catalogue can be made for this branch yet."}</p>}
    {data?.leftOut.length ? <CheckSection heading="Left out">
      <dl>{data.leftOut.map((row) => <CheckValue key={row.label} label={row.label} value={designs(row.designs)} />)}</dl>
    </CheckSection> : null}
  </CheckPage>;
}

function CataloguePage({ view, entity, onClose }: { view: CatalogueView; entity: string; onClose: () => void }) {
  const [chosen, setChosen] = useState(() => view.designs.slice(0, CATALOGUE_LIMIT).map((design) => design.id));
  const [choosing, setChoosing] = useState(false);
  const [state, setState] = useState<{ busy?: boolean; error?: string; file?: File; url?: string }>({});
  const url = state.url;
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  async function preview() {
    setState({ busy: true });
    try {
      const response = await fetch("/api/checks/catalogue-pdf", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entity, designs: chosen }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw Error(body?.error || "The catalogue could not be made. Try again.");
      }
      const name = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] || "catalogue.pdf";
      const file = new File([await response.blob()], name, { type: "application/pdf" });
      const link = URL.createObjectURL(file);
      setState({ file, url: link });
      // Phones often block a page opened after a wait; Open PDF stays on the screen for them.
      window.open(link, "_blank", "noopener");
    } catch (error) {
      setState({ error: error instanceof TypeError ? "No connection. Try again." : error instanceof Error ? error.message : "Try again." });
    }
  }
  const choose = (id: string, on: boolean) => {
    setState({}); // A PDF made for another choice is never offered.
    setChosen((ids) => (on ? [...ids, id] : ids.filter((other) => other !== id)));
  };

  if (choosing) return <CheckPage key="choose" title="Choose designs" context={`${chosen.length} of ${designs(view.ready)}`} onClose={() => setChoosing(false)}
    footer={<Button variant="primary" onClick={() => setChoosing(false)}>Done</Button>}>
    {view.ready > CATALOGUE_LIMIT ? <p>One catalogue holds up to {CATALOGUE_LIMIT} designs.</p> : null}
    <div>{view.designs.map((design) => {
      const on = chosen.includes(design.id);
      return <label className="tf-check-choice" key={design.id}>
        <input type="checkbox" checked={on} disabled={!on && chosen.length >= CATALOGUE_LIMIT} onChange={(event) => choose(design.id, event.target.checked)} />
        <span><strong>{design.name}</strong><small>{design.detail}</small></span>
      </label>;
    })}</div>
  </CheckPage>;

  return <CheckPage key="share" title="Share a catalogue" context="Wholesale prices" onClose={onClose}
    footer={<>
      {state.url
        ? <a className="tf-button tf-primary" href={state.url} target="_blank" rel="noopener">Open PDF</a>
        : <Button variant="primary" disabled={state.busy || !chosen.length} onClick={() => void preview()}>{state.busy ? "Making the PDF…" : "Preview PDF"}</Button>}
      {state.file ? <Button onClick={() => downloadFiles([state.file!])}>Save PDF</Button> : null}
      <Button disabled={state.busy} onClick={() => setChoosing(true)}>Choose designs</Button>
    </>}>
    <dl className="tf-check-catalogue">
      <CheckValue label="Ready to share" value={designs(view.ready)} />
      {chosen.length !== view.ready ? <CheckValue label="In this catalogue" value={designs(chosen.length)} /> : null}
    </dl>
    {view.leftOut.length ? <CheckSection heading="Left out">
      <dl>{view.leftOut.map((row) => <CheckValue key={row.label} label={row.label} value={designs(row.designs)} />)}</dl>
    </CheckSection> : null}
    <CheckSection heading="On each page">
      <dl><CheckValue label="Price" value="Wholesale, with GST" /><CheckValue label="Smallest order" value="Ask us" /></dl>
    </CheckSection>
    {view.note ? <p>{view.note}</p> : null}
    <p>Pieces in stock are not promised in the catalogue.</p>
    {state.error ? <p role="alert">{state.error}</p> : null}
    {state.file ? <p role="status">Your PDF is ready. Send it yourself: Threadflo does not send or keep it.</p> : null}
  </CheckPage>;
}
