"use client";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { Camera, Images } from "lucide-react";
import { movedBox, PHOTO_MOST, plural, START_BOX, type Box, type Handle, type PhotoSearchChange, type Prepared } from "@/lib/photo-search/model";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { Alert, Button } from "../ui";
import "./photo-search.css";
/**
 * Find from a photo (docs/integrations/photo-search.md): the parts its two screens share. Off unless the business is named
 * in THREADFLO_PHOTO_SEARCH and a fingerprint model is set up. None of these screens is in Figma yet.
 */
export const usePhotoSearchOn = () => useWorkspaceBootstrap().data?.photoSearch === true;
export const wrong = (e: unknown) => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");
/** One question to the server. With no change it reads what customers showed lately. */
export async function askPhotoSearch<T>(entity: string, change: PhotoSearchChange | null, signal?: AbortSignal): Promise<T> {
  const response = await fetch(change ? "/api/photo-search" : `/api/photo-search?${new URLSearchParams({ entity })}`, change ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entity, ...change }), signal } : { cache: "no-store", signal });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw Error(body?.error || "That did not work. Try again.");
  return body as T;
}
export const dayWords = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export type Ready = { /** Item photos that can be searched, or null until the first answer. */ ready: number | null; working: boolean; problem: string };
/**
 * Gets the shop's item photos ready to be searched while a screen that needs them is open: the newest items every time, and
 * the whole list once a day on this phone. A search works meanwhile on the photos that are ready.
 */
export function usePhotosReady(entity: string, on: boolean): Ready {
  const [state, setState] = useState<Ready>({ ready: null, working: false, problem: "" });
  useEffect(() => {
    if (!entity || !on) return;
    const controller = new AbortController(), key = `threadflo:photo-search:pass:${entity}`;
    let whole = true; try { whole = Date.now() - Number(localStorage.getItem(key) || 0) > 86_400_000; } catch { /* Then the whole list is gone through. */ }
    setState({ ready: null, working: true, problem: "" });
    void (async () => {
      try {
        for (let from: number | null = 0, stuck = 0; from !== null; ) {
          const page: Prepared = await askPhotoSearch<Prepared>(entity, { do: "prepare", from }, controller.signal);
          setState({ ready: page.ready, working: true, problem: "" });
          // The same page twice with nothing made means the photos are not getting through.
          stuck = page.next === from && !page.made ? stuck + 1 : 0; if (stuck > 1) throw Error("Your item photos are taking too long to get ready. Try again in a while.");
          from = whole ? page.next : null;
        }
        if (whole) try { localStorage.setItem(key, String(Date.now())); } catch { /* It is gone through again next time. */ }
        setState((now) => ({ ...now, working: false }));
      } catch (e) { if (!controller.signal.aborted) setState((now) => ({ ...now, working: false, problem: wrong(e) })); }
    })();
    return () => controller.abort();
  }, [entity, on]);
  return state;
}
/** How many item photos can be searched, said once and plainly. */
export function ReadyNote({ state }: { state: Ready }) {
  if (state.problem) return <p className="ps-note" role="status">{state.problem}</p>;
  if (state.ready === null) return state.working ? <p className="ps-note" role="status">Checking your item photos…</p> : null;
  if (state.working) return <p className="ps-note" role="status">Getting your item photos ready. {plural(state.ready, "photo")} so far, and you can search those now.</p>;
  return <p className="ps-note" role="status">{state.ready ? `${plural(state.ready, "item photo")} can be searched.` : "None of your items has a photo that can be searched yet. Add photos to your items first."}</p>;
}

/** The part inside the box, no larger than the server needs, as a JPEG the phone can send. */
function cropped(image: HTMLImageElement, box: Box): string {
  const left = Math.round(box.x * image.naturalWidth), top = Math.round(box.y * image.naturalHeight), width = Math.max(1, Math.round(box.w * image.naturalWidth)), height = Math.max(1, Math.round(box.h * image.naturalHeight));
  const scale = Math.min(1, 1024 / Math.max(width, height)), canvas = document.createElement("canvas"), draw = canvas.getContext("2d");
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
  if (!draw) throw Error("This phone could not prepare the photo. Try again.");
  draw.fillStyle = "#fff"; draw.fillRect(0, 0, canvas.width, canvas.height); draw.drawImage(image, left, top, width, height, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.86, 0.7, 0.5]) { const made = canvas.toDataURL("image/jpeg", quality); if (made.startsWith("data:image/jpeg") && made.length <= PHOTO_MOST) return made; }
  throw Error("That photo is too large. Take it again, closer to the garment.");
}
const CORNERS: [Exclude<Handle, "move">, string][] = [["nw", "Top left corner"], ["ne", "Top right corner"], ["sw", "Bottom left corner"], ["se", "Bottom right corner"]];
/** The photo with a box on it. A finger moves the box or pulls a corner; so do the arrow keys. */
function Crop({ src, box, change, image }: { src: string; box: Box; change: (box: Box) => void; image: RefObject<HTMLImageElement> }) {
  const frame = useRef<HTMLDivElement>(null), drag = useRef<{ pointer: number; handle: Handle; from: Box; x: number; y: number } | null>(null);
  const down = (handle: Handle) => (e: PointerEvent<HTMLElement>) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { pointer: e.pointerId, handle, from: box, x: e.clientX, y: e.clientY }; };
  const move = (e: PointerEvent<HTMLElement>) => { const held = drag.current, size = frame.current?.getBoundingClientRect(); if (!held || held.pointer !== e.pointerId || !size?.width || !size.height) return; change(movedBox(held.from, held.handle, (e.clientX - held.x) / size.width, (e.clientY - held.y) / size.height)); };
  const up = (e: PointerEvent<HTMLElement>) => { if (drag.current?.pointer === e.pointerId) drag.current = null; };
  const key = (handle: Handle) => (e: KeyboardEvent<HTMLElement>) => {
    const step = e.shiftKey ? 0.1 : 0.02, by = e.key === "ArrowLeft" ? [-step, 0] : e.key === "ArrowRight" ? [step, 0] : e.key === "ArrowUp" ? [0, -step] : e.key === "ArrowDown" ? [0, step] : null; if (!by) return;
    e.preventDefault(); e.stopPropagation(); change(movedBox(box, handle, by[0], by[1]));
  };
  const held = (handle: Handle) => ({ onPointerDown: down(handle), onPointerMove: move, onPointerUp: up, onPointerCancel: up, onKeyDown: key(handle) });
  return <div className="ps-crop-wrap"><div className="ps-crop" ref={frame}>
    <img ref={image} src={src} alt="The photo you chose" draggable={false} />
    <div className="ps-crop-box" role="group" aria-label="The part to keep. Arrow keys move it." tabIndex={0} style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} {...held("move")}>
      {CORNERS.map(([corner, label]) => <button key={corner} type="button" className="ps-crop-handle" data-corner={corner} aria-label={`${label}. Arrow keys move it.`} {...held(corner)} />)}
    </div>
  </div></div>;
}

/**
 * Take or choose a photo, then keep only the part with the garment in it. The photo stays on the phone until the button is
 * pressed. `start` is a picture already taken, such as the one the scanner's camera showed.
 */
export function PhotoPick({ lead, action, busy, start = null, onPhoto }: { lead: string; action: string; busy: boolean; start?: string | null; onPhoto: (photo: string) => void }) {
  const [source, setSource] = useState<string | null>(start), [box, setBox] = useState<Box>(START_BOX), [problem, setProblem] = useState(""), image = useRef<HTMLImageElement>(null), camera = useRef<HTMLInputElement>(null), files = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (source?.startsWith("blob:")) URL.revokeObjectURL(source); }, [source]);
  const chosen = (file?: File) => {
    if (!file) return; setProblem("");
    const url = URL.createObjectURL(file), probe = new Image();
    probe.onload = () => { setBox(START_BOX); setSource(url); };
    probe.onerror = () => { URL.revokeObjectURL(url); setProblem("This phone could not open that photo. Take a screenshot of it and choose that."); };
    probe.src = url;
  };
  const use = () => { setProblem(""); try { if (image.current) onPhoto(cropped(image.current, box)); } catch (e) { setProblem(wrong(e)); } };
  return <div className="ps-pick">
    <input ref={camera} className="ps-file" type="file" accept="image/*" capture="environment" tabIndex={-1} aria-hidden="true" onChange={(e) => { chosen(e.target.files?.[0]); e.target.value = ""; }} />
    <input ref={files} className="ps-file" type="file" accept="image/*" tabIndex={-1} aria-hidden="true" onChange={(e) => { chosen(e.target.files?.[0]); e.target.value = ""; }} />
    {problem ? <Alert title={problem} tone="urgent" /> : null}
    {source ? <>
      <p className="ps-lead">Keep only the garment inside the box. Pull a corner to change it.</p>
      <Crop src={source} box={box} change={setBox} image={image} />
      <Button variant="primary" loading={busy} onClick={use}>{action}</Button>
      <Button disabled={busy} onClick={() => setSource(null)}>Another photo</Button>
    </> : <>
      <p className="ps-lead">{lead}</p>
      <Button variant="primary" onClick={() => camera.current?.click()}><Camera aria-hidden="true" />Take a photo</Button>
      <Button onClick={() => files.current?.click()}><Images aria-hidden="true" />Choose a photo</Button>
    </>}
  </div>;
}
