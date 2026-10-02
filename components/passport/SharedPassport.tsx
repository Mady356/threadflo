"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from 'next/dynamic';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  X,
  Image as ImageIcon,
} from "lucide-react";
import { captureJSON } from "@/lib/smart-capture/client";
import {
  passportDetails,
  passportHistory,
  detailKey,
  label,
  type PassportData,
  type PassportStock,
} from "@/lib/passport/shared";
import type {
  ClothingProfile,
  Observation,
  Target,
} from "@/lib/smart-capture/generated/clothing-profile";
import type {
  PassportEdit,
  PassportReview,
} from "@/lib/server/passport-review";
import vocabulary from "@/lib/smart-capture/contracts/clothing-vocabulary.v1.json";
import { currentViews } from "@/lib/smart-capture/views";
const ClothingEnrichment = dynamic(()=>import('@/components/vision/ClothingEnrichment').then(m=>m.ClothingEnrichment));
const ManualClothingDetail = dynamic(()=>import('@/components/vision/ManualClothingDetail').then(m=>m.ManualClothingDetail));
import "./passport.css";

type Editor = {
  profile: ClothingProfile;
  target: Target;
  attribute: string;
  title: string;
};
const swatches: Record<string, string> = {
  red: "#af3937",
  maroon: "#80384d",
  pink: "#c7798e",
  orange: "#bd562e",
  yellow: "#ddbd54",
  gold_tone: "#ba9850",
  green: "#677e55",
  blue: "#567ba5",
  purple: "#81658e",
  brown: "#795743",
  black: "#303035",
  white: "#f7f6ee",
  grey: "#9e9da2",
  beige: "#d5c2a2",
};
export default function SharedPassport({
  productId,
  onClose,
}: {
  productId: string;
  onClose?: () => void;
}) {
  const [data, setData] = useState<PassportData | null>(null),
    [error, setError] = useState(""),
    [profileId, setProfileId] = useState(""),
    [view, setView] = useState<
      | "detail"
      | "colour"
      | "details"
      | "history"
      | "capture"
      | "manual"
      | "measurement"
    >("detail");
  const [editor, setEditor] = useState<Editor | null>(null),
    [stock, setStock] = useState<PassportStock | null>(null),
    [stockOpen, setStockOpen] = useState(false),
    [stockError, setStockError] = useState(""),
    [imageId, setImageId] = useState(""),
    [zoom, setZoom] = useState<string | null>(null),
    [photoRole, setPhotoRole] = useState("overview");
  const [colourDraft, setColourDraft] = useState<Record<string, string | null>>(
      {},
    ),
    [regionId, setRegionId] = useState(""),
    [moreColours, setMoreColours] = useState(false),
    [colourSearch, setColourSearch] = useState("");
  const [saving, setSaving] = useState(false),
    [saveError, setSaveError] = useState(""),
    [conflict, setConflict] = useState(false),
    [uncertain, setUncertain] = useState<PassportReview | null>(null);
  const [failedPhotoLinks,setFailedPhotoLinks]=useState<Set<string>>(()=>new Set());
  const root = useRef<HTMLElement>(null),
    generation = useRef(0);
  const endpoint = `/api/products/${encodeURIComponent(productId)}/passport`;
  const load = useCallback(async () => {
    const r = await captureJSON(
      `${endpoint}${profileId ? `?profile=${encodeURIComponent(profileId)}` : ""}`,
    );
    return r as unknown as PassportData;
  }, [endpoint, profileId]);
  useEffect(() => {
    const n = ++generation.current;
    let active = true;
    setData(null);
    setError("");
    void load()
      .then((d) => {
        if (active && n === generation.current) setData(d);
      })
      .catch((e) => {
        if (active && n === generation.current) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [load]);
  useEffect(() => {
    let active = true;
    setStock(null);
    setStockError("");
    void captureJSON(`${endpoint}?view=stock`, undefined, 20000)
      .then((r) => {
        if (active) setStock(r as unknown as PassportStock);
      })
      .catch((e) => {
        if (active) setStockError(e.message);
      });
    return () => {
      active = false;
    };
  }, [endpoint]);
  const dirty = Object.keys(colourDraft).length > 0 || Boolean(editor);
  const back = () => {
    if (saving) return;
    if (
      uncertain &&
      !window.confirm(
        "Save is not confirmed. Leave and check the product again before making another change?",
      )
    )
      return;
    if (dirty && !window.confirm("Discard unsaved choices?")) return;
    setColourDraft({});
    setEditor(null);
    setUncertain(null);
    setSaveError("");
    if (view !== "detail") {
      setView("detail");
      return;
    }
    if (onClose) onClose();
    else if (window.history.length > 1) window.history.back();
    else window.location.assign("/more/products");
  };
  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => {
    const dialog = root.current?.closest("dialog");
    const close = () => backRef.current();
    dialog?.addEventListener("passport-close", close);
    return () => dialog?.removeEventListener("passport-close", close);
  }, []);
  useEffect(() => {
    if (!editor && !stockOpen && !zoom) return;
    const container = root.current?.querySelector<HTMLElement>(
      zoom ? ".pp-zoom" : ".pp-shade",
    );
    const previous = document.activeElement as HTMLElement | null;
    const controls = () =>
      Array.from(
        container?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled)",
        ) || [],
      );
    controls()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (zoom) setZoom(null);
        else if (stockOpen) setStockOpen(false);
        else if (!saving && !uncertain) setEditor(null);
      }
      if (e.key === "Tab") {
        const els = controls(),
          first = els[0],
          last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      previous?.focus();
    };
  }, [editor, stockOpen, zoom, saving, uncertain]);
  const p = data?.profile,
    component = p?.components.find((c) => c.role === "primary"),
    regions = component?.region_slots || [];
  const fields = p ? passportDetails(p) : null;
  const field = (region: string, attribute: string) =>
    component
      ? detailKey(
          { component_id: component.component_id, region_id: region },
          attribute,
        )
      : "";
  const body =
    regions.find((r) => r.kind === "body" || r.kind === "front") || regions[0];
  const photos = p ? currentViews(p).filter((a) => a.kind === "image") : [];
  const selectedPhoto = photos.find((a) => a.asset_id === imageId) || photos[0];
  const photoUrl = (id: string, thumb = false) => {
    const signed=data?.photoLinks;
    if(signed&&signed.expiresAt>Date.now()&&signed.urls[id]) {
      const url=thumb?signed.urls[id].thumbnail:signed.urls[id].original;
      if(!failedPhotoLinks.has(url))return url;
    }
    return `${endpoint}/photo/${encodeURIComponent(id)}?profile=${encodeURIComponent(p?.profile_id || "")}${thumb ? "&view=thumbnail" : ""}`;
  };
  const photoFailed=(event:React.SyntheticEvent<HTMLImageElement>)=>{
    const url=event.currentTarget.src;
    setFailedPhotoLinks(old=>old.has(url)?old:new Set(old).add(url));
    const entry=Object.entries(data?.photoLinks?.urls||{}).find(([,links])=>links.original===url||links.thumbnail===url);
    if(entry)setZoom(old=>old===url?`${endpoint}/photo/${encodeURIComponent(entry[0])}?profile=${encodeURIComponent(p?.profile_id||'')}`:old);
  };
  const image = selectedPhoto ? photoUrl(selectedPhoto.asset_id) : null;
  const openCapture = (role = "overview") => {
    setPhotoRole(role);
    setView("capture");
  };
  const openStock = () => {
    setStockOpen(true);
    setStock(null);
    setStockError("");
    void captureJSON(`${endpoint}?view=stock`)
      .then((r) => setStock(r as unknown as PassportStock))
      .catch((e) => setStockError(e.message));
  };
  const save = async (
    edits: PassportEdit[],
    revision: number,
    repeat = false,
  ) => {
    if (!p) return false;
    const request =
      repeat && uncertain
        ? uncertain
        : { operationId: crypto.randomUUID(), revision, edits };
    setUncertain(request);
    setSaving(true);
    setSaveError("");
    setConflict(false);
    try {
      const r = await captureJSON(
        endpoint,
        {
          ...request,
          profileId: p.profile_id,
        },
        20000,
      );
      setData(r as unknown as PassportData);
      setUncertain(null);
      setColourDraft({});
      setEditor(null);
      setView("detail");
      window.dispatchEvent(
        new CustomEvent("passport-reviewed", {
          detail: { productId, profileId: p.profile_id },
        }),
      );
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : "Save not confirmed";
      setSaveError(message);
      if (/changed|409|identity already/.test(message)) {
        setConflict(true);
        setUncertain(null);
        const latest = await load().catch(() => null);
        if (latest) setData(latest);
      }
      return false;
    } finally {
      setSaving(false);
    }
  };
  const colourEdits = (): PassportEdit[] =>
    Object.entries(colourDraft).map(([region, value]) => ({
      action: value === null ? "clear" : "set",
      target: { component_id: component!.component_id, region_id: region },
      attribute: "colour.primary",
      value,
    }));
  const openEditor = (target: Target, attribute: string, title: string) => {
    if (p) {
      setSaveError("");
      setConflict(false);
      setEditor({ profile: p, target, attribute, title });
    }
  };
  const detailRow = (region: string, attribute: string, title: string) => {
    if (!p || !component || !fields) return null;
    const key = field(region, attribute),
      accepted = fields.selected.get(key),
      suggestion = fields.suggestions.get(key),
      o = accepted || suggestion;
    return (
      <button
        type="button"
        className="pp-row"
        key={key}
        onClick={() =>
          openEditor(
            { component_id: component.component_id, region_id: region },
            attribute,
            title,
          )
        }
      >
        <span>
          <small>{title}</small>
          <span>
            {o
              ? o.availability === "value"
                ? label(o.value)
                : label(o.availability)
              : "Not set"}
          </span>
          <em>
            {accepted
              ? `${accepted.basis.includes("declared") ? "Supplier/label declaration · " : ""}Reviewed`
              : suggestion
                ? "Suggested from saved evidence"
                : "Not analysed"}
          </em>
        </span>
        {!accepted && suggestion ? (
          <b className="pp-suggested">Suggested</b>
        ) : null}
        <ChevronRight size={18} />
      </button>
    );
  };
  return (
    <section className="pp" ref={root} aria-label="Shared product passport">
      <header className="pp-header">
        <button type="button" aria-label="Back to previous view" onClick={back}>
          <ChevronLeft />
        </button>
        <h1>
          {view === "colour"
            ? "Colour"
            : view === "details"
              ? "More details"
              : view === "history"
                ? "Product history"
                : view === "capture"
                  ? "Add photo"
                  : "Product detail"}
        </h1>
        {!onClose ? (
          <a href={`/products/${productId}`} className="pp-link">
            History
          </a>
        ) : (
          <button type="button" aria-label="Close passport" onClick={back}>
            <X size={19} />
          </button>
        )}
      </header>
      {error ? (
        <div role="alert" className="pp-message">
          {error}
          <button
            onClick={() =>
              void load()
                .then(setData)
                .catch((e) => setError(e.message))
            }
          >
            Retry product
          </button>
        </div>
      ) : null}
      {!data && !error ? <p className="pp-loading">Loading product…</p> : null}
      {data ? (
        <>
          <div className="pp-content">
            {data.profileError ? (
              <p className="pp-message" role="alert">
                {data.profileError} Product identity remains available.
              </p>
            ) : null}
            {data.profiles.length > 1 ? (
              <label className="pp-field">
                Profile scope
                <select
                  value={profileId}
                  onChange={(e) => {
                    setProfileId(e.target.value);
                    setColourDraft({});
                    setEditor(null);
                  }}
                  disabled={saving || dirty}
                >
                  <option value="">Choose exact variant / lot / piece</option>
                  {data.profiles.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.scope} · {x.piece || x.lot || x.variant || x.id}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {view !== "detail" ? (
              <p className="pp-caption">
                {data.product.code} ·{" "}
                {p
                  ? p.subject.scope === "variant" &&
                    p.subject.variant_id === productId
                    ? "editing this variant only"
                    : `${p.subject.scope} ${p.subject.piece_id || p.subject.lot_id || p.subject.variant_id || p.subject.item_id}`
                  : "Exact product only"}
              </p>
            ) : null}
            {view === "detail" || view === "colour" ? (
              <>
                <button
                  className="pp-hero"
                  type="button"
                  disabled={!image}
                  onClick={() => setZoom(image)}
                  aria-label="View original photo"
                >
                  {image ? (
                    <img src={image} alt={data.product.title} onError={photoFailed}/>
                  ) : (
                    <span>
                      <ImageIcon />
                      <span>No photo yet</span>
                    </span>
                  )}
                </button>
                {view === "colour" ? (
                  <p className="pp-caption pp-center">
                    Original photo stays unchanged
                  </p>
                ) : (
                  <div className="pp-thumbnails">
                    {photos.map((a) => (
                      <button
                        key={a.asset_id}
                        onClick={() => setImageId(a.asset_id)}
                        aria-pressed={selectedPhoto?.asset_id === a.asset_id}
                      >
                        <img
                          src={photoUrl(a.asset_id, true)}
                          alt={label(a.roles)}
                          onError={photoFailed}
                        />
                        <small>{label(a.roles)}</small>
                      </button>
                    ))}
                    {data.canEdit && (!data.profiles.length || p) ? (
                      <button onClick={() => openCapture()}>
                        <span>
                          <Plus />
                        </span>
                        <small>Add photo</small>
                      </button>
                    ) : null}
                  </div>
                )}
              </>
            ) : null}
            {view === "detail" ? (
              <>
                <h2 className="pp-name">{data.product.title}</h2>
                <p className="pp-caption">
                  {data.product.code}
                  {data.product.legacyColour
                    ? ` · ${data.product.legacyColour} (legacy label)`
                    : ""}
                </p>
                <button
                  type="button"
                  className="pp-availability"
                  onClick={openStock}
                >
                  <span>
                    {stock
                      ? `${stock.locations.find((l) => l.here)?.available ?? stock.locations.reduce((n, l) => n + l.available, 0)} available ${stock.locations.some((l) => l.here) ? "here" : "in this branch"}`
                      : stockError
                        ? "Stock unavailable"
                        : "Checking availability…"}
                  </span>
                  <small>
                    {stock?.locations.find((l) => l.here)?.name ||
                      "Current branch"}
                  </small>
                  <ChevronRight size={18} />
                </button>
                {p && component ? (
                  <>
                    <button
                      type="button"
                      className="pp-row"
                      onClick={() => {
                        setRegionId(body?.region_id || "");
                        setColourDraft({});
                        setView("colour");
                      }}
                    >
                      <span>
                        <small>COLOUR</small>
                        <span>
                          {regions
                            .map((r) =>
                              fields?.selected.get(
                                field(r.region_id, "colour.primary"),
                              ),
                            )
                            .filter(Boolean)
                            .map((o) => label(o!.value))
                            .join(" · ") || "Not set"}
                        </span>
                        <em>
                          {regions
                            .filter((r) =>
                              fields?.selected.has(
                                field(r.region_id, "colour.primary"),
                              ),
                            )
                            .map((r) => r.label)
                            .join(" · ") || "Choose a region to review"}
                        </em>
                      </span>
                      <ChevronRight size={18} />
                    </button>
                    {body
                      ? detailRow(
                          body.region_id,
                          "pattern.family",
                          `${body.label} pattern`,
                        )
                      : null}
                  </>
                ) : null}
                <p className="pp-category">
                  Category: {label(p?.catalogue_kind || data.product.category)}
                </p>
                {p ? (
                  <button
                    className="pp-row pp-link"
                    onClick={() => setView("details")}
                  >
                    More details
                    <ChevronRight size={18} />
                  </button>
                ) : (
                  <p className="pp-caption">
                    {data.profiles.length
                      ? "Choose a scope to view its details."
                      : "No clothing profile yet. Existing product records are unchanged."}
                  </p>
                )}
                {p ? (
                  <button
                    className="pp-link pp-history-link"
                    onClick={() => setView("history")}
                  >
                    Product history
                  </button>
                ) : null}
              </>
            ) : null}
            {view === "colour" && p && component ? (
              <>
                <div className="pp-tabs">
                  {regions.map((r) => (
                    <button
                      type="button"
                      key={r.region_id}
                      aria-pressed={r.region_id === regionId}
                      onClick={() => setRegionId(r.region_id)}
                    >
                      {label(r.label)}
                      {Object.hasOwn(colourDraft, r.region_id) ? " •" : ""}
                    </button>
                  ))}
                </div>
                <h2 className="pp-editor-title">
                  Choose the{" "}
                  {label(
                    regions.find((r) => r.region_id === regionId)?.label,
                  ).toLowerCase()}
                  -colour label
                </h2>
                {moreColours ? (
                  <input
                    className="pp-search"
                    aria-label="Search colours"
                    placeholder="Search named colours"
                    value={colourSearch}
                    onChange={(e) => setColourSearch(e.target.value)}
                  />
                ) : null}
                <div className="pp-swatches">
                  {(
                    vocabulary.attributes.find(
                      (a) => a.key === "colour.primary",
                    )?.values || []
                  )
                    .filter(
                      (v) =>
                        v !== "other" &&
                        (!colourSearch ||
                          v.includes(colourSearch.toLowerCase())),
                    )
                    .sort((a, b) => {
                      const chosen = fields?.selected.get(
                        field(regionId, "colour.primary"),
                      )?.value;
                      const preferred = [chosen, "red", "pink", "orange"];
                      const score = (v: string) =>
                        preferred.includes(v) ? preferred.indexOf(v) : 100;
                      return score(a) - score(b);
                    })
                    .slice(0, moreColours ? 100 : 4)
                    .map((v) => {
                      const value = Object.hasOwn(colourDraft, regionId)
                        ? colourDraft[regionId]
                        : fields?.selected.get(
                            field(regionId, "colour.primary"),
                          )?.value;
                      return (
                        <button
                          type="button"
                          key={v}
                          disabled={
                            !data.canEdit || saving || Boolean(uncertain)
                          }
                          aria-pressed={v === value}
                          onClick={() =>
                            setColourDraft((d) => ({ ...d, [regionId]: v }))
                          }
                        >
                          <i style={{ background: swatches[v] || "#a6a6ac" }} />
                          {label(v)}
                          {v === value ? <Check size={16} /> : null}
                        </button>
                      );
                    })}
                </div>
                <button
                  className="pp-link"
                  onClick={() => setMoreColours(!moreColours)}
                >
                  {moreColours ? "Fewer colours" : "More colours"}
                </button>
                {data.canEdit ? (
                  <button
                    className="pp-muted-link"
                    disabled={
                      saving ||
                      Boolean(uncertain) ||
                      !fields?.selected.has(field(regionId, "colour.primary"))
                    }
                    onClick={() =>
                      setColourDraft((d) => ({ ...d, [regionId]: null }))
                    }
                  >
                    Clear selected colour
                  </button>
                ) : (
                  <p className="pp-caption">Read-only catalogue access</p>
                )}
              </>
            ) : null}
            {view === "details" && p && component ? (
              <>
                {regions.map((r) => (
                  <section className="pp-section" key={r.region_id}>
                    <h2>{label(r.label)}</h2>
                    {[
                      "colour.primary",
                      "pattern.family",
                      "motif.family",
                      "work.appearance",
                    ]
                      .filter(
                        (a) =>
                          fields?.selected.has(field(r.region_id, a)) ||
                          fields?.suggestions.has(field(r.region_id, a)),
                      )
                      .map((a) =>
                        detailRow(
                          r.region_id,
                          a,
                          a === "colour.primary"
                            ? "Colour"
                            : a === "pattern.family"
                              ? "Pattern"
                              : a === "motif.family"
                                ? "Motif"
                                : "Work appearance",
                        ),
                      )}
                    {!p.observations.some(
                      (o) => o.target.region_id === r.region_id,
                    ) ? (
                      <p className="pp-caption">
                        Not analysed. Optional details can be added below.
                      </p>
                    ) : null}
                    {r.kind === "pallu" && data.canEdit ? (
                      <button
                        className="pp-link"
                        onClick={() => openCapture("pallu")}
                      >
                        Add a pallu photo
                      </button>
                    ) : null}
                  </section>
                ))}
                <section className="pp-section">
                  <h2>
                    Material{" "}
                    <small>
                      {p.subject.lot_id
                        ? `Lot ${p.subject.lot_id}`
                        : `Scope: ${p.subject.scope}`}
                    </small>
                  </h2>
                  {p.observations
                    .filter(
                      (o) =>
                        o.attribute_key.startsWith("materials.") &&
                        fields?.selected.get(
                          detailKey(o.target, o.attribute_key),
                        )?.observation_id === o.observation_id,
                    )
                    .map((o) => (
                      <div className="pp-row" key={o.observation_id}>
                        <span>
                          <small>{label(o.attribute_key.split(".")[1])}</small>
                          {label(o.value)}
                          <em>
                            {label(o.basis)} · applies only to this profile
                            scope
                          </em>
                        </span>
                      </div>
                    ))}
                  <p className="pp-caption">
                    Declarations do not verify fibre purity or metal
                    composition.
                  </p>
                </section>
                {data.canEdit ? (
                  <>
                    {["piece", "lot"].includes(p.subject.scope) ? (
                      <button
                        className="pp-link"
                        onClick={() => setView("measurement")}
                      >
                        Add measurement
                      </button>
                    ) : (
                      <p className="pp-caption">
                        Select a lot or piece profile before recording physical
                        measurements.
                      </p>
                    )}
                    <button
                      className="pp-link"
                      onClick={() => setView("manual")}
                    >
                      + Add another detail
                    </button>
                  </>
                ) : null}
              </>
            ) : null}
            {view === "history" && p ? (
              <>
                {p.review_events.length ? (
                  passportHistory(p).map(
                    ({ event: e, observation: o, before, after }) => {
                      const evidence = p.evidence.find(
                        (x) =>
                          o?.evidence_ids.includes(x.evidence_id) &&
                          x.kind === "image_region",
                      );
                      return (
                        <div className="pp-row" key={e.decision_id}>
                          <span>
                            <small>{new Date(e.at).toLocaleString()}</small>
                            {label(e.action)} · {label(e.attribute_key)}
                            {o ? ` · ${label(o.value)}` : ""}
                            <em>
                              {e.action === "reject"
                                ? "Candidate rejected; catalogue selection unchanged."
                                : `${label(before?.value)} → ${label(after?.value)}`}
                            </em>
                            <em>
                              Reviewer {e.actor_user_id} ·{" "}
                              {e.target.region_id || e.target.component_id}
                            </em>
                          </span>
                          {evidence && "asset_id" in evidence ? (
                            <button
                              className="pp-link"
                            onClick={() => {
                              if (evidence.asset_id) setZoom(photoUrl(evidence.asset_id));
                            }}
                            >
                              View evidence
                            </button>
                          ) : null}
                        </div>
                      );
                    },
                  )
                ) : (
                  <p>No catalogue reviews yet.</p>
                )}
                <a
                  className="pp-link"
                  href={`/products/${productId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open linked transaction history
                </a>
              </>
            ) : null}
            {(view === "manual" || view === "measurement") &&
            p &&
            data.canEdit ? (
              <ManualClothingDetail
                profile={p}
                initialKey={
                  view === "measurement"
                    ? "dimensions.length"
                    : "colour.primary"
                }
                defaultOpen
                onSaved={() => {
                  void load().then(setData);
                  setView("details");
                }}
              />
            ) : null}
            {view === "capture" && data.canEdit ? (
              <ClothingEnrichment
                key={`${p?.profile_id}:${photoRole}`}
                target={{
                  entity: data.product.entity,
                  mode: "product",
                  targetType: "product",
                  targetId: productId,
                  lineId: data.profileLineId || "main",
                }}
                name={data.product.title}
                profileId={p?.profile_id}
                initialRole={photoRole}
                onProfile={(id) => setProfileId(id)}
                onPhoto={() => {
                  void load().then(setData);
                }}
              />
            ) : null}
          </div>
          {view === "colour" && p ? (
            <footer className="pp-footer">
              <p>
                {Object.entries(colourDraft).length
                  ? Object.entries(colourDraft)
                      .map(
                        ([r, v]) =>
                          `${regions.find((x) => x.region_id === r)?.label}: ${v === null ? "clear label" : label(v)}`,
                      )
                      .join(" · ")
                  : "Changes the colour label, not the image."}
              </p>
              {saveError ? <p role="alert">{saveError}</p> : null}
              {conflict ? (
                <p>
                  Current values:{" "}
                  {regions
                    .map(
                      (r) =>
                        `${r.label}: ${label(fields?.selected.get(field(r.region_id, "colour.primary"))?.value)}`,
                    )
                    .join(" · ")}
                  . Your pending choices are retained.
                </p>
              ) : null}
              <button
                className="pp-primary"
                disabled={
                  !data.canEdit || saving || !Object.keys(colourDraft).length
                }
                onClick={() =>
                  void save(colourEdits(), p.revision, Boolean(uncertain))
                }
              >
                {saving
                  ? "Saving…"
                  : uncertain
                    ? "Retry same save"
                    : conflict
                      ? "Save against current values"
                      : "Save colour"}
              </button>
            </footer>
          ) : null}
        </>
      ) : null}
      {editor && data ? (
        <AttributeEditor
          key={`${editor.target.region_id}:${editor.attribute}`}
          editor={editor}
          data={data}
          image={image}
          onEvidence={(o) => {
            const e = editor.profile.evidence.find(
              (e) => o.evidence_ids.includes(e.evidence_id) && "asset_id" in e,
            );
            if (e && "asset_id" in e && e.asset_id)
              setZoom(photoUrl(e.asset_id));
          }}
          onClose={() => {
            if (
              !saving &&
              (!uncertain ||
                window.confirm("Save not confirmed. Close and check again?"))
            ) {
              setEditor(null);
              setUncertain(null);
            }
          }}
          onSave={(edits) =>
            save(
              edits,
              conflict ? data.profile!.revision : editor.profile.revision,
              Boolean(uncertain),
            )
          }
          busy={saving}
          uncertain={Boolean(uncertain)}
          error={saveError}
          conflict={conflict}
        />
      ) : null}
      {stockOpen ? (
        <div className="pp-shade">
          <section
            className="pp-sheet"
            role="dialog"
            aria-label="Stock for this variant"
          >
            <header>
              <h2>Stock for this variant</h2>
              <button
                aria-label="Close stock"
                onClick={() => setStockOpen(false)}
              >
                <X />
              </button>
            </header>
            <p className="pp-caption">
              {data?.product.code} ·{" "}
              {stock
                ? `Read at ${new Date(stock.at).toLocaleTimeString()}`
                : "Checking stock…"}
            </p>
            {stockError ? (
              <p role="alert">
                Stock unavailable—not zero. {stockError}
                <button className="pp-link" onClick={openStock}>
                  Retry stock
                </button>
              </p>
            ) : null}
            <div className="pp-sheet-scroll">
              {stock?.locations.map((l) => (
                <section className="pp-section" key={l.id}>
                  <h2>
                    {l.name}
                    {l.here ? <small>Here</small> : null}
                  </h2>
                  <p>{l.onHand} on hand</p>
                  <div className="pp-buckets">
                    <div>
                      <b>{l.available}</b>Available
                    </div>
                    <div>
                      <b>{l.reserved}</b>Reserved
                    </div>
                    <div>
                      <b>{l.held}</b>Held
                    </div>
                  </div>
                  <p className="pp-caption">
                    {l.additive
                      ? "Available, reserved and held add up to on hand."
                      : `${l.overlap} both reserved and held; ${l.unavailable} otherwise unavailable. Overlap is counted once in on hand.`}
                  </p>
                </section>
              ))}
              {stock?.custody.map((c, i) => (
                <section className="pp-section" key={i}>
                  <h2>{c.location}</h2>
                  <p>
                    {c.quantity} {c.unit} · worker custody
                  </p>
                  {c.jobId ? (
                    <a
                      className="pp-link"
                      href={`/production?job=${encodeURIComponent(c.jobId)}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View job
                    </a>
                  ) : null}
                </section>
              ))}
              {stock ? (
                <p className="pp-caption">
                  Worker-held stock is separate from store on-hand. Current
                  branch only.
                </p>
              ) : null}
            </div>
            <footer className="pp-footer">
              <button
                className="pp-primary"
                onClick={() => setStockOpen(false)}
              >
                Back to product
              </button>
            </footer>
          </section>
        </div>
      ) : null}
      {zoom ? (
        <div className="pp-zoom" role="dialog" aria-label="Original evidence">
          <button aria-label="Close original" onClick={() => setZoom(null)}>
            <X />
          </button>
          <img src={zoom} alt="Unchanged source evidence" onError={photoFailed}/>
          <a href={zoom} target="_blank" rel="noreferrer">
            Open original at full size
          </a>
        </div>
      ) : null}
    </section>
  );
}

function AttributeEditor({
  editor,
  data,
  image,
  onEvidence,
  onClose,
  onSave,
  busy,
  uncertain,
  error,
  conflict,
}: {
  editor: Editor;
  data: PassportData;
  image: string | null;
  onEvidence: (o: Observation) => void;
  onClose: () => void;
  onSave: (edits: PassportEdit[]) => Promise<boolean>;
  busy: boolean;
  uncertain: boolean;
  error: string;
  conflict: boolean;
}) {
  const { selected, suggestions } = passportDetails(editor.profile),
    key = detailKey(editor.target, editor.attribute),
    accepted = selected.get(key),
    suggestion = suggestions.get(key);
  const definition = vocabulary.attributes.find(
      (a) => a.key === editor.attribute,
    ),
    options = definition && "values" in definition ? definition.values : [];
  const [choice, setChoice] = useState<unknown>(
      accepted?.value ?? suggestion?.value ?? null,
    ),
    [wording, setWording] = useState(""),
    [more, setMore] = useState(false);
  const list = definition?.value_type === "enum_list";
  const values = Array.isArray(choice) ? choice : [choice];
  const edit = (
    action: PassportEdit["action"],
    observationId?: string,
  ): PassportEdit => ({
    action,
    target: editor.target,
    attribute: editor.attribute,
    observationId,
    value: choice,
    note: wording || undefined,
  });
  return (
    <div className="pp-shade">
      <section className="pp-sheet" role="dialog" aria-label={editor.title}>
        <header>
          <h2>{editor.title}</h2>
          <button aria-label="Close detail review" onClick={onClose}>
            <X />
          </button>
        </header>
        <p className="pp-caption">
          {data.product.code} · current catalogue value:{" "}
          {label(accepted?.value)}
        </p>
        <div className="pp-sheet-scroll">
          {suggestion ? (
            <div className="pp-candidate">
              {image ? <img src={image} alt="Product overview" /> : null}
              <span>
                {label(suggestion.value)}
                <small className="pp-suggested">Suggested</small>
              </span>
              {suggestion.evidence_ids.length ? (
                <button
                  className="pp-link"
                  onClick={() => onEvidence(suggestion)}
                >
                  View evidence
                </button>
              ) : (
                <small>Source restricted or unavailable</small>
              )}
            </div>
          ) : null}
          {(options || []).slice(0, more ? 200 : 6).map((v) => (
            <button
              className="pp-option"
              key={v}
              aria-pressed={values.includes(v)}
              disabled={!data.canEdit || busy || uncertain}
              onClick={() => setChoice(list ? [v] : v)}
            >
              {label(v)}
              {values.includes(v) ? <Check size={18} /> : null}
            </button>
          ))}
          <button className="pp-link" onClick={() => setMore(!more)}>
            Other {editor.title.toLowerCase()}…
          </button>
          {more ? (
            <label className="pp-field">
              Original wording (for Other)
              <input
                value={wording}
                maxLength={3000}
                onChange={(e) => setWording(e.target.value)}
              />
            </label>
          ) : null}
          {data.canEdit ? (
            <div className="pp-review-actions">
              {suggestion ? (
                <button
                  disabled={busy || uncertain}
                  onClick={() =>
                    void onSave([edit("reject", suggestion.observation_id)])
                  }
                >
                  Reject suggestion
                </button>
              ) : null}
              <button onClick={onClose}>Leave unknown</button>
              {accepted ? (
                <button
                  disabled={busy || uncertain}
                  onClick={() =>
                    void onSave([edit("clear", accepted.observation_id)])
                  }
                >
                  Clear selected value
                </button>
              ) : null}
            </div>
          ) : (
            <p className="pp-caption">Read-only catalogue access</p>
          )}
        </div>
        <footer className="pp-footer">
          <p>This selection becomes the reviewed catalogue value.</p>
          {error ? <p role="alert">{error}</p> : null}
          {conflict ? (
            <p>
              Current value:{" "}
              {label(
                data.profile
                  ? passportDetails(data.profile).selected.get(key)?.value
                  : null,
              )}
              . Your choice is retained.
            </p>
          ) : null}
          <button
            className="pp-primary"
            disabled={
              !data.canEdit ||
              busy ||
              choice === null ||
              (values.includes("other") && !wording.trim())
            }
            onClick={() =>
              void onSave([
                JSON.stringify(choice) === JSON.stringify(suggestion?.value)
                  ? edit("accept", suggestion!.observation_id)
                  : edit("set"),
              ])
            }
          >
            {busy
              ? "Saving…"
              : uncertain
                ? "Retry same save"
                : `Use ${label(choice)}`}
          </button>
        </footer>
      </section>
    </div>
  );
}
