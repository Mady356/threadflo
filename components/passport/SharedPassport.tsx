"use client";
import {usefulCapField} from "@/lib/passport/cap-summary";
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Check, ChevronLeft, ChevronRight, X } from "lucide-react";
import { captureJSON } from "@/lib/smart-capture/client";
import { validatePassportData } from "@/lib/passport/contract";
import { useAnalysisStatus } from "@/lib/passport/use-analysis-status";
import { knowledgeDetails } from "@/lib/passport/resolved";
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
import { CapDesignReview } from "@/components/vision/CapDesignReview";
import { currentViews, mainPhoto } from "@/lib/smart-capture/views";
const ProductPhotoCapture = dynamic(() =>
  import("./ProductPhotoCapture").then((m) => m.ProductPhotoCapture),
);
const ManualClothingDetail = dynamic(() =>
  import("@/components/vision/ManualClothingDetail").then(
    (m) => m.ManualClothingDetail,
  ),
);
import "./passport.css";
import { ProductImageViewer } from "./ProductImageViewer";
import { PhotoShadePicker } from "./PhotoShadePicker";
import { CatalogRemoval } from "./CatalogRemoval";
import { PassportOverview } from "./PassportOverview";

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
  ivory: "#fffff0",
  peach: "#ffcba4",
  mustard: "#c5a12e",
  teal: "#287d79",
  navy: "#24385c",
  lavender: "#b49ad6",
  silver_tone: "#b8bcc3",
  copper_tone: "#b87333",
  multicolour: "conic-gradient(#af3937,#ddbd54,#677e55,#567ba5,#af3937)",
};
export default function SharedPassport({
  productId,
  onClose,
  presentation = "standard",
  dataEndpoint,
}: {
  productId: string;
  onClose?: () => void;
  returnLabel?: string;
  presentation?: "standard" | "more";
  /** Optional transport for isolated component fixtures; normal callers use the authorized product API. */
  dataEndpoint?: string;
}) {
  const [removing, setRemoving] = useState(false);
  const [manualAttribute, setManualAttribute] = useState("colour.primary");
  const [initialCategory, setInitialCategory] = useState("unknown");
  const [startingProfile, setStartingProfile] = useState(false);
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
  const [shadeDraft, setShadeDraft] = useState<Record<string, string>>({});
  const [colourNote, setColourNote] = useState("");
  const [failedPhotoLinks, setFailedPhotoLinks] = useState<Set<string>>(
    () => new Set(),
  );
  const [viewerOpen, setViewerOpen] = useState(false),
    [replaceId, setReplaceId] = useState<string | undefined>(),
    [captureOpen, setCaptureOpen] = useState(false);
  const [historyProfile, setHistoryProfile] = useState<ClothingProfile | null>(
    null,
  );
  const reviewQueue = useRef<
    { target: Target; attribute: string; title: string }[]
  >([]);
  const root = useRef<HTMLElement>(null),
    generation = useRef(0);
  const endpoint = dataEndpoint ?? `/api/products/${encodeURIComponent(productId)}/passport`;
  const load = useCallback(async () => {
    const r = await captureJSON(
      `${endpoint}${profileId ? `?profile=${encodeURIComponent(profileId)}` : ""}`,
    );
    return validatePassportData(r);
  }, [endpoint, profileId]);
  useEffect(() => {
    setHistoryProfile(null);
    if (view !== "history") return;
    let active = true;
    void captureJSON(
      `${endpoint}?view=history${profileId ? `&profile=${encodeURIComponent(profileId)}` : ""}`,
    )
      .then((r) => {
        if (active) setHistoryProfile(validatePassportData(r).profile);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [view, endpoint, profileId]);
  const readOnlyRevision = useRef<number>();
  useAnalysisStatus(
    data?.canEdit ? undefined : data?.analysis?.id,
    (status) => {
      if (
        status.current_profile_revision !== undefined &&
        status.current_profile_revision !== readOnlyRevision.current
      ) {
        readOnlyRevision.current = status.current_profile_revision;
        const current = generation.current;
        void load()
          .then((next) => {
            if (generation.current === current) setData(next);
          })
          .catch((e) => setError(e.message));
      }
    },
    (e) => setError(e.message),
  );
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
  const dirty =
    Object.keys(colourDraft).length > 0 ||
    Object.keys(shadeDraft).length > 0 ||
    Boolean(editor);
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
    setShadeDraft({});
    setColourNote("");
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
        else if (!saving && !uncertain) {
          reviewQueue.current = [];
          setEditor(null);
        }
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
  const fields = data?.knowledge
    ? knowledgeDetails(data.knowledge)
    : p
      ? passportDetails(p)
      : null;
  const field = (region: string | null, attribute: string) =>
    component
      ? detailKey(
          { component_id: component.component_id, region_id: region },
          attribute,
        )
      : "";
  const merchantCapAttributes=component?.category==='cap'&&fields?vocabulary.attributes.filter(a=>a.key.startsWith('cap.')&&usefulCapField(a.key,fields.selected.get(field(null,a.key)),fields.suggestions.get(field(null,a.key)),fields.disagreements.get(field(null,a.key)))):[];
  const body =
    regions.find((r) => r.kind === "body" || r.kind === "front") || regions[0];
  const photos: { asset_id: string; roles: string[] }[] = data?.gallery?.length
    ? data.gallery.map((a) => ({ asset_id: a.id, roles: [a.role] }))
    : p
      ? currentViews(p).filter((a) => a.kind === "image")
      : [];
  const selectedPhoto =
    photos.find((a) => a.asset_id === imageId) ||
    photos.find((a) => data?.gallery?.find((m) => m.id === a.asset_id)?.main) ||
    (p ? mainPhoto(p) : photos[0]);
  const photoUrl = (id: string, thumb = false) => {
    const media = data?.gallery?.find((a) => a.id === id);
    if (media?.source === "legacy")
      return thumb ? media.thumbnail : media.original;
    const signed = data?.photoLinks;
    if (signed && signed.expiresAt > Date.now() && signed.urls[id]) {
      const url = thumb ? signed.urls[id].thumbnail : signed.urls[id].original;
      if (!failedPhotoLinks.has(url)) return url;
    }
    return `${endpoint}/photo/${encodeURIComponent(id)}?profile=${encodeURIComponent(p?.profile_id || "")}${thumb ? "&view=thumbnail" : ""}`;
  };
  const photoFailed = (event: React.SyntheticEvent<HTMLImageElement>) => {
    const url = event.currentTarget.src;
    setFailedPhotoLinks((old) => (old.has(url) ? old : new Set(old).add(url)));
    const entry = Object.entries(data?.photoLinks?.urls || {}).find(
      ([, links]) => links.original === url || links.thumbnail === url,
    );
    if (entry)
      setZoom((old) =>
        old === url
          ? `${endpoint}/photo/${encodeURIComponent(entry[0])}?profile=${encodeURIComponent(p?.profile_id || "")}`
          : old,
      );
  };
  const image = selectedPhoto
    ? data?.gallery?.find((a) => a.id === selectedPhoto.asset_id)?.display ||
      photoUrl(selectedPhoto.asset_id, true)
    : null;
  const openCapture = (role = "overview") => {
    setReplaceId(undefined);
    setPhotoRole(role);
    setCaptureOpen(true);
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
      const next = validatePassportData(r);
      setData(next);
      setUncertain(null);
      setColourDraft({});
      setShadeDraft({});
      setColourNote("");
      const following = reviewQueue.current.shift();
      setEditor(
        following && next.profile
          ? { ...following, profile: next.profile }
          : null,
      );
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
  const colourEdits = (): PassportEdit[] => [
    ...Object.entries(colourDraft)
      .filter(
        ([region, value]) =>
          value !== null ||
          fields?.selected.has(field(region, "colour.primary")),
      )
      .map(([region, value]): PassportEdit => ({
        action: value === null ? "clear" : "set",
        target: { component_id: component!.component_id, region_id: region },
        attribute: "colour.primary",
        value: value === "unknown" ? undefined : value,
        availability: value === "unknown" ? "unknown" : "value",
        note: colourNote || undefined,
      })),
    ...Object.entries(shadeDraft).map(([region, value]): PassportEdit => ({
      action: "set",
      target: { component_id: component!.component_id, region_id: region },
      attribute: "colour.shade_label",
      value,
      note: "Display shade sampled by staff from a chosen image area. Not a physical calibration.",
    })),
  ];
  const openEditor = (target: Target, attribute: string, title: string) => {
    if (p) {
      setSaveError("");
      setConflict(false);
      setEditor({ profile: p, target, attribute, title });
    }
  };
  const detailRow = (
    region: string | null,
    attribute: string,
    title: string,
  ) => {
    if (!p || !component || !fields) return null;
    const key = detailKey(
        { component_id: component.component_id, region_id: region },
        attribute,
      ),
      accepted = fields.selected.get(key),
      suggestion = fields.suggestions.get(key),
      disagreement = fields.disagreements.has(key),
      o = accepted || suggestion;
    return (
      <button
        type="button"
        className="pp-row"
        key={key}
        disabled={!data?.canEdit}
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
                : disagreement ? "Conflicting suggestions · review needed" : "Not analysed"}
          </em>
        </span>
        {!accepted && suggestion ? (
          <b className="pp-suggested">Suggested</b>
        ) : null}
        {data?.canEdit ? <ChevronRight size={18} /> : null}
      </button>
    );
  };
  return (
    <section
      className={view === "detail" ? "pp pp-redesigned" : "pp"}
      ref={root}
      aria-label="Shared product passport"
    >
      {view !== "detail" ? (
        <header className="pp-header">
          <button
            type="button"
            aria-label="Back to previous view"
            onClick={back}
          >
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
            <span aria-hidden="true" />
          ) : (
            <button type="button" aria-label="Close passport" onClick={back}>
              <X size={19} />
            </button>
          )}
        </header>
      ) : null}
      {removing && data ? (
        <CatalogRemoval
          id={productId}
          name={data.product.title}
          onClose={() => setRemoving(false)}
        />
      ) : null}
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
                    setShadeDraft({});
                    setColourNote("");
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
            {view === "detail" ? (
              <PassportOverview
                more={presentation === 'more'}
                data={data}
                stock={stock}
                stockError={stockError}
                image={image}
                photos={photos}
                selected={selectedPhoto?.asset_id}
                photoUrl={photoUrl}
                onPhoto={setImageId}
                onImageError={photoFailed}
                onViewer={() => setViewerOpen(true)}
                onCapture={() => openCapture()}
                onReplacePhoto={p && selectedPhoto && !selectedPhoto.asset_id.startsWith("legacy:") ? () => {
                  setReplaceId(selectedPhoto.asset_id);
                  setPhotoRole(selectedPhoto.roles[0] || "overview");
                  setCaptureOpen(true);
                } : undefined}
                onBack={back}
                onManage={() => setRemoving(true)}
                onEdit={(target, attribute, title) => {
                  reviewQueue.current = [];
                  if (attribute === "colour.primary") {
                    setRegionId(target.region_id || body?.region_id || "");
                    setView("colour");
                  } else openEditor(target, attribute, title);
                }}
                onReviewAll={(items) => {
                  const [first, ...rest] = items;
                  reviewQueue.current = rest;
                  if (first)
                    openEditor(first.target, first.attribute, first.title);
                }}
                onManual={(attribute = "colour.primary") => {
                  setManualAttribute(attribute);
                  setView("manual");
                }}
                onRefresh={() =>
                  void load()
                    .then(setData)
                    .catch((e) => setError(e.message))
                }
                onStock={openStock}
                onDetails={() => setView("details")}
                onHistory={() => setView("history")}
              />
            ) : null}
            {view === "detail" && p && selectedPhoto && !selectedPhoto.asset_id.startsWith("legacy:") && (
              <CapDesignReview key={p.profile_id + selectedPhoto.asset_id} profile={p} assetId={selectedPhoto.asset_id}
                editable={data.canEdit && !dataEndpoint} refresh={() => load().then(setData)} />
            )}
            {(view === "details" || view === "manual") && !p ? (
              <section className="pp-section">
                <h2>Optional garment details</h2>
                <p>
                  No unambiguous profile is selected. Basic identity, photos and
                  stock remain usable.
                </p>
                {data.profiles.length ? (
                  <p>Select the exact profile above before editing.</p>
                ) : data.canEdit ? (
                  <>
                    <label className="pp-field">
                      Category for region-specific details
                      <select
                        value={initialCategory}
                        onChange={(e) => setInitialCategory(e.target.value)}
                      >
                        {vocabulary.component_categories.map((c) => (
                          <option key={c} value={c}>
                            {label(c)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      disabled={startingProfile}
                      onClick={async () => {
                        setStartingProfile(true);
                        setError("");
                        try {
                          await captureJSON("/api/capture/profiles", {
                            entity: data.product.entity,
                            mode: "product",
                            targetType: "product",
                            targetId: productId,
                            lineId: "main",
                            category: initialCategory,
                          });
                          setData(await load());
                          setView("details");
                        } catch (e) {
                          setError(
                            e instanceof Error
                              ? e.message
                              : "Details could not be started.",
                          );
                        } finally {
                          setStartingProfile(false);
                        }
                      }}
                    >
                      {startingProfile
                        ? "Preparing details…"
                        : "Start optional details"}
                    </button>
                    <p>
                      This uses the existing clothing profile. It does not
                      analyse a photo or accept a model prediction.
                    </p>
                  </>
                ) : null}
              </section>
            ) : null}
            {view === "colour" && p && component ? (
              <>
                {selectedPhoto ? (
                  <PhotoShadePicker
                    key={`${selectedPhoto.asset_id}:${regionId}`}
                    src={`${endpoint}/photo/${encodeURIComponent(selectedPhoto.asset_id)}?profile=${encodeURIComponent(p.profile_id)}&view=thumbnail`}
                    value={
                      shadeDraft[regionId] ||
                      String(
                        fields?.selected.get(
                          field(regionId, "colour.shade_label"),
                        )?.value || "",
                      )
                    }
                    onChange={(hex) =>
                      setShadeDraft((d) => ({ ...d, [regionId]: hex }))
                    }
                    disabled={!data.canEdit || saving || Boolean(uncertain)}
                  />
                ) : null}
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
                  Colour family ·{" "}
                  {label(
                    regions.find((r) => r.region_id === regionId)?.label,
                  ).toLowerCase()}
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
                          <i style={{ background: swatches[v] }} />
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
                <button
                  className="pp-link"
                  disabled={!data.canEdit || saving}
                  onClick={() =>
                    setColourDraft((d) => ({ ...d, [regionId]: "unknown" }))
                  }
                >
                  Unknown
                </button>
                <details>
                  <summary className="pp-link">Add note</summary>
                  <label className="pp-field">
                    Colour note
                    <input
                      value={colourNote}
                      maxLength={3000}
                      onChange={(e) => setColourNote(e.target.value)}
                    />
                  </label>
                </details>
                {data.canEdit &&
                fields?.selected.has(field(regionId, "colour.primary")) ? (
                  <button
                    className="pp-muted-link"
                    disabled={
                      saving ||
                      Boolean(uncertain) ||
                      !fields?.selected.has(field(regionId, "colour.primary"))
                    }
                    onClick={() => {
                      if (window.confirm("Clear the saved colour family?"))
                        setColourDraft((d) => ({ ...d, [regionId]: null }));
                    }}
                  >
                    Clear selected colour
                  </button>
                ) : !data.canEdit ? (
                  <p className="pp-caption">Read-only catalogue access</p>
                ) : (
                  <p className="pp-caption">
                    Unknown is fine. Cancel to leave this colour unset.
                  </p>
                )}
              </>
            ) : null}
            {view === "details" && p && component ? (
              <>
                {component.category==='cap' && merchantCapAttributes.length>0 ? <section className="pp-section">
                  <h2>Photo details</h2>
                  <p className="pp-caption">Optional suggestions from saved photos. Your reviewed details take priority.</p>
                  {merchantCapAttributes
                    .map(a=>detailRow(null,a.key,a.label))}
                </section> : null}
                {regions.map((r) => (
                  <section className="pp-section" key={r.region_id}>
                    <h2>{label(r.label)}</h2>
                    {[
                      "colour.primary",
                      "pattern.family",
                      "motif.family",
                      "work.appearance",
                      ...(component.category==='cap'?vocabulary.attributes.filter(a=>a.key.startsWith('cap.')&&usefulCapField(a.key,fields?.selected.get(field(r.region_id,a.key)),fields?.suggestions.get(field(r.region_id,a.key)),fields?.disagreements.get(field(r.region_id,a.key)))).map(a=>a.key):[]),
                    ]
                      .filter(
                        (a) =>
                          fields?.selected.has(field(r.region_id, a)) ||
                          fields?.suggestions.has(field(r.region_id, a)) || fields?.disagreements.has(field(r.region_id, a)),
                      )
                      .map((a) =>
                        detailRow(
                          r.region_id,
                          a,
                          vocabulary.attributes.find(v=>v.key===a&&a.startsWith('cap.'))?.label ?? (a === "colour.primary"
                            ? "Colour"
                            : a === "pattern.family"
                              ? "Pattern"
                              : a === "motif.family"
                                ? "Motif"
                                : "Work appearance"),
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
                {!historyProfile ? (
                  <p role="status">Loading full history…</p>
                ) : historyProfile.review_events.length ? (
                  passportHistory(historyProfile).map(
                    ({ event: e, observation: o, before, after }) => {
                      const evidence = historyProfile.evidence.find(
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
                                if (evidence.asset_id)
                                  setZoom(photoUrl(evidence.asset_id));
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
                profile={p || null}
                initialKey={
                  view === "measurement" ? "dimensions.length" : manualAttribute
                }
                defaultOpen
                onSaved={() => {
                  void load().then(setData);
                  setView("details");
                }}
              />
            ) : null}
            {data.canEdit ? (
              <ProductPhotoCapture
                initialRunId={data.analysis?.id}
                open={captureOpen}
                onClose={() => setCaptureOpen(false)}
                target={{
                  entity: data.product.entity,
                  mode: "product",
                  targetType: "product",
                  targetId: productId,
                  lineId: data.profileLineId || "main",
                }}
                profile={p || null}
                role={photoRole}
                replaceId={replaceId}
                onChanged={() => {
                  const n = generation.current;
                  void load()
                    .then((next) => {
                      if (n !== generation.current) return;
                      setData((old) =>
                        old?.profile &&
                        next.profile &&
                        old.profile.profile_id === next.profile.profile_id &&
                        old.profile.revision > next.profile.revision
                          ? old
                          : next,
                      );
                      window.dispatchEvent(
                        new CustomEvent("passport-reviewed", {
                          detail: { productId },
                        }),
                      );
                    })
                    .catch((e) => setError(e.message));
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
                disabled={!data.canEdit || saving || !colourEdits().length}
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
              <button
                className="pp-link"
                onClick={() => {
                  setColourDraft({});
                  setShadeDraft({});
                  setView("detail");
                }}
                disabled={saving}
              >
                Cancel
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
          photoUrl={photoUrl}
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
              reviewQueue.current = [];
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
              <a className="pp-primary" href={`/more/products/stock-move?product=${encodeURIComponent(productId)}&entity=${encodeURIComponent(data?.product.entity || "")}`}>Move stock</a>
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
      {viewerOpen && selectedPhoto ? (
        <ProductImageViewer
          photos={photos.map((a) => ({
            id: a.asset_id,
            url: photoUrl(a.asset_id, true),
            original: photoUrl(a.asset_id),
            role: label(a.roles),
          }))}
          selected={selectedPhoto.asset_id}
          main={
            data?.gallery?.find((a) => a.main)?.id ||
            (p ? mainPhoto(p)?.asset_id : undefined)
          }
          onSelect={setImageId}
          onClose={() => setViewerOpen(false)}
          busy={saving}
          onMain={
            p && data?.canEdit
              ? () => {
                  setSaving(true);
                  void captureJSON(`/api/capture/profiles/${p.profile_id}`, {
                    action: "main_photo",
                    revision: p.revision,
                    assetId: selectedPhoto.asset_id,
                  })
                    .then(() => load())
                    .then((next) => {
                      setData(next);
                      window.dispatchEvent(
                        new CustomEvent("passport-reviewed", {
                          detail: { productId, profileId: p.profile_id },
                        }),
                      );
                    })
                    .catch((e) => setError(e.message))
                    .finally(() => setSaving(false));
                }
              : undefined
          }
          onReplace={
            p && data?.canEdit
              ? () => {
                  setReplaceId(selectedPhoto.asset_id);
                  setPhotoRole(selectedPhoto.roles[0]);
                  setViewerOpen(false);
                  setCaptureOpen(true);
                }
              : undefined
          }
        />
      ) : null}
      {zoom ? (
        <div className="pp-zoom" role="dialog" aria-label="Original evidence">
          <button aria-label="Close original" onClick={() => setZoom(null)}>
            <X />
          </button>
          <img
            src={zoom}
            alt="Unchanged source evidence"
            onError={photoFailed}
          />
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
  photoUrl,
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
  photoUrl: (id: string, thumb?: boolean) => string;
  onEvidence: (o: Observation) => void;
  onClose: () => void;
  onSave: (edits: PassportEdit[]) => Promise<boolean>;
  busy: boolean;
  uncertain: boolean;
  error: string;
  conflict: boolean;
}) {
  const { selected, suggestions, disagreements } = passportDetails(editor.profile),
    key = detailKey(editor.target, editor.attribute),
    accepted = selected.get(key),
    optionsInConflict = disagreements.get(key) ?? [];
  const [chosenObservationId, setChosenObservationId] = useState<string | null>(null);
  const suggestion = optionsInConflict.find(o => o.observation_id === chosenObservationId) ?? suggestions.get(key);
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
  const evidence = editor.profile.evidence.find(
    (e) =>
      e.kind === "image_region" &&
      (suggestion || accepted)?.evidence_ids.includes(e.evidence_id),
  );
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
    evidenceIds: editor.attribute.startsWith('cap.') ? (suggestion||accepted)?.evidence_ids.filter(id=>editor.profile.evidence.some(e=>e.evidence_id===id&&e.kind==='image_region')) : undefined,
    note: wording || undefined,
  });
  return (
    <div className="pp-shade">
      <section
        className="pp-sheet po-review-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={editor.title}
      >
        <header>
          <h2>{editor.title}</h2>
          <button aria-label="Close detail review" onClick={onClose}>
            <X />
          </button>
        </header>
        <p className="pp-caption">
          {data.product.code} ·{" "}
          {accepted
            ? `Saved: ${label(accepted.value)}`
            : `No ${editor.title.toLowerCase()} saved yet`}
        </p>
        <div className="pp-sheet-scroll">
          {optionsInConflict.length ? (
            <div className="pp-candidate">
              <p>Conflicting suggestions. Choose one to inspect its evidence.</p>
              {optionsInConflict.map(o => (
                <button key={o.observation_id} type="button" className="pp-option"
                  aria-pressed={chosenObservationId === o.observation_id}
                  disabled={busy || uncertain}
                  onClick={() => { setChosenObservationId(o.observation_id); setChoice(o.value); }}>
                  {label(o.value ?? o.availability)}
                </button>
              ))}
            </div>
          ) : null}
          {suggestion ? (
            <div className="pp-candidate">
              {evidence?.kind === "image_region" ? (
                <div className="pp-review-photo">
                  <div>
                    <img
                      src={photoUrl(evidence.asset_id, true)}
                      alt="Photo that produced this suggestion"
                    />
                    {evidence.bbox ? (
                      <span
                        className="pp-evidence-box"
                        style={{
                          left: `${evidence.bbox.x * 100}%`,
                          top: `${evidence.bbox.y * 100}%`,
                          width: `${evidence.bbox.width * 100}%`,
                          height: `${evidence.bbox.height * 100}%`,
                        }}
                      />
                    ) : null}
                  </div>
                  <small>
                    {evidence.bbox
                      ? "Saved evidence region"
                      : "Whole source photo · exact area not identified"}
                  </small>
                </div>
              ) : null}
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
          {(options || []).slice(0, more ? 200 : 8).map((v) => (
            <button
              className="pp-option"
              key={v}
              aria-pressed={values.includes(v)}
              disabled={!data.canEdit || busy || uncertain}
              onClick={() => setChoice(list ? editor.attribute.startsWith('cap.') ? values.includes(v) ? values.filter(x=>x!==v) : [...values.filter(x=>x!==null),v] : [v] : v)}
            >
              <span
                className={
                  editor.attribute === "pattern.family"
                    ? `po-pattern po-pattern-${v}`
                    : "po-option-icon"
                }
                style={
                  editor.attribute.startsWith("colour.")
                    ? { background: swatches[v] || "#f0efea" }
                    : undefined
                }
                aria-hidden="true"
              />
              {v === "solid" ? "Plain" : label(v)}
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
                : `Save ${label(choice)}`}
          </button>
          {data.canEdit ? (
            <>
              <div className="po-sheet-decisions">
                {suggestion ? (
                  <button
                    disabled={busy || uncertain}
                    onClick={() =>
                      void onSave([edit("reject", suggestion.observation_id)])
                    }
                  >
                    Reject
                  </button>
                ) : null}
                {evidence?.kind === "image_region" ? (
                  <button
                    disabled={busy || uncertain}
                    onClick={() =>
                      void onSave([
                        {
                          ...edit("set"),
                          value: null,
                          availability: "not_visible",
                          evidenceIds: [evidence.evidence_id],
                        },
                      ])
                    }
                  >
                    Not visible
                  </button>
                ) : null}
              </div>
              <details className="po-review-more">
                <summary>More review options</summary>
                <button
                  disabled={busy || uncertain}
                  onClick={() =>
                    void onSave([
                      { ...edit("set"), value: null, availability: "unknown" },
                    ])
                  }
                >
                  Mark unknown
                </button>
                {accepted ? (
                  <button
                    disabled={busy || uncertain}
                    onClick={() =>
                      window.confirm(
                        `Clear the saved ${editor.title.toLowerCase()}?`,
                      ) && void onSave([edit("clear", accepted.observation_id)])
                    }
                  >
                    Clear selected value
                  </button>
                ) : null}
              </details>
            </>
          ) : null}
        </footer>
      </section>
    </div>
  );
}
