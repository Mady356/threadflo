/**
 * The Shopify variant review screen and API stay hidden until a Shopify sync writes observations for real merchants.
 * Set THREADFLO_SHOPIFY_VARIANT_REVIEW=1 to show them (local, staging, or a pilot the owner has approved).
 */
export const shopifyVariantReviewReleased = () => process.env.THREADFLO_SHOPIFY_VARIANT_REVIEW === "1";
