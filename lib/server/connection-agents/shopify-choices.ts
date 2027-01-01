/** The choices of the shop's Shopify products, each with the Threadflo item a person matched it to. Read from the store; nothing calls Shopify. */
import type { Matched } from "@/lib/server/online-orders";
import type { AgentContext } from "./module";
import { askShop } from "./shopify-shop";

export type Choice = { product: string; choice: string; title: string | null; options: Record<string, string>; onSale: boolean; item: string | null; size: string | null; colour: string | null };
/** `products` null: every product with a matched choice. */
export const choicesOf = (ctx: AgentContext, shop: string, products: string[] | null) => askShop<Choice[]>(ctx, shop, "channel_choices_of", { p_products: products });
export const matchedOf = (choices: Choice[]): Matched[] => choices.flatMap(one => one.item ? [{ product: one.item, options: one.options, size: one.size, colour: one.colour }] : []);
