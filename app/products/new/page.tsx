"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { HubHeader } from "@/components/HubHeader";
import { useAppStore, type DesignDraft } from "@/lib/store";

const componentChoices = ["body", "border", "pallu", "blouse", "dupatta", "lehenga", "chunni", "sleeve", "neckline", "trim", "other"];

const starter: DesignDraft = {
  name: "New Rani Jaal Saree",
  category: "Banarasi Saree",
  garment_type: "saree",
  collection: "Trousseau 26",
  source_of_idea: "supplier catalog",
  main_color: "Rani pink",
  secondary_colors: ["Antique gold"],
  motif_family: "floral",
  motif_name: "floral jaal",
  border_type: "temple",
  pallu_type: "heavy pallu",
  body_design: "all-over jaal",
  fabric: "Katan silk",
  weave: "kadwa",
  technique: "zari",
  density: "medium",
  occasion: "Wedding",
  region_style: "Banaras",
  price_band: "30k-60k",
  target_customer: "Bride",
  notes: "Created from guided intake.",
  components: [
    { component_type: "body", motif: "floral jaal", color_palette: ["Rani pink", "Antique gold"], fabric: "Katan silk", weave: "kadwa", technique: "zari", density: "medium", notes: "Primary body repeat" },
    { component_type: "border", motif: "temple border", color_palette: ["Antique gold"], fabric: "Katan silk", weave: "kadwa", technique: "zari", density: "heavy", notes: "Keep border strong" }
  ]
};

export default function CreateProductPage() {
  const router = useRouter();
  const { partners, karigars, createDesignProduct } = useAppStore();
  const [step, setStep] = useState(1);
  const [draft, setDraft] = useState<DesignDraft>(starter);
  const update = (patch: Partial<DesignDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const updateComponent = (index: number, key: keyof DesignDraft["components"][number], value: string) => setDraft((current) => ({ ...current, components: current.components.map((component, i) => i === index ? { ...component, [key]: key === "color_palette" ? value.split(",").map((item) => item.trim()) : value } : component) }));
  const save = () => {
    const productId = createDesignProduct(draft);
    router.push(`/products/${productId}`);
  };
  return (
    <div>
      <HubHeader title="Create Product / Design" subtitle="A guided intake that creates a creative Design and its first commercial Product without asking for ERP-style data entry." />
      <div className="mb-4 grid grid-cols-5 gap-2">{["Intake", "Breakdown", "Components", "Verification", "Save"].map((label, index) => <button key={label} onClick={() => setStep(index + 1)} className={`min-h-11 rounded-md text-sm font-bold ${step === index + 1 ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10"}`}>{label}</button>)}</div>
      <section className="rounded-lg bg-white p-4 shadow-soft ring-1 ring-ink/10">
        {step === 1 && <Grid>
          <Field label="Product / design name" value={draft.name} onChange={(value) => update({ name: value })} />
          <Field label="Category" value={draft.category} onChange={(value) => update({ category: value })} />
          <Field label="Garment type" value={draft.garment_type} onChange={(value) => update({ garment_type: value })} />
          <Field label="Collection" value={draft.collection} onChange={(value) => update({ collection: value })} />
          <Select label="Vendor" value={draft.vendor_id ?? ""} onChange={(value) => update({ vendor_id: value })} options={partners.map((item) => [item.id, item.name])} />
          <Select label="Karigar" value={draft.karigar_id ?? ""} onChange={(value) => update({ karigar_id: value })} options={karigars.map((item) => [item.id, item.name])} />
          <Field label="Source of idea" value={draft.source_of_idea} onChange={(value) => update({ source_of_idea: value })} />
          <Field label="References / images" value="Photo upload placeholder" onChange={() => undefined} />
        </Grid>}
        {step === 2 && <Grid>
          <Field label="Main color" value={draft.main_color} onChange={(value) => update({ main_color: value })} />
          <Field label="Secondary colors" value={draft.secondary_colors.join(", ")} onChange={(value) => update({ secondary_colors: value.split(",").map((item) => item.trim()) })} />
          <Field label="Motif family" value={draft.motif_family} onChange={(value) => update({ motif_family: value })} />
          <Field label="Motif name" value={draft.motif_name} onChange={(value) => update({ motif_name: value })} />
          <Field label="Border type" value={draft.border_type} onChange={(value) => update({ border_type: value })} />
          <Field label="Pallu type" value={draft.pallu_type} onChange={(value) => update({ pallu_type: value })} />
          <Field label="Body design" value={draft.body_design} onChange={(value) => update({ body_design: value })} />
          <Field label="Fabric" value={draft.fabric} onChange={(value) => update({ fabric: value })} />
          <Field label="Weave" value={draft.weave} onChange={(value) => update({ weave: value })} />
          <Field label="Technique" value={draft.technique} onChange={(value) => update({ technique: value })} />
          <Field label="Density" value={draft.density} onChange={(value) => update({ density: value })} />
          <Field label="Occasion" value={draft.occasion} onChange={(value) => update({ occasion: value })} />
          <Field label="Region/style" value={draft.region_style} onChange={(value) => update({ region_style: value })} />
          <Field label="Price band" value={draft.price_band} onChange={(value) => update({ price_band: value })} />
          <Field label="Target customer" value={draft.target_customer} onChange={(value) => update({ target_customer: value })} />
          <Field label="Notes" value={draft.notes} onChange={(value) => update({ notes: value })} />
        </Grid>}
        {step === 3 && <div className="space-y-3">
          {draft.components.map((component, index) => <div key={index} className="rounded-lg bg-mist p-3"><Grid>
            <Select label="Component" value={component.component_type} onChange={(value) => updateComponent(index, "component_type", value)} options={componentChoices.map((item) => [item, item])} />
            <Field label="Motif" value={component.motif} onChange={(value) => updateComponent(index, "motif", value)} />
            <Field label="Palette" value={component.color_palette.join(", ")} onChange={(value) => updateComponent(index, "color_palette", value)} />
            <Field label="Fabric" value={component.fabric} onChange={(value) => updateComponent(index, "fabric", value)} />
            <Field label="Weave" value={component.weave} onChange={(value) => updateComponent(index, "weave", value)} />
            <Field label="Technique" value={component.technique} onChange={(value) => updateComponent(index, "technique", value)} />
            <Field label="Density" value={component.density} onChange={(value) => updateComponent(index, "density", value)} />
            <Field label="Notes" value={component.notes} onChange={(value) => updateComponent(index, "notes", value)} />
          </Grid></div>)}
          <button onClick={() => update({ components: [...draft.components, starter.components[0]] })} className="rounded-md bg-peacock px-4 py-3 text-sm font-bold text-white">Add component</button>
        </div>}
        {step === 4 && <div className="grid gap-3 md:grid-cols-3">{["AI suggested", "Human confirmed", "Needs review"].map((label) => <button key={label} className="rounded-lg bg-mist p-5 text-left font-black ring-1 ring-ink/10">{label}<p className="mt-2 text-sm font-normal text-ink/60">Component and vocabulary confidence will be stored with the design.</p></button>)}</div>}
        {step === 5 && <div className="rounded-lg bg-mist p-5"><p className="text-xl font-black">{draft.name}</p><p className="mt-2 text-ink/65">{draft.category} · {draft.collection} · {draft.components.length} components · draft status</p><button onClick={save} className="mt-5 rounded-md bg-ink px-5 py-3 font-bold text-white">Save / Approve</button></div>}
        <div className="mt-5 flex justify-between"><button onClick={() => setStep(Math.max(1, step - 1))} className="rounded-md bg-mist px-4 py-3 font-bold">Back</button><button onClick={() => setStep(Math.min(5, step + 1))} className="rounded-md bg-ink px-4 py-3 font-bold text-white">Next</button></div>
      </section>
    </div>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-3 md:grid-cols-2">{children}</div>;
}
function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="text-sm font-semibold text-ink/70">{label}<input value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 min-h-11 w-full rounded-md border border-ink/10 bg-mist px-3 text-ink outline-none" /></label>;
}
function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: string[][] }) {
  return <label className="text-sm font-semibold text-ink/70">{label}<select value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 min-h-11 w-full rounded-md border border-ink/10 bg-mist px-3 text-ink outline-none">{options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>;
}
