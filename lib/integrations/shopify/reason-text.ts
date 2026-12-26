/** Words the phone shows for a reason code. Unknown codes fall back to the code with spaces. */
export const REASON_TEXT: Record<string, string> = {
  options_and_sku_agree: "Design, colour, size and SKU all match",
  design_and_options_match: "Design, colour and size match; the SKU does not confirm it",
  only_the_sku_matches: "Only the SKU matches. Compare the name, colour and size",
  more_than_one_threadflo_variant: "More than one Threadflo colourway fits",
  no_threadflo_design_named_like_this_product: "No Threadflo design has this name",
  no_active_threadflo_variant: "No active Threadflo colourway fits",
  design_name_not_unique: "Two Threadflo designs share this name",
  no_colour_option: "Shopify has no colour for this variant",
  sku_repeated_in_shop: "This SKU is on more than one Shopify variant",
  sku_repeated_in_threadflo: "This SKU is on more than one Threadflo colourway",
  sku_names_an_archived_variant: "The SKU belongs to an archived colourway",
  sku_and_options_disagree: "The SKU belongs to an item with another colour or size",
  colourway_already_mapped: "The matching colourway is already linked to another Shopify variant",
  confirmed_variant_archived: "The linked colourway was archived",
  confirmed_variant_missing: "The linked colourway no longer exists",
  changed_in_shopify_after_confirmation: "Colour, size, SKU or inventory item changed in Shopify after you confirmed",
  changed_in_shopify_after_rejection: "Changed in Shopify after you rejected it",
  deleted_in_shopify: "Removed from Shopify",
  owner_confirmed: "Confirmed",
  owner_rejected: "Not a Threadflo item",
};
export const reasonText = (code: string) => REASON_TEXT[code] ?? code.replace(/_/g, " ");

const ORDER = ["color", "colour", "size"];
/** A Shopify item's options as the shop writes them: "Olive / M", colour first. Empty for an item without options. */
export const optionText = (o: Record<string, string>) => Object.entries(o).sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 9) - (ORDER.indexOf(b) + 1 || 9)).map(([, v]) => v).filter(v => v && v !== "Default Title").join(" / ");
