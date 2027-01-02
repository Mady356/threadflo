"use client";
import { useEffect, useState } from "react";
import { mayCheckPieces, plural, rupees, times, type AskedLately, type Checked, type Have } from "@/lib/photo-search/model";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { Alert, Button, Photo, TaskHeader } from "../ui";
import { askPhotoSearch, dayWords, PhotoPick, ReadyNote, usePhotosReady, wrong } from "./parts";
import "./photo-search.css";

function Row({ piece, days, costs }: { piece: Have; days: number; costs: boolean }) {
  const pieces = piece.here + piece.elsewhere;
  return <li className="ps-have">
    <Photo src={piece.photo} icon={<span className="ps-bare">No photo</span>} />
    <span>
      <strong>{[piece.name, piece.colour].filter(Boolean).join(" · ")}</strong>
      <small>{[piece.price === null ? "Price not set" : rupees(piece.price), plural(pieces, "piece"), piece.since ? `since ${dayWords(piece.since)}` : ""].filter(Boolean).join(" · ")}</small>
      <small>{piece.sold ? `Sold ${piece.sold.toLocaleString("en-IN")} in the last ${days} days` : `None sold in the last ${days} days`}</small>
      {costs && piece.paid !== null ? <small>Last paid {rupees(piece.paid)}{piece.paidOn ? ` on ${dayWords(piece.paidOn)}` : ""}</small> : null}
    </span>
  </li>;
}
/**
 * The owner's check before buying (docs/integrations/photo-search.md). A photo of a piece at an expo or a supplier's, against
 * the closest pieces the shop has and how they sold, and what customers came in asking for. It states what happened and
 * leaves the buying to the owner.
 */
export function PhotoCheck() {
  const workspace = useWorkspaceBootstrap().data, entity = workspace?.activeEntityId || "", on = workspace?.photoSearch === true && mayCheckPieces(workspace.user.role), ready = usePhotosReady(entity, on);
  const [checked, setChecked] = useState<Checked | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(""), [lately, setLately] = useState<AskedLately | null>(null);
  useEffect(() => { if (!entity || !on) return; const controller = new AbortController(); askPhotoSearch<AskedLately>(entity, null, controller.signal).then(setLately).catch(() => { /* The check itself does not wait for this. */ }); return () => controller.abort(); }, [entity, on]);
  async function check(photo: string) { setBusy(true); setError(""); try { setChecked(await askPhotoSearch<Checked>(entity, { do: "check", photo })); } catch (e) { setError(wrong(e)); } finally { setBusy(false); } }
  return <section className="ps-page">
    <TaskHeader title="Check before you buy" back="/purchase" backLabel="Back to Purchase" />
    <div className="ps-body">
      {!workspace ? <p className="ps-note" role="status">Opening…</p> : !on ? <p className="ps-note">This is not available yet.</p> : <>
        {error ? <Alert title={error} tone="urgent" /> : null}
        {checked ? <>
          <div className="ps-heading"><h2>The closest pieces you have</h2><button type="button" onClick={() => setChecked(null)}>Another photo</button></div>
          {checked.have.length ? <><p className="ps-note">Closest first. How alike they are is for you to judge.</p><ul className="ps-list">{checked.have.map((piece) => <Row key={piece.id} piece={piece} days={checked.days} costs={checked.costs} />)}</ul></>
            : <p className="ps-note">{checked.ready ? "Nothing of yours is close to this." : "None of your items has a photo that can be searched yet."}</p>}
        </> : <>
          <PhotoPick lead="Take a photo of a piece you might buy. Threadflo shows the closest pieces you already have and how they sold." action="Check my stock" busy={busy} onPhoto={(photo) => void check(photo)} />
          <ReadyNote state={ready} />
        </>}
        {lately ? <>
          <h2>What customers showed</h2>
          {lately.asked ? <>
            <p className="ps-note">{plural(lately.asked, "photo")} shown in the last {lately.days} days.{lately.nothing ? ` Your staff said nothing fitted ${times(lately.nothing)}.` : ""}</p>
            <ul className="ps-list">{lately.groups.map((group) => <li key={group.words} className="ps-asked"><strong>{group.words}</strong><small>Shown {times(group.asked)}{group.nothing ? ` · nothing fitted ${times(group.nothing)}` : ""}</small></li>)}</ul>
          </> : <p className="ps-note">No customer has shown a photo in the last {lately.days} days.</p>}
        </> : null}
      </>}
    </div>
  </section>;
}
