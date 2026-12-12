# Proposed cap taxonomy 1.0.0

58 independent attributes. Public research, not Palitu ground truth. Complete definitions, values, evidence rules, ownership and downstream uses are in `lib/vision/category/taxonomies/cap.v1.json`.

Snapback, mesh, panel count, brim and decoration are independent axes. Multiple decorations require separate region evidence. Commercial facts remain supplied; aesthetic associations remain inferred. Unknown, insufficient evidence and inapplicability are distinct.

## cap.headwear_type — Headwear type

Distinguish a brimmed cap from a bucket, visor, beanie or other headwear.

Values: ["baseball_cap", "bucket_hat", "visor", "beanie", "flat_cap", "other"]. Selection: single.
Ownership: product. Kind: observable. Sources: photograph.
Views: front, side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.style — Style associations

Visual style associations may coexist. Dad describes a soft low silhouette; trucker requires visible mesh. Snapback and fitted are not styles here.

Values: ["classic_baseball", "dad", "trucker", "camper", "cycling", "military", "sport", "fashion", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: front, side, rear.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.crown.structure — Crown structure

Apparent support of the crown; do not claim a particular internal stiffener.

Values: ["structured", "unstructured", "partly_structured"]. Selection: single.
Ownership: product. Kind: observable. Sources: photograph.
Views: front, side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.crown.profile — Crown height

Relative apparent low, medium or high crown in a usable side view; not a centimetre measurement.

Values: ["low", "mid", "high"]. Selection: single.
Ownership: product. Kind: observable. Sources: photograph.
Views: side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.crown.shape — Crown shape

Describe the visible crown profile independently of closure.

Values: ["rounded", "boxy", "pinched_front", "dome", "other"]. Selection: single.
Ownership: product. Kind: observable. Sources: photograph.
Views: front, side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.panel_count — Panel count

Count the complete construction seams only when the crown is sufficiently exposed; do not infer six from a front seam.

Values: ["4", "5", "6", "7", "8", "other"]. Selection: single.
Ownership: product. Kind: observable. Sources: photograph.
Views: top, rear.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.visor.shape — Brim shape

Visible curvature of the brim; manufacturing pre-curving cannot be established from appearance.

Values: ["flat", "curved", "short_bill", "none", "other"]. Selection: single.
Ownership: product. Kind: observable. Sources: photograph.
Views: side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.visor.length — Relative brim length

Apparent short, regular or long brim relative to the crown; physical length requires measurement.

Values: ["short", "regular", "long"]. Selection: single.
Ownership: product. Kind: observable. Sources: photograph.
Views: side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.back.construction — Back construction

Describe the photographed rear independently of the closure hardware.

Values: ["closed_fabric", "open_fabric", "mesh", "mixed", "other"]. Selection: single.
Ownership: product. Kind: observable. Sources: photograph.
Views: rear, side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.closure — Closure mechanism

Use the visible adjustment mechanism. A strap can also have a buckle; record compatible mechanisms separately.

Values: ["plastic_snap", "fabric_strap", "metal_buckle", "hook_and_loop", "elastic", "drawcord", "zip", "closed_no_adjuster", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: rear.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.eyelets — Eyelets

Visible ventilation construction; unseen panels do not establish absence.

Values: ["embroidered", "metal", "perforations", "none_visible", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: top, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.top_button — Top button

A top button is visibly present or the complete exposed top visibly lacks it.

Values: ["present", "absent"]. Selection: single.
Ownership: product. Kind: observable. Sources: photograph.
Views: top.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.construction.details — Construction details

Visible additional physical construction features; none on one side says nothing about hidden sides.

Values: ["piping", "contrast_stitching", "quilted", "rope_trim", "ear_flaps", "pocket", "reflective_trim", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: front, side, rear, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.sweatband — Sweatband appearance

Visible internal sweatband appearance only; technical absorbency needs supplied evidence.

Values: ["fabric", "mesh", "padded", "other"]. Selection: single.
Ownership: product. Kind: observable. Sources: photograph.
Views: interior.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.colour.primary — Primary photographic colour

Apparent primary colour in this photograph under its lighting. It is not a calibrated fabric or official colourway name.

Values: ["black", "white", "grey", "ivory", "beige", "brown", "red", "maroon", "orange", "yellow", "green", "olive", "teal", "blue", "navy", "purple", "pink", "multicolour", "other"]. Selection: single.
Ownership: photograph. Kind: observable. Sources: photograph.
Views: front, side, rear.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.colour.secondary — Secondary photographic colour

Apparent secondary colour in this photograph under its lighting. It is not a calibrated fabric or official colourway name.

Values: ["black", "white", "grey", "ivory", "beige", "brown", "red", "maroon", "orange", "yellow", "green", "olive", "teal", "blue", "navy", "purple", "pink", "multicolour", "other"]. Selection: single.
Ownership: photograph. Kind: observable. Sources: photograph.
Views: front, side, rear.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.colour.crown — Crown photographic colour

Apparent crown colour in this photograph under its lighting. It is not a calibrated fabric or official colourway name.

Values: ["black", "white", "grey", "ivory", "beige", "brown", "red", "maroon", "orange", "yellow", "green", "olive", "teal", "blue", "navy", "purple", "pink", "multicolour", "other"]. Selection: single.
Ownership: photograph. Kind: observable. Sources: photograph.
Views: front, side, rear.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.colour.visor — Visor photographic colour

Apparent visor colour in this photograph under its lighting. It is not a calibrated fabric or official colourway name.

Values: ["black", "white", "grey", "ivory", "beige", "brown", "red", "maroon", "orange", "yellow", "green", "olive", "teal", "blue", "navy", "purple", "pink", "multicolour", "other"]. Selection: single.
Ownership: photograph. Kind: observable. Sources: photograph.
Views: side, front.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.colour.artwork — Artwork photographic colour

Apparent artwork colour in this photograph under its lighting. It is not a calibrated fabric or official colourway name.

Values: ["black", "white", "grey", "ivory", "beige", "brown", "red", "maroon", "orange", "yellow", "green", "olive", "teal", "blue", "navy", "purple", "pink", "multicolour", "other"]. Selection: single.
Ownership: photograph. Kind: observable. Sources: photograph.
Views: front, rear, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.colour.distribution — Colour distribution

Visible spatial distribution of colours; do not infer hidden panels.

Values: ["solid_field", "two_tone", "colour_blocked", "gradient", "multicolour_pattern", "other"]. Selection: single.
Ownership: photograph. Kind: observable. Sources: photograph.
Views: front, side, rear.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.colour.contrast — Colour contrast

Relative observed contrast between visible components and decoration.

Values: ["low", "medium", "high"]. Selection: single.
Ownership: photograph. Kind: calculated. Sources: photograph.
Views: front, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.colour.saturation — Colour saturation

Photographic saturation, not permanent product dye saturation.

Values: ["muted", "medium", "vivid"]. Selection: single.
Ownership: photograph. Kind: calculated. Sources: photograph.
Views: front, side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.colour.palette — Measured palette

Measured photographic sRGB/CIELAB palette with method, image/region and proportions; never physical calibration.

Values: {"type": "palette", "space": "CIELAB_D65_sRGB", "max_colours": 8}. Selection: single.
Ownership: photograph. Kind: calculated. Sources: photograph.
Views: front, side, rear, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.pattern — Surface patterns

Patterns can coexist on independent panels or decorations; a solid field can have a patterned brim.

Values: ["solid", "camouflage", "stripes", "checks", "floral", "animal", "geometric", "all_over_graphic", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: front, side, rear.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.texture — Surface texture appearance

Describe what the surface resembles, without inferring fibre composition.

Values: ["smooth", "twill_like", "ribbed", "corduroy_like", "denim_like", "mesh", "knit_like", "suede_like", "fleece_like", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: detail, side, front.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.finish — Visible finish

Visible appearance only; washed/faded/distressed effects are not proof of a manufacturing process or damage history.

Values: ["washed_look", "faded_look", "distressed", "frayed", "acid_wash_look", "coated_look", "plain", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: front, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.decoration.presence — Decoration visible

Presence or absence only on a photographed, exposed region. Plain front never means plain back.

Values: ["present", "absent_on_visible_region"]. Selection: single.
Ownership: photograph. Kind: observable. Sources: photograph.
Views: front, rear, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.decoration.type — Decoration forms

Independent decorations can combine text, emblems and graphics. Repeat per logical decoration region.

Values: ["wordmark", "letter", "emblem", "illustration", "photograph_print", "abstract", "character", "number", "badge", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: front, rear, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.decoration.technique — Decoration technique appearance

Visible evidence of technique on one decoration; small listing images cannot reliably distinguish flat from raised stitching.

Values: ["flat_embroidery", "raised_embroidery", "print", "woven_patch", "embroidered_patch", "leather_like_patch", "rubber_like_patch", "metal_badge", "applique", "rhinestones", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.decoration.placement — Decoration placement

Record each independent visible placement, using wearer left/right only when orientation is established.

Values: ["front", "rear", "left_side", "right_side", "visor_top", "visor_under", "top", "all_over", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: front, rear, side, top, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.decoration.coverage — Relative decoration coverage

Fraction of the visible target region occupied by the decoration, not an unseen full-product area.

Values: ["small", "medium", "large", "all_over"]. Selection: single.
Ownership: photograph. Kind: calculated. Sources: photograph.
Views: front, rear, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.decoration.typography — Typography appearance

Compatible type treatments may coexist within one visible decoration.

Values: ["serif", "sans_serif", "script", "blackletter", "handwritten", "block", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: front, rear, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.decoration.visible_text — Visible text transcription

Verbatim visible text with obscured characters marked unresolved; never infer from title or brand. Jev Choice cannot supply free-text OCR.

Values: {"type": "string", "max_length": 300}. Selection: single.
Ownership: photograph. Kind: observable. Sources: photograph.
Views: front, rear, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Reviewed search, accessibility and creative claims.

## cap.decoration.text_treatment — Text treatment

Visible orientation, layering and finishing of text.

Values: ["arched", "straight", "stacked", "outline", "filled", "shadow", "gradient", "distressed", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: front, rear, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.decoration.composition — Composition

Arrangement of elements within the photographed region.

Values: ["centered", "offset", "symmetrical", "asymmetrical", "scattered", "layered", "all_over", "other"]. Selection: multiple.
Ownership: product. Kind: observable. Sources: photograph.
Views: front, rear, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.decoration.complexity — Visual complexity

Descriptive complexity of one decoration; subjective, requires review.

Values: ["minimal", "moderate", "complex"]. Selection: single.
Ownership: product. Kind: inferred. Sources: photograph.
Views: front, rear, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.decoration.theme — Artwork subjects and themes

Visible subject matter, not proof of brand licence, wearer preference or demographic identity.

Values: ["sports", "music", "nature", "animals", "travel", "automotive", "political", "slogan", "abstract", "pop_culture", "heritage", "other"]. Selection: multiple.
Ownership: product. Kind: inferred. Sources: photograph.
Views: front, rear, side, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.decoration.branding_prominence — Apparent branding prominence

Visual prominence of brand-like text or symbols, without authenticating a brand.

Values: ["none_visible", "subtle", "moderate", "prominent"]. Selection: single.
Ownership: photograph. Kind: inferred. Sources: photograph.
Views: front, rear, side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.decoration.instances — Independent decoration regions

List each visible decoration with its own region ID, evidence and attributes; never collapse distinct artworks into one winner.

Values: {"type": "region_references", "max_instances": 24}. Selection: single.
Ownership: photograph. Kind: observable. Sources: photograph.
Views: front, rear, side, top, detail.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.aesthetic.styles — Aesthetic styles

Subjective associations; compatible styles can coexist and merchant terminology may differ.

Values: ["minimal", "streetwear", "vintage", "sport", "outdoor", "workwear", "preppy", "playful", "statement", "other"]. Selection: multiple.
Ownership: product. Kind: inferred. Sources: photograph.
Views: front, side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.aesthetic.mood — Visual mood

Subjective appearance, not wearer emotion or purchase intent.

Values: ["quiet", "bold", "playful", "rugged", "technical", "nostalgic", "other"]. Selection: multiple.
Ownership: product. Kind: inferred. Sources: photograph.
Views: front, side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.aesthetic.design_language — Design language

Visual design associations, never an identity or authenticity assertion.

Values: ["typographic", "graphic", "heritage", "technical", "organic", "geometric", "other"]. Selection: multiple.
Ownership: product. Kind: inferred. Sources: photograph.
Views: front, side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.aesthetic.density — Visual density

Descriptive visible ornament density; hidden surfaces remain unknown.

Values: ["sparse", "medium", "dense"]. Selection: single.
Ownership: photograph. Kind: inferred. Sources: photograph.
Views: front, side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.aesthetic.styling — Styling associations

Optional merchandising suggestions, not gender, age, ethnicity or demographic inference.

Values: ["casual", "athletic", "outdoor", "occasion", "workwear", "other"]. Selection: multiple.
Ownership: product. Kind: inferred. Sources: photograph.
Views: front, side.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.material.composition — Material composition

Exact fibre percentages require a label, supplier, integration or physical test.

Values: {"type": "composition", "sum_max": 100}. Selection: single.
Ownership: product. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.material.name — Material name

Authoritative commercial fabric name; texture appearance is a different attribute.

Values: {"type": "string", "max_length": 200}. Selection: single.
Ownership: product. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.size.label — Size label

Supplied sellable size label, not a visual estimate.

Values: {"type": "string", "max_length": 100}. Selection: single.
Ownership: variant. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.fit — Fit specification

Supplied adjustable/stretch/fitted specification. Closure appearance does not establish fit.

Values: ["adjustable", "stretch_fit", "fitted", "other"]. Selection: single.
Ownership: variant. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.head_circumference_cm — Head circumference

Supplied or physically measured compatible head circumference/range, in cm.

Values: {"type": "number_range", "unit": "cm"}. Selection: single.
Ownership: variant. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.brand — Brand

Verified commercial brand record; visible logo text does not establish authenticity.

Values: {"type": "string", "max_length": 200}. Selection: single.
Ownership: product. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.collection — Collection

Supplier or brand collection, including proprietary New Era silhouette names.

Values: {"type": "string", "max_length": 200}. Selection: single.
Ownership: product. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.manufacturer — Manufacturer

Verified manufacturing party from commercial source records.

Values: {"type": "string", "max_length": 200}. Selection: single.
Ownership: product. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.country_of_origin — Country of origin

Declared manufacturing origin, never inferred from artwork or language.

Values: {"type": "string", "max_length": 100}. Selection: single.
Ownership: product. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.official_colourway — Official colourway

Supplier-defined colourway, separate from photographic colour.

Values: {"type": "string", "max_length": 200}. Selection: single.
Ownership: variant. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.performance — Performance claims

Documented claims such as UV protection, water resistance or wicking. Visible mesh alone proves none.

Values: ["uv_protection", "water_resistant", "waterproof", "moisture_wicking", "breathable_claim", "reflective_certified", "other"]. Selection: multiple.
Ownership: product. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.care — Care instructions

Label or supplier care instructions, never inferred from visible fabric.

Values: {"type": "string", "max_length": 1000}. Selection: single.
Ownership: product. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.dimensions_cm — Product dimensions

Actual brim/crown measurements with units and measurement provenance.

Values: {"type": "measurements", "unit": "cm"}. Selection: single.
Ownership: variant. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.

## cap.certifications — Certifications

Documented certifications, not inferred from a symbol.

Values: {"type": "string_array"}. Selection: multiple.
Ownership: product. Kind: supplied. Sources: merchant_record, supplier_record, integration_record, physical_inspection.
Views: No photograph can establish this value.
Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.
Business use: Assortment and reviewed product filtering.
