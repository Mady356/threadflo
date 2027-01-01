"use client";
import { fullPieceCode } from "@/lib/scanner/piece-code";
import { nextZoom, zoomLabel } from "@/lib/scanner/camera-controls";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, Flashlight, FlashlightOff } from "lucide-react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import {
  lookupLabel,
  handOffResolution,
  type Resolution,
  type ScanWorkflow,
} from "@/lib/scanner/identity";
import { useLabelCamera } from "../scanner/useLabelCamera";
import { Button } from "../threadflo/ui";
import "../scanner/scanner.css";

export type ScanAction = {
  label: string;
  accessibleLabel?: string;
  run: (signal: AbortSignal) => Promise<ScanPanel>;
  secondary?: boolean;
};
export type ScanPanel = {
  kind:
    | "match"
    | "choice"
    | "selection"
    | "added"
    | "duplicate"
    | "ineligible"
    | "ambiguous"
    | "unknown"
    | "failure"
    | "suggestion"
    | "opening"
    | "save_problem";
  title: string;
  eyebrow?: string;
  detail?: string;
  itemCode?: string;
  meta?: string;
  actions?: ScanAction[];
  recordPath?: string;
  rows?: { id: string; title: string; detail: string; action: ScanAction }[];
  colour?: { value: string; set: (value: string) => void };
};
type Props = {
  open: boolean;
  onClose: () => void;
  title?: string;
  manualPlaceholder?: string;
  workflow?: ScanWorkflow;
  entity?: string;
  initialCode?: string;
  autoLookup?: boolean;
  context?: string;
  resolve?: (code: string, signal: AbortSignal) => Promise<ScanPanel>;
  onScanValue?: (
    value: string,
    signal: AbortSignal,
  ) => Promise<boolean | ScanPanel>;
  sale?: {
    lines: { id: string; name: string; detail: string }[];
    count: string;
  };
  keepScanning?: boolean;
  reviewOnly?: boolean;
  /**
   * One more thing this camera can do, such as finding pieces from a photo. `take` gets the picture the camera shows at
   * that moment, or null when the camera is not running.
   */
  photo?: { label: string; take: (picture: string | null) => void };
  renderPresentation?: (controls: {
    cameraArea: ReactNode;
    cameraIdle: boolean;
    startCamera: () => Promise<void>;
    status: string;
    manualCode: string;
    setManualCode: (v: string) => void;
    lookup: () => Promise<boolean>;
  }) => ReactNode;
};

const titles = {
  find: "Find product or item",
  production: "Scan for Production",
  sales: "Scan for Sales",
};
const instructions = {
  find: "Scan a product or stock label to open its matching record.",
  production:
    "Scan an item label to open that item. Job slips open their matching job.",
  sales:
    "Find an item or piece for this sale. You’ll confirm before it is added.",
};
export function resolutionPanel(
  result: Exclude<Resolution, { kind: "match" }>,
  input: string,
  resolve: (s: string, signal: AbortSignal) => Promise<ScanPanel>,
): ScanPanel {
  if (result.kind === "suggestion")
    return {
      kind: "suggestion",
      title: "Did you mean?",
      detail: result.name,
      meta: result.code,
      actions: [
        { label: "Use code", run: (signal) => resolve(result.code, signal) },
      ],
    };
  return result.kind === "ambiguous"
    ? {
        kind: "ambiguous",
        title: "Several records match",
        detail:
          "Check the full printed code or choose the record in the catalogue.",
      }
    : {
        kind: "unknown",
        title: "Code not found",
        detail: input,
        meta: "Check the full label or enter the item code.",
      };
}
export function ProductCodeScannerDialog(props: Props) {
  return props.open ? <ScannerSession {...props} /> : null;
}
function ScannerSession({
  onClose,
  onScanValue,
  workflow = "find",
  initialCode = "",
  autoLookup = false,
  context,
  entity: requestedEntity,
  resolve,
  sale,
  keepScanning,
  reviewOnly,
  renderPresentation,
  title,
  manualPlaceholder,
  photo,
}: Props) {
  const router = useRouter(),
    bootstrap = useWorkspaceBootstrap(),
    entity = requestedEntity || bootstrap.data?.activeEntityId || "";
  const waitingForScope = !onScanValue && !resolve && !entity && !bootstrap.error;
  const custom = Boolean(onScanValue),
    heading = custom ? title || "Scan item label" : titles[workflow];
  const [code, setCode] = useState(initialCode),
    [panel, setPanel] = useState<ScanPanel | null>(null);
  const [last, setLast] = useState(
    initialCode
      ? { title: "Last label", detail: initialCode }
      : (null as { title: string; detail: string } | null),
  );
  const [viewingSale, setViewingSale] = useState(false);
  const [pending, setPending] = useState(""),
    [typing, setTyping] = useState(false);
  const [colour, setColour] = useState(""),
    [labelCount, setLabelCount] = useState(0);
  const controller = useRef<AbortController | null>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const read = useRef<(v: string) => void>(() => {}),
    sourceResult = useRef<ScanPanel | null>(null);
  const camera = useLabelCamera(
    !viewingSale,
    Boolean(
      viewingSale ||
      waitingForScope ||
      pending ||
      typing ||
      (panel && panel.kind !== "added" && panel.kind !== "duplicate"),
    ),
    (value) => read.current(value),
  );
  function cancel() {
    controller.current?.abort();
    controller.current = null;
    setPending("");
  }
  function edit(value: string) {
    cancel();
    setCode(value);
    setPanel(null);
    setColour("");
    sourceResult.current = null;
  }
  function close() {
    cancel();
    camera.stop();
    onClose();
  }
  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    return () => {
      controller.current?.abort();
      node?.close();
    };
  }, []);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [entity, workflow],
  );
  useEffect(() => {
    const node = dialog.current,
      viewport = window.visualViewport;
    if (!node || !viewport) return;
    const resize = () => {
      node.style.setProperty(
        "--scanner-viewport-height",
        viewport.height + "px",
      );
      node.style.setProperty(
        "--scanner-viewport-top",
        viewport.offsetTop + "px",
      );
    };
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
    };
  }, []);
  async function lookup(
    scanned: string,
    signal: AbortSignal,
  ): Promise<ScanPanel> {
    // A short label code becomes the piece's permanent code here, once, for every screen that scans.
    const input = await fullPieceCode(scanned, signal);
    if (resolve) return resolve(input, signal);
    if (onScanValue) {
      const ok = await onScanValue(input, signal);
      if (typeof ok === "object") return ok;
      if (!ok)
        return {
          kind: "ineligible",
          title: "Label unavailable for this operation",
          detail: "Check the original record and selected stock.",
        };
      if (!signal.aborted && !keepScanning && !reviewOnly) onClose();
      return {
        kind: reviewOnly ? "match" : "added",
        title: reviewOnly ? "Match found" : "Label selected",
        detail: input,
      };
    }
    if (!entity)
      throw Error(
        "Could not check the code. Reopen the workspace and try again.",
      );
    const result = await lookupLabel(workflow, entity, input, signal);
    if (result.kind !== "match") return resolutionPanel(result, input, lookup);
    const r = result.record;
    if (r.kind !== "job") handOffResolution(workflow, entity, input, result);
    const path =
      r.kind === "job"
        ? "/production?" + new URLSearchParams({ entity, job: r.id })
        : "/scan/item/" +
          encodeURIComponent(r.id) +
          "?" +
          new URLSearchParams({ workflow, entity, code: input });
    return {
      kind: "opening",
      title: r.kind === "job" ? "Opening job…" : "Opening item…",
      detail: r.name,
      recordPath: path,
    };
  }
  async function perform(
    input: string,
    run: (signal: AbortSignal) => Promise<ScanPanel>,
    message: string,
  ) {
    if (!input || controller.current) return false;
    const task = new AbortController();
    controller.current = task;
    setPending(message);
    setTyping(false);
    try {
      const next = await run(task.signal);
      if (task.signal.aborted || controller.current !== task) return false;
      if (next.kind === "choice") sourceResult.current = next;
      setPanel(next);
      if (next.kind !== "added") setLast({ title: next.title, detail: input });
      if (next.kind === "added") {
        setLast({ title: "Added", detail: next.detail || input });
        if (workflow === "sales") setCode("");
        setLabelCount((n) => n + 1);
        navigator.vibrate?.(40);
      }
      if (next.recordPath) {
        const origin = new URL(window.location.href);
        if (workflow === "find" && origin.pathname !== "/scan") {
          const caller = origin.pathname + origin.search;
          origin.pathname = "/scan";
          origin.search = "";
          origin.searchParams.set("backTo", caller);
        }
        origin.searchParams.set("scanLabel", input);
        origin.searchParams.delete("code");
        window.history.replaceState(window.history.state, "", origin);
        const target = new URL(next.recordPath, origin);
        target.searchParams.set("fromScanner", origin.pathname + origin.search);
        camera.stop();
        if (target.pathname === origin.pathname)
          window.location.assign(target.pathname + target.search);
        else router.push(target.pathname + target.search);
      }
      return !["unknown", "failure", "ineligible", "ambiguous"].includes(
        next.kind,
      );
    } catch (e) {
      if (task.signal.aborted || controller.current !== task) return false;
      const title =
        message === "Adding…"
          ? "Could not add to sale"
          : "Could not check the code";
      setLast({ title, detail: input });
      setPanel({
        kind: "failure",
        title,
        detail:
          e instanceof Error
            ? e.message
            : "Check your connection and try again.",
      });
      return false;
    } finally {
      if (controller.current === task) {
        controller.current = null;
        setPending("");
      }
    }
  }
  function find(value: string) {
    if (waitingForScope) return Promise.resolve(false);
    if (!controller.current) {
      setCode(value);
      setPanel(null);
      setColour("");
    }
    return perform(
      value,
      (signal) => lookup(value, signal),
      "Looking up code…",
    );
  }
  read.current = (value) => {
    void find(value);
  };
  useEffect(() => {
    if (!autoLookup || !entity || !initialCode) return;
    const start = setTimeout(() => read.current(initialCode), 0);
    return () => clearTimeout(start);
  }, [autoLookup, entity, initialCode]);
  const paused = Boolean(
    typing ||
    pending ||
    (panel && panel.kind !== "added" && panel.kind !== "duplicate"),
  );
  const state = camera.state;
  const nextLabel =
    state === "active" &&
    (panel?.kind === "added" || panel?.kind === "duplicate");
  const initialResult =
    state === "denied"
      ? {
          title: "Manual entry still works",
          detail: "Your code and current work are kept.",
        }
      : state === "unsupported"
        ? {
            title: "Manual entry is ready",
            detail: "Enter the printed code below to continue.",
          }
        : state === "active"
          ? {
              title: "Ready to read a label",
              detail: "The full printed code is accepted.",
            }
          : {
              title: "No code checked yet",
              detail: "The last code and its result stay here.",
            };
  const cameraTitle =
    state === "denied"
      ? "Camera access is off"
      : state === "unsupported"
        ? "Live scanning unavailable"
        : state === "interrupted"
          ? "Camera interrupted"
          : state === "starting"
            ? "Starting camera…"
            : state === "active"
              ? nextLabel
                ? "Ready for the next label"
                : "Camera on · scanning automatically"
              : "Camera off · example label";
  const cameraText =
    state === "denied"
      ? "Allow camera access for Threadflo in browser or device settings, then try again."
      : state === "unsupported"
        ? "This device cannot use the camera scanner. Enter the printed code below."
        : state === "interrupted"
          ? "Check that the camera is available, then try again."
          : "Scan the barcode or type the full label";
  const cameraArea = (
    <section
      className={
        "label-camera" +
        (paused
          ? " label-camera-paused"
          : nextLabel
            ? " label-camera-ready"
            : "")
      }
      aria-label="Label camera"
    >
      <video
        ref={camera.video}
        autoPlay
        muted
        playsInline
        hidden={paused || (state !== "active" && state !== "starting")}
      />
      {state === "active" && camera.controls.torch && (
        <button
          type="button"
          className="label-camera-control label-camera-torch"
          aria-label="Torch"
          aria-pressed={camera.torchOn}
          title={camera.torchOn ? "Turn torch off" : "Turn torch on"}
          onClick={() => void camera.toggleTorch()}
        >
          {camera.torchOn ? (
            <Flashlight size={20} aria-hidden="true" />
          ) : (
            <FlashlightOff size={20} aria-hidden="true" />
          )}
        </button>
      )}
      {state === "active" && camera.controls.zoomLevels.length > 1 && (
        <button
          type="button"
          className="label-camera-control label-camera-zoom"
          aria-label={
            "Zoom " +
            zoomLabel(camera.controls, camera.zoom) +
            ". Change to " +
            zoomLabel(camera.controls, nextZoom(camera.controls, camera.zoom))
          }
          onClick={() => void camera.cycleZoom()}
        >
          {zoomLabel(camera.controls, camera.zoom)}
        </button>
      )}
      {paused ? (
        <>
          <span>Camera paused</span>
          <span>Finish this result or scan another label</span>
        </>
      ) : (
        <>
          <span>{cameraTitle}</span>
          {state === "idle" && (
            <div className="label-example">
              <strong>Fictional saree A</strong>
              <small>Item code FIC-A-01</small>
              <img
                src="/approved/scanner/example-code.svg"
                alt="Example barcode"
              />
              <b>FICBARA0001</b>
            </div>
          )}
          {state === "active" ? (
            <>
              <div className="label-target" aria-hidden="true" />
              <span>
                {nextLabel
                  ? "Move the previous label out of view"
                  : "Hold the barcode inside the view"}
              </span>
            </>
          ) : (
            <span>{cameraText}</span>
          )}
          {["idle", "denied", "interrupted"].includes(state) && (
            <Button variant="primary" onClick={() => void camera.start()}>
              {state === "idle" ? "Enable camera" : "Try camera again"}
            </Button>
          )}
        </>
      )}
    </section>
  );
  const status =
    pending ||
    [panel?.title, panel?.detail].filter(Boolean).join(" · ") ||
    "Point the camera at a QR code or barcode label.";
  if (renderPresentation)
    return renderPresentation({
      cameraArea,
      cameraIdle: state === "idle",
      startCamera: camera.start,
      status,
      manualCode: code,
      setManualCode: edit,
      lookup: () => find(code),
    });
  const selecting = panel?.kind === "selection";
  function back() {
    if (viewingSale) {
      setViewingSale(false);
      return;
    }
    if (selecting) {
      if (sourceResult.current) setPanel(sourceResult.current);
      else void find(code);
      return;
    }
    close();
  }
  return (
    <dialog
      ref={dialog}
      className="label-scanner"
      aria-label={heading}
      onCancel={(e) => {
        e.preventDefault();
        if (pending === "Adding…") return;
        back();
      }}
    >
      <header>
        <button
          type="button"
          aria-label={selecting || viewingSale ? "Back" : "Close scanner"}
          onClick={back}
          disabled={pending === "Adding…"}
        >
          <ChevronLeft size={20} />
        </button>
        <h1>
          {viewingSale
            ? "Current sale"
            : selecting
              ? "Choose a piece"
              : heading}
        </h1>
      </header>
      {viewingSale && sale ? (
        <>
          <div className="label-body">
            <p>{sale.count} in this sale</p>
            {sale.lines.map((line) => (
              <div key={line.id} className="label-last">
                <strong>{line.name}</strong>
                <small>{line.detail}</small>
              </div>
            ))}
            <p>Continue checkout when you’re ready.</p>
            <Button onClick={close}>Continue to sale</Button>
          </div>
          <footer className="label-entry">
            <Button
              onClick={() => {
                setViewingSale(false);
                edit("");
              }}
            >
              Scan another item
            </Button>
          </footer>
        </>
      ) : (
        <>
          <div className="label-body">
            {selecting ? (
              <p>
                {panel.title}
                <br />
                {panel.detail}
              </p>
            ) : (
              <p>
                {context ||
                  (custom
                    ? manualPlaceholder || "Scan a label for this operation."
                    : instructions[workflow])}
              </p>
            )}
            <div hidden={selecting}>{cameraArea}</div>
            {pending && (
              <div role="status" className="label-result">
                <strong>{pending}</strong>
                <span>{code}</span>
              </div>
            )}
            {selecting && !pending && (
              <>
                {panel.rows?.map((row) => (
                  <section key={row.id} className="label-result">
                    <strong>{row.title}</strong>
                    <small className="label-row-meta">{row.detail}</small>
                    <Button
                      aria-label={row.action.accessibleLabel}
                      onClick={() =>
                        void perform(code, row.action.run, "Looking up code…")
                      }
                    >
                      {row.action.label}
                    </Button>
                  </section>
                ))}
                <p>{panel.meta}</p>
                {panel.actions?.map((a) => (
                  <Button
                    key={a.label}
                    onClick={() =>
                      void perform(code, a.run, "Looking up code…")
                    }
                  >
                    {a.label}
                  </Button>
                ))}
              </>
            )}
            {panel && !selecting && !pending && (
              <section className="label-result" aria-live="polite">
                {panel.eyebrow && <small>{panel.eyebrow}</small>}
                <h2>{panel.title}</h2>
                {panel.detail && <span>{panel.detail}</span>}
                {panel.itemCode && <small className="label-row-meta">Item code · {panel.itemCode}</small>}
                {panel.meta && <span>{panel.meta}</span>}
                {panel.colour && (
                  <label>
                    Piece colour
                    <input
                      aria-label="Piece colour"
                      value={colour}
                      onChange={(e) => {
                        setColour(e.target.value);
                        panel.colour?.set(e.target.value);
                      }}
                    />
                  </label>
                )}
                {panel.actions?.map((a) => (
                  <Button
                    key={a.accessibleLabel || a.label}
                    disabled={
                      a.label === "Add to sale" &&
                      Boolean(panel.colour) &&
                      !colour.trim()
                    }
                    aria-label={a.accessibleLabel}
                    variant={a.secondary ? "secondary" : "primary"}
                    onClick={() =>
                      void perform(
                        code,
                        a.run,
                        a.label === "Add to sale"
                          ? "Adding…"
                          : "Looking up code…",
                      )
                    }
                  >
                    {a.label}
                  </Button>
                ))}
                {panel.kind === "failure" && (
                  <Button onClick={() => void find(code)}>Try again</Button>
                )}
                {sale && ["added", "duplicate"].includes(panel.kind) && (
                  <Button
                    variant="primary"
                    onClick={() => setViewingSale(true)}
                  >
                    View sale
                  </Button>
                )}
                {[
                  "match",
                  "choice",
                  "duplicate",
                  "ineligible",
                  "added",
                ].includes(panel.kind) && (
                  <Button className="label-scan-next" onClick={() => edit("")}>
                    {sale && ["added", "duplicate"].includes(panel.kind)
                      ? "Scan next item"
                      : "Scan another label"}
                  </Button>
                )}
              </section>
            )}
            {photo && !panel && !pending && (
              <Button
                className="label-photo"
                onClick={() => {
                  // The picture on the camera now, as a JPEG. Nothing is sent from here.
                  const video = camera.video.current, canvas = document.createElement("canvas");
                  if (!video || paused || state !== "active" || !video.videoWidth) return photo.take(null);
                  canvas.width = video.videoWidth; canvas.height = video.videoHeight;
                  const draw = canvas.getContext("2d");
                  if (!draw) return photo.take(null);
                  draw.drawImage(video, 0, 0);
                  photo.take(canvas.toDataURL("image/jpeg", 0.9));
                }}
              >
                {photo.label}
              </Button>
            )}
            {(!panel || pending) && (
              <div className="label-last" role="status">
                <strong>{last?.title || initialResult.title}</strong>
                <small>{last?.detail || initialResult.detail}</small>
              </div>
            )}
            {keepScanning && custom && labelCount > 0 && (
              <small>{labelCount} selected</small>
            )}
          </div>
          {selecting ? (
            <footer className="label-entry">
              <Button onClick={back}>Back to label</Button>
            </footer>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void find(code);
              }}
              className="label-entry"
            >
              <div>
                <label>
                  Label or item code
                  <input
                    value={code}
                    placeholder={
                      manualPlaceholder ||
                      (panel?.kind === "added"
                        ? "Enter next code"
                        : "Enter the printed code")
                    }
                    onFocus={() => setTyping(true)}
                    onBlur={() => setTyping(false)}
                    onChange={(e) => edit(e.target.value)}
                    disabled={pending === "Adding…"}
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="search"
                  />
                </label>
                <Button type="submit" disabled={!code || Boolean(pending) || waitingForScope}>
                  Find
                </Button>
              </div>
              <small>
                Full code under the bars, or item code.
                <br />
                Uppercase and lowercase both work.
              </small>
            </form>
          )}
        </>
      )}
    </dialog>
  );
}
