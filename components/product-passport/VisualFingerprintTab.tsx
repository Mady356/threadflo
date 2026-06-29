"use client";

import { ChangeEvent, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Camera, Check, ImagePlus, Save } from "lucide-react";
import { StatusBadge } from "@/components/os/StatusBadge";
import { attributeMap, attributeValue, visualFingerprintFieldGroups, visualFingerprintOptions, normalizedProductType } from "@/lib/visualFingerprint";
import { formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import type * as T from "@/lib/os-types";
import { getCustomerFacingProductImage } from "@/lib/customerFacingImages";
import { getVisualFingerprintReadiness } from "@/lib/visualReadiness";
import { evidenceStatusFor, getRequiredVisualEvidence, type VisualEvidenceRequirement } from "@/lib/visualEvidenceRequirements";

type Props = {
  product: T.Product;
  currentVersion: T.ProductVersion | null;
  milestone?: string | null;
};

type PendingUpload =
  | { mode: "evidence"; requirement: VisualEvidenceRequirement }
  | { mode: "catalogue" }
  | { mode: "component"; componentId: string };

const fileToDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

const mediaTypeFor = (file: File): T.ProductMedia["media_type"] => {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type === "application/pdf") return "pdf";
  return "document";
};

const componentTypesFor = (productType: string) => {
  const type = normalizedProductType(productType);
  if (type === "Saree") return ["body", "border", "pallu", "blouse", "motif", "texture"];
  if (type === "Lehenga" || type === "Ghagra Set") return ["skirt", "blouse", "dupatta", "border", "panel", "flare", "motif", "texture", "silhouette"];
  if (type === "Fabric") return ["body", "border", "repeat_pattern", "motif", "texture", "weave"];
  if (type === "Suit") return ["kurta", "dupatta", "bottom", "neckline", "sleeve", "motif", "texture"];
  return ["body", "border", "motif", "texture"];
};

const pillClass = "rounded-full bg-white px-2.5 py-1.5 text-xs font-medium text-ink/60 ring-1 ring-border/70";

const blankComponentDraft = (component_type = "body") => ({
  component_type,
  component_name: "",
  description: "",
  colour_family: "",
  fabric: "",
  work_type: "",
  embroidery_type: "",
  pattern_type: "",
  motif_type: "",
  placement_notes: "",
  density_score: "",
  notes: "",
});

const displayMediaType = (mediaType?: string | null) => {
  return formatStatusLabel(mediaType || "Catalogue");
};

const colourHexDefaults: Record<string, string> = {
  Red: "#963A2F",
  Maroon: "#6E2432",
  "Rani Pink": "#C2185B",
  Pink: "#E8A1B5",
  Peach: "#F2B899",
  Orange: "#D8793D",
  Yellow: "#9A7A43",
  Green: "#3F6F5A",
  Blue: "#3E6F9E",
  Navy: "#1A2C4E",
  Purple: "#6D4A8D",
  Ivory: "#F7F1E2",
  White: "#FFFFFF",
  Beige: "#D8C6A4",
  Gold: "#C89B3C",
  Silver: "#B9BDC4",
  Black: "#211E19",
  Multicolour: "#9A7A43",
  Pastel: "#C9D9D0",
  "Jewel Tone": "#5A2F66",
  Neutral: "#A9A29A",
  Other: "#9A7A43",
};

export function VisualFingerprintTab({ product, currentVersion, milestone }: Props) {
  const s = useOSStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [activeGroup, setActiveGroup] = useState(visualFingerprintFieldGroups[0].id);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [componentDraft, setComponentDraft] = useState(blankComponentDraft());
  const [editingComponentId, setEditingComponentId] = useState<string | null>(null);
  const [pendingUpload, setPendingUpload] = useState<PendingUpload | null>(null);
  const [message, setMessage] = useState("");

  const attributes = s.visualAttributes.filter((item) => item.product_passport_id === product.id);
  const components = s.visualComponents.filter((item) => item.product_passport_id === product.id).sort((a, b) => a.sort_order - b.sort_order);
  const media = s.media.filter((item) => item.product_id === product.id);
  const fingerprint = s.visualFingerprints.find((item) => item.product_passport_id === product.id) || null;
  const attrs = attributeMap(attributes);
  const productType = attributeValue(attributes, "product_type", normalizedProductType(`${product.product_type} ${product.category} ${product.title}`));
  const requirements = getRequiredVisualEvidence(productType);
  const imageState = getCustomerFacingProductImage(media);
  const canApprove = ["owner", "admin"].includes(s.activeUser.role);
  const readiness = getVisualFingerprintReadiness({
    product,
    currentVersion,
    attributes,
    components,
    media,
    inventoryUnits: s.inventoryUnits.filter((unit) => unit.product_id === product.id),
    qcRecords: s.qcRecords.filter((record) => record.product_id === product.id),
  });
  const activeGroupConfig = visualFingerprintFieldGroups.find((group) => group.id === activeGroup) || visualFingerprintFieldGroups[0];
  const canApproveProfile = canApprove && readiness.designCompletionPercent >= 35 && readiness.visualEvidenceLevel !== "none";
  const allDesignFields = visualFingerprintFieldGroups.flatMap((group) => group.fields);
  const designFeatureFields = [
    "product_type",
    "category",
    "subcategory",
    "occasion",
    "fabric_type",
    "texture",
    "drape",
    "shine",
    "work_type",
    "embroidery_type",
    "motif_type",
    "work_density",
    "placement",
    "hand_or_machine",
    "style_tags",
    "customer_facing_name",
    "customer_description",
  ].map((key) => allDesignFields.find((field) => field.key === key)).filter(Boolean) as typeof allDesignFields;
  const paletteFields = [
    { label: "Primary", colourKey: "primary_colour", hexKey: "primary_colour_hex" },
    { label: "Secondary", colourKey: "secondary_colour", hexKey: "secondary_colour_hex" },
    { label: "Accent", colourKey: "accent_colour", hexKey: "accent_colour_hex" },
  ];
  const showMilestone = (...ids: string[]) => !milestone || ids.includes(milestone);

  const similarProducts = useMemo(() => {
    const importantKeys = ["product_type", "colour_family", "fabric_type", "work_type", "occasion", "motif_type"];
    const productSignals = importantKeys.map((key) => attributeValue(attributes, key)).filter(Boolean);
    return s.products
      .filter((item) => item.id !== product.id)
      .map((item) => {
        const otherAttributes = s.visualAttributes.filter((attribute) => attribute.product_passport_id === item.id);
        const otherSignals = importantKeys.map((key) => attributeValue(otherAttributes, key)).filter(Boolean);
        const attributeMatches = productSignals.filter((signal) => otherSignals.includes(signal)).length;
        const baseMatches = [item.category === product.category, item.color_note === product.color_note, item.product_type === product.product_type].filter(Boolean).length;
        return { item, score: attributeMatches + baseMatches };
      })
      .filter((row) => row.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
  }, [attributes, product, s.products, s.visualAttributes]);

  const fieldValue = (group: string, key: string, fallback = "") => draft[`${group}.${key}`] ?? attrs.get(`${group}.${key}`)?.attribute_value ?? fallback;

  const saveFields = (fields: typeof activeGroupConfig.fields, title: string) => {
    let saved = 0;
    fields.forEach((field) => {
      const value = fieldValue(field.group, field.key).trim();
      if (!value) return;
      const result = s.upsertVisualAttribute({
        product_passport_id: product.id,
        product_version_id: currentVersion?.id || null,
        attribute_group: field.group,
        attribute_key: field.key,
        attribute_value: value,
        source: "manual",
        approved: canApprove,
      });
      if (result) saved += 1;
    });
    setMessage(saved ? `${title} saved.` : "Add at least one value before saving.");
    if (saved) setDraft({});
  };

  const saveActiveGroup = () => saveFields(activeGroupConfig.fields, activeGroupConfig.title);

  const saveColourPalette = () => {
    let saved = 0;
    paletteFields.forEach((field) => {
      const colour = fieldValue("colour", field.colourKey).trim();
      const hex = fieldValue("colour", field.hexKey, colourHexDefaults[colour] || "").trim();
      if (colour) {
        if (s.upsertVisualAttribute({ product_passport_id: product.id, product_version_id: currentVersion?.id || null, attribute_group: "colour", attribute_key: field.colourKey, attribute_value: colour, source: "manual", approved: canApprove })) saved += 1;
      }
      if (hex) {
        s.upsertVisualAttribute({ product_passport_id: product.id, product_version_id: currentVersion?.id || null, attribute_group: "colour", attribute_key: field.hexKey, attribute_value: hex, source: "manual", approved: canApprove });
      }
    });
    ["metallic_tone", "contrast_level", "exact_colour_note"].forEach((key) => {
      const value = fieldValue("colour", key).trim();
      if (!value) return;
      if (s.upsertVisualAttribute({ product_passport_id: product.id, product_version_id: currentVersion?.id || null, attribute_group: "colour", attribute_key: key, attribute_value: value, source: "manual", approved: canApprove })) saved += 1;
    });
    setMessage(saved ? "Colour Palette saved." : "Add at least one colour before saving.");
    if (saved) setDraft({});
  };

  const uploadFile = async (file: File, pending: PendingUpload) => {
    if (!file.type.startsWith("image/") && !file.type.startsWith("video/") && file.type !== "application/pdf") {
      setMessage("Use an image, video, or PDF file.");
      return;
    }
    const localUrl = await fileToDataUrl(file);
    let mediaUrl = localUrl;
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch("/api/uploads", { method: "POST", body: formData });
      if (response.ok) {
        const saved = await response.json() as { url?: string };
        mediaUrl = saved.url || mediaUrl;
      }
    } catch {
      mediaUrl = localUrl;
    }
    const base = {
      product_id: product.id,
      product_version_id: currentVersion?.id || null,
      media_url: mediaUrl,
      media_type: mediaTypeFor(file),
      uploaded_by: s.activeUser.id,
      notes: file.name,
      caption: file.name,
      approval_status: "needs_review" as T.VisualApprovalStatus,
      customer_facing: false,
      catalogue_approved: false,
    };
    if (pending.mode === "evidence") {
      s.addPhotoEvidence({ ...base, purpose: "product_photo", typed_media_type: pending.requirement.typedMediaType, evidence_role: pending.requirement.evidenceRole });
      setMessage(`${pending.requirement.label} uploaded for review.`);
    }
    if (pending.mode === "catalogue") {
      s.addPhotoEvidence({ ...base, purpose: "catalog", typed_media_type: "catalogue_candidate", evidence_role: "catalogue_candidate" });
      setMessage("Catalogue candidate uploaded for review.");
    }
    if (pending.mode === "component") {
      const mediaId = s.addPhotoEvidence({ ...base, purpose: "product_photo", typed_media_type: "component_crop", evidence_role: "component_crop" });
      const existing = components.find((component) => component.id === pending.componentId);
      s.updateVisualComponent(pending.componentId, { media_id: mediaId, evidence_media_ids: [...(existing?.evidence_media_ids || []), mediaId] });
      setMessage("Component evidence uploaded for review.");
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !pendingUpload) return;
    await uploadFile(file, pendingUpload);
    setPendingUpload(null);
  };

  const chooseUpload = (pending: PendingUpload) => {
    setPendingUpload(pending);
    fileInputRef.current?.click();
  };

  const saveComponent = () => {
    if (!componentDraft.component_name.trim()) {
      setMessage("Component name is required.");
      return;
    }
    const input = {
      product_passport_id: product.id,
      product_version_id: currentVersion?.id || null,
      ...componentDraft,
      density_score: componentDraft.density_score ? Number(componentDraft.density_score) : null,
      source: "manual" as const,
    };
    const result = editingComponentId ? s.updateVisualComponent(editingComponentId, input) : s.addVisualComponent(input);
    setMessage(result ? (editingComponentId ? "Component updated." : "Component saved.") : "Could not save component.");
    if (result) {
      setComponentDraft(blankComponentDraft(componentTypesFor(productType)[0] || "body"));
      setEditingComponentId(null);
    }
  };

  const editComponent = (component: T.ProductVisualComponent) => {
    setEditingComponentId(component.id);
    setComponentDraft({
      component_type: component.component_type || "body",
      component_name: component.component_name || "",
      description: component.description || "",
      colour_family: component.colour_family || "",
      fabric: component.fabric || "",
      work_type: component.work_type || "",
      embroidery_type: component.embroidery_type || "",
      pattern_type: component.pattern_type || "",
      motif_type: component.motif_type || "",
      placement_notes: component.placement_notes || "",
      density_score: component.density_score != null ? String(component.density_score) : "",
      notes: component.notes || "",
    });
  };

  const approveDesignProfile = () => {
    if (!attributeValue(attributes, "product_type")) {
      setMessage("Product type is required before approving Visual Fingerprint.");
      return;
    }
    const result = s.approveDesignDna(product.id);
    setMessage(result ? "Visual Fingerprint approved." : "Could not approve Visual Fingerprint.");
  };

  return (
    <div className="space-y-4">
      <input ref={fileInputRef} type="file" accept="image/*,video/*,application/pdf" className="hidden" onChange={handleFileChange} />

      {showMilestone("photos") && <section className="rounded-2xl bg-sageSoft p-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-xl font-semibold text-ink">Visual Readiness: {readiness.designCompletionPercent}%</h3>
            <p className="mt-1 text-sm font-medium text-ink/55">
              Catalogue Ready: {readiness.catalogueReadiness === "approved" ? "Yes" : "No"}
              {readiness.missingRequirements.length > 0 && ` · Missing: ${readiness.missingRequirements.slice(0, 3).join(", ")}`}
            </p>
          </div>
          {canApproveProfile && <button onClick={approveDesignProfile} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-sage px-3.5 text-sm font-medium text-white"><Check size={16} />Approve Visual Fingerprint</button>}
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl bg-white p-3 ring-1 ring-border/70"><p className="text-2xl font-semibold text-ink">{readiness.designCompletionPercent}%</p><p className="text-sm font-medium text-ink/45">Completion</p></div>
          <div className="rounded-2xl bg-white p-3 ring-1 ring-border/70"><p className="text-lg font-medium text-ink">{formatStatusLabel(readiness.visualEvidenceLevel)}</p><p className="text-sm font-medium text-ink/45">Evidence Level</p></div>
          <div className="rounded-2xl bg-white p-3 ring-1 ring-border/70"><p className="text-lg font-medium text-ink">{formatStatusLabel(readiness.catalogueReadiness)}</p><p className="text-sm font-medium text-ink/45">Catalogue Status</p></div>
          <div className="rounded-2xl bg-white p-3 ring-1 ring-border/70"><p className="text-lg font-medium text-ink">{formatStatusLabel(readiness.customerFacingStatus)}</p><p className="text-sm font-medium text-ink/45">Customer-Facing</p></div>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          <div className="rounded-2xl bg-white p-3 ring-1 ring-border/70">
            <h4 className="font-medium text-ink">Completed</h4>
            <div className="mt-3 flex flex-wrap gap-2">{readiness.completedRequirements.length ? readiness.completedRequirements.slice(0, 8).map((item) => <span key={item} className={pillClass}>{formatStatusLabel(item)}</span>) : <span className={pillClass}>No Visual Fingerprint fields completed yet</span>}</div>
          </div>
          <div className="rounded-2xl bg-white p-3 ring-1 ring-border/70">
            <h4 className="font-medium text-ink">Missing Requirements</h4>
            <div className="mt-3 flex flex-wrap gap-2">{readiness.missingRequirements.slice(0, 8).map((item) => <span key={item} className="rounded-full bg-surface px-2.5 py-1.5 text-xs font-medium text-ink/65">{formatStatusLabel(item)}</span>)}</div>
          </div>
        </div>
        {readiness.warnings.length > 0 && <p className="mt-4 rounded-2xl bg-surface p-3 text-sm font-medium text-ink/65">{readiness.warnings[0]}</p>}
        {message && <p className="mt-4 rounded-2xl bg-white p-3 text-sm font-medium text-ink/60 ring-1 ring-border/70">{message}</p>}
      </section>}

      {showMilestone("colour-palette") && <section className="rounded-2xl bg-white p-3 ring-1 ring-border/70">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-medium text-ink">Colour Palette</h3>
          <button onClick={saveColourPalette} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-sage px-3.5 text-sm font-medium text-white"><Save size={16} />Save Palette</button>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-3">
          {paletteFields.map((field) => {
            const colour = fieldValue("colour", field.colourKey);
            const hex = fieldValue("colour", field.hexKey, colourHexDefaults[colour] || "#9A7A43");
            return (
              <div key={field.colourKey} className="rounded-2xl bg-sageSoft p-3">
                <div className="mb-3 flex items-center gap-3">
                  <span className="h-10 w-10 rounded-full ring-2 ring-white shadow-sm" style={{ backgroundColor: hex }} />
                  <div>
                    <p className="text-sm font-medium text-ink">{field.label} Colour</p>
                    <p className="text-xs font-medium text-ink/40">{hex}</p>
                  </div>
                </div>
                <select value={colour} onChange={(event) => setDraft((current) => ({ ...current, [`colour.${field.colourKey}`]: event.target.value, [`colour.${field.hexKey}`]: colourHexDefaults[event.target.value] || current[`colour.${field.hexKey}`] || "#9A7A43" }))} className="min-h-9 w-full rounded-xl bg-white px-3 text-sm font-medium text-ink outline-none">
                  <option value="">Select colour family</option>
                  {visualFingerprintOptions.colour_family.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
                <input value={hex} onChange={(event) => setDraft((current) => ({ ...current, [`colour.${field.hexKey}`]: event.target.value }))} placeholder="#9A7A43" className="mt-2 min-h-9 w-full rounded-xl bg-white px-3 text-sm font-medium text-ink outline-none" />
              </div>
            );
          })}
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <label className="text-sm font-medium text-ink/60">Metallic Tone<select value={fieldValue("colour", "metallic_tone")} onChange={(event) => setDraft((current) => ({ ...current, "colour.metallic_tone": event.target.value }))} className="mt-1 min-h-9 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none"><option value="">Select</option>{visualFingerprintOptions.metallic_tone.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>
          <label className="text-sm font-medium text-ink/60">Contrast Level<select value={fieldValue("colour", "contrast_level")} onChange={(event) => setDraft((current) => ({ ...current, "colour.contrast_level": event.target.value }))} className="mt-1 min-h-9 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none"><option value="">Select</option>{visualFingerprintOptions.contrast_level.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>
          <label className="text-sm font-medium text-ink/60">Exact Colour Note<input value={fieldValue("colour", "exact_colour_note")} onChange={(event) => setDraft((current) => ({ ...current, "colour.exact_colour_note": event.target.value }))} className="mt-1 min-h-9 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none" /></label>
        </div>
      </section>}

      {showMilestone("attributes") && <section className="rounded-2xl bg-white p-3 ring-1 ring-border/70">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-medium text-ink">Manual Attribute Builder</h3>
          <button onClick={saveActiveGroup} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-sage px-3.5 text-sm font-medium text-white"><Save size={16} />Save {activeGroupConfig.title}</button>
        </div>
        <div className="mt-4 flex gap-2 overflow-x-auto">
          {visualFingerprintFieldGroups.map((group) => (
            <button key={group.id} onClick={() => setActiveGroup(group.id)} className={(activeGroup === group.id ? "bg-sage text-white" : "bg-sageSoft text-ink") + " min-h-9 shrink-0 rounded-full px-3.5 text-sm font-medium"}>{group.title}</button>
          ))}
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {activeGroupConfig.fields.map((field) => {
            const value = fieldValue(field.group, field.key, field.key === "category" ? product.category : "");
            const setValue = (next: string) => setDraft((current) => ({ ...current, [`${field.group}.${field.key}`]: next }));
            return (
              <label key={`${field.group}.${field.key}`} className="text-sm font-medium text-ink/60">
                {field.label}
                {field.input === "textarea" ? (
                  <textarea value={value} onChange={(event) => setValue(event.target.value)} className="mt-1 min-h-24 w-full rounded-2xl bg-sageSoft px-2.5 py-1.5 text-ink outline-none" />
                ) : field.input === "select" ? (
                  <select value={value} onChange={(event) => setValue(event.target.value)} className="mt-1 min-h-9 w-full rounded-2xl bg-sageSoft px-3 text-ink outline-none">
                    <option value="">Select</option>
                    {field.options?.map((option) => <option key={option} value={option}>{option}</option>)}
                  </select>
                ) : (
                  <input value={value} onChange={(event) => setValue(event.target.value)} placeholder={field.input === "tags" ? "Comma-separated tags" : ""} className="mt-1 min-h-9 w-full rounded-2xl bg-sageSoft px-3 text-ink outline-none" />
                )}
                {attrs.get(`${field.group}.${field.key}`) && <span className="mt-1 block text-xs font-medium text-ink/35">Source: {formatStatusLabel(attrs.get(`${field.group}.${field.key}`)?.source || "manual")} · {attrs.get(`${field.group}.${field.key}`)?.approved ? "Approved" : "Draft"}</span>}
              </label>
            );
          })}
        </div>
      </section>}

      {showMilestone("attributes") && <section className="rounded-2xl bg-white p-3 ring-1 ring-border/70">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-medium text-ink">Design Features</h3>
          <button onClick={() => saveFields(designFeatureFields, "Design Features")} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-sage px-3.5 text-sm font-medium text-white"><Save size={16} />Save Features</button>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {designFeatureFields.map((field) => {
            const value = fieldValue(field.group, field.key, field.key === "category" ? product.category : "");
            const setValue = (next: string) => setDraft((current) => ({ ...current, [`${field.group}.${field.key}`]: next }));
            return (
              <label key={`features.${field.group}.${field.key}`} className="text-sm font-medium text-ink/60">
                {field.label}
                {field.input === "textarea" ? (
                  <textarea value={value} onChange={(event) => setValue(event.target.value)} className="mt-1 min-h-20 w-full rounded-2xl bg-sageSoft px-2.5 py-1.5 text-ink outline-none" />
                ) : field.input === "select" ? (
                  <select value={value} onChange={(event) => setValue(event.target.value)} className="mt-1 min-h-9 w-full rounded-2xl bg-sageSoft px-3 text-ink outline-none">
                    <option value="">Select</option>
                    {field.options?.map((option) => <option key={option} value={option}>{option}</option>)}
                  </select>
                ) : (
                  <input value={value} onChange={(event) => setValue(event.target.value)} placeholder={field.input === "tags" ? "Comma-separated tags" : ""} className="mt-1 min-h-9 w-full rounded-2xl bg-sageSoft px-3 text-ink outline-none" />
                )}
              </label>
            );
          })}
        </div>
      </section>}

      {showMilestone("components") && <section className="rounded-2xl bg-white p-3 ring-1 ring-border/70">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-medium text-ink">Component Breakdown</h3>
          <StatusBadge value={`${components.length} components`} />
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-[1fr_1.2fr]">
          <div className="rounded-2xl bg-sageSoft p-3">
            <h4 className="font-medium text-ink">{editingComponentId ? "Edit Component" : "Add Component"}</h4>
            <div className="mt-3 grid gap-3">
              <select value={componentDraft.component_type} onChange={(event) => setComponentDraft({ ...componentDraft, component_type: event.target.value })} className="min-h-9 rounded-xl bg-white px-3 text-sm font-medium text-ink outline-none">
                {componentTypesFor(productType).map((type) => <option key={type} value={type}>{formatStatusLabel(type)}</option>)}
              </select>
              <input value={componentDraft.component_name} onChange={(event) => setComponentDraft({ ...componentDraft, component_name: event.target.value })} placeholder="Component name" className="min-h-9 rounded-xl bg-white px-3 text-sm font-medium text-ink outline-none" />
              <textarea value={componentDraft.description} onChange={(event) => setComponentDraft({ ...componentDraft, description: event.target.value })} placeholder="Description" className="min-h-20 rounded-xl bg-white px-2.5 py-1.5 text-sm font-medium text-ink outline-none" />
              <div className="grid gap-2 md:grid-cols-2">
                <select value={componentDraft.colour_family} onChange={(event) => setComponentDraft({ ...componentDraft, colour_family: event.target.value })} className="min-h-9 rounded-xl bg-white px-3 text-sm font-medium outline-none"><option value="">Colour</option>{visualFingerprintOptions.colour_family.map((option) => <option key={option} value={option}>{option}</option>)}</select>
                <select value={componentDraft.fabric} onChange={(event) => setComponentDraft({ ...componentDraft, fabric: event.target.value })} className="min-h-9 rounded-xl bg-white px-3 text-sm font-medium outline-none"><option value="">Fabric</option>{visualFingerprintOptions.fabric_type.map((option) => <option key={option} value={option}>{option}</option>)}</select>
                <select value={componentDraft.work_type} onChange={(event) => setComponentDraft({ ...componentDraft, work_type: event.target.value })} className="min-h-9 rounded-xl bg-white px-3 text-sm font-medium outline-none"><option value="">Work</option>{visualFingerprintOptions.work_type.map((option) => <option key={option} value={option}>{option}</option>)}</select>
                <input value={componentDraft.embroidery_type} onChange={(event) => setComponentDraft({ ...componentDraft, embroidery_type: event.target.value })} placeholder="Embroidery type" className="min-h-9 rounded-xl bg-white px-3 text-sm font-medium outline-none" />
                <input value={componentDraft.pattern_type} onChange={(event) => setComponentDraft({ ...componentDraft, pattern_type: event.target.value })} placeholder="Pattern type" className="min-h-9 rounded-xl bg-white px-3 text-sm font-medium outline-none" />
                <select value={componentDraft.motif_type} onChange={(event) => setComponentDraft({ ...componentDraft, motif_type: event.target.value })} className="min-h-9 rounded-xl bg-white px-3 text-sm font-medium outline-none"><option value="">Motif</option>{visualFingerprintOptions.motif_type.map((option) => <option key={option} value={option}>{option}</option>)}</select>
                <input value={componentDraft.placement_notes} onChange={(event) => setComponentDraft({ ...componentDraft, placement_notes: event.target.value })} placeholder="Placement notes" className="min-h-9 rounded-xl bg-white px-3 text-sm font-medium outline-none" />
                <input value={componentDraft.density_score} onChange={(event) => setComponentDraft({ ...componentDraft, density_score: event.target.value })} placeholder="Density score" inputMode="decimal" className="min-h-9 rounded-xl bg-white px-3 text-sm font-medium outline-none" />
              </div>
              <textarea value={componentDraft.notes} onChange={(event) => setComponentDraft({ ...componentDraft, notes: event.target.value })} placeholder="Notes" className="min-h-16 rounded-xl bg-white px-2.5 py-1.5 text-sm font-medium text-ink outline-none" />
              <div className="flex flex-wrap gap-2">
                <button onClick={saveComponent} className="min-h-9 rounded-full bg-sage px-3.5 text-sm font-medium text-white">{editingComponentId ? "Update Component" : "Save Component"}</button>
                {editingComponentId && <button onClick={() => { setEditingComponentId(null); setComponentDraft(blankComponentDraft(componentTypesFor(productType)[0] || "body")); }} className="min-h-9 rounded-full bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/70">Cancel Edit</button>}
              </div>
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {components.length ? components.map((component) => (
              <article key={component.id} className="rounded-2xl bg-sageSoft p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-ink">{component.component_name}</p>
                    <p className="text-sm font-medium text-ink/55">{formatStatusLabel(component.component_type)} · {component.description || "Description pending"}</p>
                  </div>
                  <StatusBadge value={component.approval_status || (component.approved ? "approved" : "draft")} />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button onClick={() => editComponent(component)} className="rounded-full bg-white px-2.5 py-1.5 text-xs font-medium text-ink ring-1 ring-border/70">Edit</button>
                  <button onClick={() => chooseUpload({ mode: "component", componentId: component.id })} className="rounded-full bg-white px-2.5 py-1.5 text-xs font-medium text-ink ring-1 ring-border/70">Attach Evidence</button>
                  {canApprove && !component.approved && <button onClick={() => s.approveVisualComponent(component.id)} className="rounded-full bg-sage px-2.5 py-1.5 text-xs font-semibold text-white">Approve</button>}
                </div>
              </article>
            )) : componentTypesFor(productType).slice(0, 4).map((type) => <p key={type} className="rounded-2xl bg-sageSoft p-3 text-sm font-medium text-ink/50">{formatStatusLabel(type)} component not recorded.</p>)}
          </div>
        </div>
      </section>}

      {showMilestone("evidence") && <section className="rounded-2xl bg-white p-3 ring-1 ring-border/70">
        <h3 className="text-lg font-medium text-ink">Visual Evidence Checklist</h3>
        <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {requirements.map((requirement) => {
            const evidence = evidenceStatusFor(requirement, media);
            const firstMedia = evidence.media[0];
            return (
              <article key={requirement.id} className="rounded-2xl bg-sageSoft p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-ink">{requirement.label}</p>
                    <p className="text-xs font-medium text-ink/45">{formatStatusLabel(requirement.requiredFor)} grounding</p>
                  </div>
                  <StatusBadge value={evidence.status} />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button onClick={() => chooseUpload({ mode: "evidence", requirement })} className="inline-flex rounded-full bg-white px-2.5 py-1.5 text-xs font-medium text-ink ring-1 ring-border/70"><ImagePlus size={14} />Upload</button>
                  {canApprove && firstMedia && evidence.status !== "approved" && <button onClick={() => s.approveProductMedia(firstMedia.id, false)} className="rounded-full bg-sage px-2.5 py-1.5 text-xs font-semibold text-white">Approve</button>}
                  {canApprove && firstMedia && evidence.status !== "rejected" && <button onClick={() => s.rejectProductMedia(firstMedia.id)} className="rounded-full bg-white px-2.5 py-1.5 text-xs font-medium text-urgent ring-1 ring-border/70">Reject</button>}
                </div>
              </article>
            );
          })}
        </div>
      </section>}

      {(showMilestone("catalogue-approval") || showMilestone("similar-products")) && <section className="grid gap-3 xl:grid-cols-2">
        {showMilestone("catalogue-approval") && <div className="rounded-2xl bg-white p-3 ring-1 ring-border">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-medium text-ink">Catalogue Photo Approval</h3>
            <button onClick={() => chooseUpload({ mode: "catalogue" })} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-sage px-3.5 text-sm font-medium text-white"><Camera size={16} />Upload Catalogue Photo</button>
          </div>
          <div className="mt-3 rounded-2xl bg-sageSoft p-3">
            <p className="font-medium text-ink">{formatStatusLabel(readiness.catalogueReadiness)}</p>
            <p className="mt-1 text-sm font-medium text-ink/55">{imageState.reason}</p>
          </div>
          <div className="mt-3 space-y-2">
            {media.filter((item) => ["final_catalogue_photo", "catalogue_candidate"].includes(item.typed_media_type || "")).length === 0 && (
              <p className="rounded-2xl bg-sageSoft p-3 text-sm font-medium text-ink/50">No catalogue photo candidate has been uploaded.</p>
            )}
            {media.filter((item) => ["final_catalogue_photo", "catalogue_candidate"].includes(item.typed_media_type || "")).map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-sageSoft p-3">
                <div>
                  <p className="font-medium text-ink">{displayMediaType(item.typed_media_type)}</p>
                  <p className="text-xs font-medium text-ink/45">{formatStatusLabel(item.approval_status || "needs_review")}</p>
                </div>
                {canApprove && (
                  <div className="flex gap-2">
                    <button onClick={() => s.approveProductMedia(item.id, true)} className="rounded-full bg-sage px-2.5 py-1.5 text-xs font-semibold text-white">Approve as Catalogue</button>
                    <button onClick={() => s.rejectProductMedia(item.id)} className="rounded-full bg-white px-2.5 py-1.5 text-xs font-semibold text-urgent ring-1 ring-border">Reject</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>}

        {showMilestone("similar-products") && <div className="rounded-2xl bg-white p-3 ring-1 ring-border">
          <h3 className="text-lg font-medium text-ink">Similar Products</h3>
          <p className="mt-1 text-sm font-medium text-ink/45">Similar products based on shared attributes.</p>
          <div className="mt-3 space-y-2">
            {similarProducts.length ? similarProducts.map(({ item, score }) => (
            <Link key={item.id} href={`/products/${item.id}?tab=visual-fingerprint`} className="flex items-center justify-between rounded-2xl bg-sageSoft p-3">
                <span className="font-medium text-ink">{item.title}</span>
                <StatusBadge value={`${score} shared`} />
              </Link>
            )) : <p className="rounded-2xl bg-sageSoft p-3 text-sm font-medium text-ink/50">No similar products found yet.</p>}
          </div>
        </div>}
      </section>}

      {canApprove && !milestone && (
        <details className="rounded-2xl bg-sageSoft p-3">
          <summary className="cursor-pointer text-sm font-medium text-ink">Internal Learning Status</summary>
          <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl bg-white p-3 ring-1 ring-border"><p className="text-xs font-semibold uppercase text-ink/35">Visual Fingerprint Status</p><p className="mt-1 text-sm font-medium text-ink">{formatStatusLabel(fingerprint?.design_completion_status || readiness.designCompletion)}</p></div>
            <div className="rounded-2xl bg-white p-3 ring-1 ring-border"><p className="text-xs font-semibold uppercase text-ink/35">Visual Evidence Level</p><p className="mt-1 text-sm font-medium text-ink">{formatStatusLabel(readiness.visualEvidenceLevel)}</p></div>
            <div className="rounded-2xl bg-white p-3 ring-1 ring-border"><p className="text-xs font-semibold uppercase text-ink/35">Catalogue Readiness</p><p className="mt-1 text-sm font-medium text-ink">{formatStatusLabel(readiness.catalogueReadiness)}</p></div>
            <div className="rounded-2xl bg-white p-3 ring-1 ring-border"><p className="text-xs font-semibold uppercase text-ink/35">Future Extraction</p><p className="mt-1 text-sm font-medium text-ink">Not configured</p></div>
            <div className="rounded-2xl bg-white p-3 ring-1 ring-border"><p className="text-xs font-semibold uppercase text-ink/35">Future Embedding</p><p className="mt-1 text-sm font-medium text-ink">Not configured</p></div>
            <div className="rounded-2xl bg-white p-3 ring-1 ring-border"><p className="text-xs font-semibold uppercase text-ink/35">Last Updated</p><p className="mt-1 text-sm font-medium text-ink">{(fingerprint?.updated_at || product.updated_at).slice(0, 10)}</p></div>
          </div>
        </details>
      )}
    </div>
  );
}
