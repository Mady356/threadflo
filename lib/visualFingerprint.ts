import type * as T from "@/lib/os-types";

export const visualFingerprintOptions = {
  product_type: ["Saree", "Lehenga", "Ghagra Set", "Suit", "Dupatta", "Blouse", "Fabric", "Component", "Other"],
  occasion: ["Wedding", "Festive", "Engagement", "Reception", "Sangeet", "Mehendi", "Casual", "Formal", "Everyday", "Party", "Other"],
  customer_segment: ["Bride", "Bridesmaid", "Mother", "Guest", "Teen", "Kids", "General", "Premium", "Other"],
  fabric_type: ["Silk", "Raw Silk", "Banarasi", "Chanderi", "Georgette", "Chiffon", "Organza", "Velvet", "Cotton", "Net", "Brocade", "Crepe", "Satin", "Linen", "Mixed", "Unknown", "Other"],
  texture: ["Smooth", "Crisp", "Soft", "Heavy", "Flowing", "Structured", "Sheer", "Textured", "Woven", "Embellished", "Unknown"],
  drape: ["Flowing", "Structured", "Stiff", "Soft", "Lightweight", "Heavy", "Unknown"],
  shine: ["Matte", "Subtle sheen", "Glossy", "Metallic", "Rich shine", "Unknown"],
  colour_family: ["Red", "Maroon", "Rani Pink", "Pink", "Peach", "Orange", "Yellow", "Green", "Blue", "Navy", "Purple", "Ivory", "White", "Beige", "Gold", "Silver", "Black", "Multicolour", "Pastel", "Jewel Tone", "Neutral", "Other"],
  metallic_tone: ["Gold", "Silver", "Rose Gold", "Antique Gold", "Copper", "None", "Mixed"],
  contrast_level: ["Low contrast", "Tonal", "Medium contrast", "High contrast", "Multicolour contrast"],
  work_type: ["Zari", "Zardozi", "Sequins", "Mirror Work", "Thread Embroidery", "Gota Patti", "Pearl Work", "Cutdana", "Resham", "Aari", "Patch Work", "Printed", "Woven", "Plain", "Stone Work", "Bead Work", "Mixed Work", "Unknown", "Other"],
  motif_type: ["Floral", "Paisley", "Geometric", "Traditional", "Abstract", "Buti", "Animal/Bird", "Temple", "Stripes", "Checks", "Repeating Pattern", "Scattered Motifs", "No Motif", "Unknown"],
  work_density: ["None", "Light", "Medium", "Medium-heavy", "Heavy", "All-over heavy"],
  placement: ["All-over", "Border only", "Pallu/Dupatta only", "Body scattered", "Neckline", "Sleeve", "Hem", "Panel-based", "Motif clusters", "Unknown"],
  hand_or_machine: ["Handwork", "Machine work", "Mixed", "Unknown"],
  catalogue_photo_status: ["photo_needed", "pending_review", "approved", "rejected", "not_needed"],
} as const;

export type DesignField = {
  group: string;
  key: string;
  label: string;
  input: "select" | "text" | "textarea" | "tags";
  options?: readonly string[];
};

export const visualFingerprintFieldGroups: Array<{ id: string; title: string; fields: DesignField[] }> = [
  {
    id: "product_identity",
    title: "Product Identity",
    fields: [
      { group: "product_identity", key: "product_type", label: "Product Type", input: "select", options: visualFingerprintOptions.product_type },
      { group: "product_identity", key: "category", label: "Category", input: "text" },
      { group: "product_identity", key: "subcategory", label: "Subcategory", input: "text" },
      { group: "product_identity", key: "occasion", label: "Occasion", input: "select", options: visualFingerprintOptions.occasion },
      { group: "product_identity", key: "style_tags", label: "Style Tags", input: "tags" },
      { group: "product_identity", key: "collection", label: "Collection", input: "text" },
      { group: "product_identity", key: "season", label: "Season", input: "text" },
      { group: "product_identity", key: "customer_segment", label: "Customer Segment", input: "select", options: visualFingerprintOptions.customer_segment },
    ],
  },
  {
    id: "fabric_material",
    title: "Fabric & Material",
    fields: [
      { group: "fabric_material", key: "fabric_type", label: "Fabric Type", input: "select", options: visualFingerprintOptions.fabric_type },
      { group: "fabric_material", key: "texture", label: "Texture", input: "select", options: visualFingerprintOptions.texture },
      { group: "fabric_material", key: "weight", label: "Weight", input: "text" },
      { group: "fabric_material", key: "transparency", label: "Transparency", input: "text" },
      { group: "fabric_material", key: "drape", label: "Drape", input: "select", options: visualFingerprintOptions.drape },
      { group: "fabric_material", key: "shine", label: "Shine", input: "select", options: visualFingerprintOptions.shine },
      { group: "fabric_material", key: "stretch", label: "Stretch", input: "text" },
      { group: "fabric_material", key: "lining", label: "Lining", input: "text" },
      { group: "fabric_material", key: "fabric_notes", label: "Fabric Notes", input: "textarea" },
    ],
  },
  {
    id: "colour",
    title: "Colour",
    fields: [
      { group: "colour", key: "primary_colour", label: "Primary Colour", input: "select", options: visualFingerprintOptions.colour_family },
      { group: "colour", key: "secondary_colour", label: "Secondary Colour", input: "select", options: visualFingerprintOptions.colour_family },
      { group: "colour", key: "accent_colour", label: "Accent Colour", input: "select", options: visualFingerprintOptions.colour_family },
      { group: "colour", key: "metallic_tone", label: "Metallic Tone", input: "select", options: visualFingerprintOptions.metallic_tone },
      { group: "colour", key: "colour_family", label: "Colour Family", input: "select", options: visualFingerprintOptions.colour_family },
      { group: "colour", key: "exact_colour_note", label: "Exact Colour Note", input: "text" },
      { group: "colour", key: "contrast_level", label: "Contrast Level", input: "select", options: visualFingerprintOptions.contrast_level },
    ],
  },
  {
    id: "work_pattern",
    title: "Work / Embroidery / Pattern",
    fields: [
      { group: "work_pattern", key: "work_type", label: "Work Type", input: "select", options: visualFingerprintOptions.work_type },
      { group: "work_pattern", key: "embroidery_type", label: "Embroidery Type", input: "text" },
      { group: "work_pattern", key: "print_type", label: "Print Type", input: "text" },
      { group: "work_pattern", key: "weave_type", label: "Weave Type", input: "text" },
      { group: "work_pattern", key: "motif_type", label: "Motif Type", input: "select", options: visualFingerprintOptions.motif_type },
      { group: "work_pattern", key: "work_density", label: "Work Density", input: "select", options: visualFingerprintOptions.work_density },
      { group: "work_pattern", key: "placement", label: "Placement", input: "select", options: visualFingerprintOptions.placement },
      { group: "work_pattern", key: "thread_type", label: "Thread Type", input: "text" },
      { group: "work_pattern", key: "stone_bead_work", label: "Stone / Bead Work", input: "text" },
      { group: "work_pattern", key: "hand_or_machine", label: "Hand or Machine", input: "select", options: visualFingerprintOptions.hand_or_machine },
      { group: "work_pattern", key: "work_notes", label: "Work Notes", input: "textarea" },
    ],
  },
  {
    id: "catalogue",
    title: "Catalogue Details",
    fields: [
      { group: "catalogue", key: "customer_facing_name", label: "Customer-facing Name", input: "text" },
      { group: "catalogue", key: "customer_description", label: "Customer Description", input: "textarea" },
      { group: "catalogue", key: "styling_notes", label: "Styling Notes", input: "textarea" },
      { group: "catalogue", key: "care_notes", label: "Care Notes", input: "textarea" },
      { group: "catalogue", key: "catalogue_photo_status", label: "Catalogue Photo Status", input: "select", options: visualFingerprintOptions.catalogue_photo_status },
    ],
  },
];

export const normalizedProductType = (productType: string) => {
  const text = productType.toLowerCase();
  if (text.includes("saree") || text.includes("sari")) return "Saree";
  if (text.includes("lehenga")) return "Lehenga";
  if (text.includes("ghagra")) return "Ghagra Set";
  if (text.includes("suit")) return "Suit";
  if (text.includes("dupatta")) return "Dupatta";
  if (text.includes("blouse")) return "Blouse";
  if (text.includes("fabric")) return "Fabric";
  return productType || "Product";
};

export const attributeMap = (attributes: T.ProductVisualAttribute[]) => new Map(attributes.map((item) => [`${item.attribute_group}.${item.attribute_key}`, item]));

export const attributeValue = (attributes: T.ProductVisualAttribute[], key: string, fallback = "") => {
  const found = attributes.find((item) => item.attribute_key === key);
  return found?.attribute_value || fallback;
};
