"use client";
import { useState } from "react";
import vocabulary from "@/lib/smart-capture/contracts/clothing-vocabulary.v1.json";
import schema from "@/lib/smart-capture/contracts/clothing-profile.schema.json";
import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";
import { captureJSON } from "@/lib/smart-capture/client";
import { visionButton, visionInput } from "./DocumentCapture";
export function ManualClothingDetail({
  profile,
  onSaved,
  initialKey = "colour.primary",
  defaultOpen = false,
}: {
  profile: ClothingProfile;
  onSaved: (p: ClothingProfile) => void;
  initialKey?: string;
  defaultOpen?: boolean;
}) {
  const [componentId, setComponentId] = useState(
    profile.components[0].component_id,
  );
  const [region, setRegion] = useState(""),
    [key, setKey] = useState(initialKey),
    [value, setValue] = useState(""),
    [values, setValues] = useState<string[]>([]),
    [basis, setBasis] = useState("staff_observed"),
    [note, setNote] = useState(""),
    [availability, setAvailability] = useState("value"),
    [unit, setUnit] = useState("cm"),
    [constituents, setConstituents] = useState([
      { fibre: "silk", percentage: "" },
    ]),
    [complete, setComplete] = useState(false),
    [method, setMethod] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const component =
    profile.components.find((c) => c.component_id === componentId) ||
    profile.components[0];
  const attributes = vocabulary.attributes.filter(
    (a) =>
      (a.categories as string[]).includes(component.category) &&
      a.value_type !== 'structured' &&
      (!('ownership' in a) || a.ownership !== 'variant' || Boolean(profile.subject.variant_id)) &&
      (a.region_kinds === null ||
        (region
          ? (a.region_kinds as string[]).includes(
              component.region_slots.find((r) => r.region_id === region)
                ?.kind || "",
            )
          : a.region_kinds.length === 0)),
  );
  const attribute = attributes.find((a) => a.key === key) || attributes[0];
  const bases =
    attribute?.allowed_basis.filter(
      (b) => !["visual_inference", "legacy_imported"].includes(b),
    ) || [];
  const selectedBasis = bases.includes(basis) ? basis : bases[0];
  async function save() {
    if (!attribute) return;
    setBusy(true);
    setError("");
    try {
      let typed: unknown = value;
      if (attribute.value_type === "enum_list") typed = values;
      if (
        attribute.value_type === "length" ||
        attribute.value_type === "weight"
      )
        typed = {
          amount: Number(value),
          unit: attribute.value_type === "weight" ? "g" : unit,
        };
      if (attribute.value_type === "composition")
        typed = {
          constituents: constituents.map((c) => ({
            fibre: c.fibre,
            percentage: c.percentage === "" ? null : Number(c.percentage),
          })),
          percentages_complete: complete,
        };
      const r = await captureJSON(
        `/api/capture/profiles/${profile.profile_id}`,
        {
          action: "manual",
          revision: profile.revision,
          target: {
            component_id: component.component_id,
            region_id: region || null,
          },
          attribute_key: attribute.key,
          availability,
          value: availability === "value" ? typed : null,
          basis: selectedBasis,
          note,
          method,
        },
      );
      onSaved(r.profile as ClothingProfile);
      setNote("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Detail not saved");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details open={defaultOpen || undefined} className="min-w-0 max-w-full rounded-xl border p-3">
      <summary className="min-h-11">Add a correction or declaration</summary>
      <div className="grid min-w-0 grid-cols-1 gap-3">
        {error ? <p role="alert">{error}</p> : null}
        <label>
          Component
          <select
            className={visionInput}
            value={component.component_id}
            onChange={(e) => {
              setComponentId(e.target.value);
              setRegion("");
            }}
          >
            {profile.components.map((c) => (
              <option key={c.component_id} value={c.component_id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Part
          <select
            className={visionInput}
            value={region}
            onChange={(e) => setRegion(e.target.value)}
          >
            <option value="">Whole component</option>
            {component.region_slots.map((r) => (
              <option value={r.region_id} key={r.region_id}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Detail
          <select
            className={visionInput}
            value={attribute?.key || ""}
            onChange={(e) => {
              setKey(e.target.value);
              setValue("");
              setValues([]);
            }}
          >
            {attributes.map((a) => (
              <option value={a.key} key={a.key}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs">{attribute?.notes}</p>
        <label>
          Availability
          <select
            className={visionInput}
            value={availability}
            onChange={(e) => setAvailability(e.target.value)}
          >
            <option value="value">Known candidate</option>
            <option value="unknown">Attempted, unresolved</option>
          </select>
        </label>
        {availability === "value" ? (
          <>
            <label>
              Basis
              <select
                className={visionInput}
                value={selectedBasis}
                onChange={(e) => setBasis(e.target.value)}
              >
                {bases.map((b) => (
                  <option value={b} key={b}>
                    {b.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </label>
            {attribute?.value_type === "enum" ? (
              <label>
                Value
                <select
                  className={visionInput}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                >
                  <option value="">Choose…</option>
                  {("values" in attribute ? attribute.values : [])?.map((v) => (
                    <option value={v} key={v}>
                      {v.replaceAll("_", " ")}
                    </option>
                  ))}
                </select>
              </label>
            ) : attribute?.value_type === "enum_list" ? (
              <div className="grid grid-cols-2 gap-2">
                {("values" in attribute ? attribute.values : [])?.map((v) => (
                  <label
                    className="flex min-h-11 items-center gap-2 text-sm"
                    key={v}
                  >
                    <input
                      type="checkbox"
                      checked={values.includes(v)}
                      onChange={(e) =>
                        setValues(
                          e.target.checked
                            ? [...values, v]
                            : values.filter((x) => x !== v),
                        )
                      }
                    />
                    {v.replaceAll("_", " ")}
                  </label>
                ))}
              </div>
            ) : attribute?.value_type === "composition" ? (
              <>
                {constituents.map((c, i) => (
                  <div
                    className="grid min-w-0 grid-cols-1 gap-2 rounded-xl border p-2"
                    key={i}
                  >
                    <label>
                      Declared fibre
                      <select
                        className={visionInput}
                        value={c.fibre}
                        onChange={(e) =>
                          setConstituents((rows) =>
                            rows.map((r, j) =>
                              j === i ? { ...r, fibre: e.target.value } : r,
                            ),
                          )
                        }
                      >
                        {schema.$defs.composition.properties.constituents.items.properties.fibre.enum.map(
                          (f) => (
                            <option key={f}>{f}</option>
                          ),
                        )}
                      </select>
                    </label>
                    <label>
                      Declared percentage (blank if unspecified)
                      <input
                        className={visionInput}
                        type="number"
                        min="0"
                        max="100"
                        value={c.percentage}
                        onChange={(e) =>
                          setConstituents((rows) =>
                            rows.map((r, j) =>
                              j === i
                                ? { ...r, percentage: e.target.value }
                                : r,
                            ),
                          )
                        }
                      />
                    </label>
                    {constituents.length > 1 ? (
                      <button
                        type="button"
                        className={visionButton}
                        onClick={() =>
                          setConstituents((rows) =>
                            rows.filter((_, j) => j !== i),
                          )
                        }
                      >
                        Remove constituent
                      </button>
                    ) : null}
                  </div>
                ))}
                <button
                  type="button"
                  className={visionButton}
                  disabled={constituents.length >= 12}
                  onClick={() =>
                    setConstituents((rows) => [
                      ...rows,
                      { fibre: "other", percentage: "" },
                    ])
                  }
                >
                  Add declared constituent
                </button>
                <label className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={complete}
                    onChange={(e) => setComplete(e.target.checked)}
                  />
                  The declaration gives a complete 100% composition
                </label>
              </>
            ) : (
              <label>
                Value
                <input
                  className={visionInput}
                  type={
                    ["length", "weight"].includes(attribute?.value_type || "")
                      ? "number"
                      : "text"
                  }
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              </label>
            )}
            {attribute?.value_type === "length" ? (
              <label>
                Unit
                <select
                  className={visionInput}
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                >
                  {schema.$defs.length.properties.unit.enum.map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              </label>
            ) : attribute?.value_type === "weight" ? (
              <p>Weight in grams</p>
            ) : null}
            {selectedBasis === "measured" ? (
              <label>
                Actual method
                <select
                  className={visionInput}
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                >
                  <option value="">Choose…</option>
                  {["tape", "ruler", "scale", "other"].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
            ) : null}
          </>
        ) : null}
        <label>
          Original wording, source or inspection note
          <textarea
            className={visionInput}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={3000}
          />
        </label>
        <p className="text-xs">
          A declaration remains declared, even after acceptance. This does not
          verify fibre purity, metal content or certification.
        </p>
        <button
          type="button"
          className={visionButton}
          disabled={busy || !note.trim()}
          onClick={() => void save()}
        >
          Save candidate for review
        </button>
      </div>
    </details>
  );
}
