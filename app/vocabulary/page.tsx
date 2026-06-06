"use client";

import { useState } from "react";
import { HubHeader } from "@/components/HubHeader";
import { StageBadge } from "@/components/StageBadge";
import { useAppStore } from "@/lib/store";

const categories = ["motifs", "colors", "fabrics", "techniques", "weave types", "border types", "pallu types", "occasions", "regions/styles", "defect types", "production stages", "customer feedback tags"];

export default function VocabularyPage() {
  const { vocabularyTerms, addVocabularyTerm } = useAppStore();
  const [category, setCategory] = useState(categories[0]);
  const [name, setName] = useState("");
  const filtered = vocabularyTerms.filter((term) => term.category === category);
  return <div>
    <HubHeader title="Design Vocabulary" subtitle="Canonical vocabulary powers AI normalization, search, component attributes, QC tags, and customer feedback. New words can enter fast, but stay pending until reviewed." />
    <div className="mb-4 grid gap-2 md:grid-cols-[220px_1fr_auto]">
      <select value={category} onChange={(event) => setCategory(event.target.value)} className="min-h-11 rounded-md border border-ink/10 bg-white px-3 font-semibold outline-none">{categories.map((item) => <option key={item}>{item}</option>)}</select>
      <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Add a term from today’s work" className="min-h-11 rounded-md border border-ink/10 bg-white px-3 outline-none" />
      <button onClick={() => { if (name) { addVocabularyTerm({ canonical_name: name, category, description: "Added from vocabulary screen", synonyms: [name] }); setName(""); } }} className="rounded-md bg-ink px-4 py-3 text-sm font-bold text-white">Add pending</button>
    </div>
    <div className="grid gap-3 md:grid-cols-3">
      {filtered.map((term) => <article key={term.id} className="rounded-lg bg-white p-4 shadow-soft ring-1 ring-ink/10"><div className="flex items-start justify-between gap-3"><h3 className="font-black">{term.canonical_name}</h3><StageBadge value={term.review_status} /></div><p className="mt-2 text-sm text-ink/65">{term.description}</p><p className="mt-3 text-xs font-semibold text-ink/50">Synonyms: {term.synonyms.join(", ")}</p></article>)}
    </div>
  </div>;
}
