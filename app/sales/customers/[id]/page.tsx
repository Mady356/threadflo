"use client";

import { use, useMemo, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, RotateCcw, ShoppingBag, Sparkles } from "lucide-react";
import { SoftCard } from "@/components/os/SoftCard";
import { StatusBadge } from "@/components/os/StatusBadge";
import { TextileVisual } from "@/components/TextileVisual";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import type * as T from "@/lib/os-types";

const priceFor = (store: ReturnType<typeof useOSStore>, product: T.Product) =>
  store.inventoryUnits.find((unit) => unit.product_id === product.id)?.selling_price ||
  Number(product.price_band.match(/\d+/)?.[0] || 10) * 1000;

function textileColor(product: T.Product) {
  const text = `${product.title} ${product.color_note}`.toLowerCase();
  if (text.includes("blue")) return "Peacock teal";
  if (text.includes("rani") || text.includes("pink")) return "Rani pink";
  if (text.includes("green")) return "Mehendi green";
  if (text.includes("gold")) return "Ivory gold";
  return "Ajrakh indigo";
}

function MiniProductCard({ product, note }: { product: T.Product; note?: string | null }) {
  const s = useOSStore();
  return (
    <Link href={`/products/${product.id}`} className="grid grid-cols-[92px_1fr] overflow-hidden rounded-[22px] bg-white ring-1 ring-border">
      <div className="aspect-square bg-sageSoft">
        <TextileVisual title={product.title} color={textileColor(product)} category={product.category} />
      </div>
      <div className="p-3">
        <p className="font-black text-ink">{product.title}</p>
        <p className="mt-1 text-xs font-bold text-ink/50">Rs {priceFor(s, product).toLocaleString("en-IN")} · {formatStatusLabel(product.status)}</p>
        {note && <p className="mt-2 rounded-xl bg-sageSoft px-2 py-1 text-xs font-bold text-ink/55">{note}</p>}
      </div>
    </Link>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <SoftCard>
      <h2 className="text-xl font-black text-ink">{title}</h2>
      <div className="mt-4">{children}</div>
    </SoftCard>
  );
}

export default function CustomerPassportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const s = useOSStore();
  const passport = s.getCustomerPassport(id);

  const data = useMemo(() => {
    if (!passport) return null;
    const customer = s.parties.find((party) => party.id === passport.customer_id) || null;
    const auth = s.customerAuthIdentities.find((identity) => identity.customer_id === passport.customer_id) || null;
    const interactions = s.interactions
      .filter((interaction) => interaction.customer_passport_id === passport.id || interaction.customer_id === passport.customer_id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const productFor = (productId: string) => s.products.find((product) => product.id === productId) || null;
    const liked = interactions.filter((interaction) => ["liked", "wishlisted", "shortlisted", "carted"].includes(interaction.interaction_type));
    const rejected = interactions.filter((interaction) => interaction.interaction_type === "rejected");
    const shown = interactions.filter((interaction) => interaction.interaction_type === "shown");
    const sales = s.saleEntries
      .filter((sale) => sale.customer_passport_id === passport.id || sale.customer_id === passport.customer_id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const alterations = s.alterationRequests
      .filter((alteration) => alteration.customer_passport_id === passport.id || alteration.customer_id === passport.customer_id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const returns = s.salesReturns
      .filter((returnRow) => returnRow.customer_passport_id === passport.id || returnRow.customer_id === passport.customer_id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const preferences = s.customerPreferences.filter((preference) => preference.customer_passport_id === passport.id);
    const activeCart = s.getActiveCustomerCart(passport.id);
    const cartItems = activeCart ? s.customerCartItems.filter((item) => item.customer_cart_id === activeCart.id && item.status === "active") : [];
    const timeline = [
      ...interactions.map((interaction) => ({
        id: interaction.id,
        date: interaction.created_at,
        label: formatHumanLabel(interaction.interaction_type),
        detail: productFor(interaction.product_id)?.title || "Product",
        meta: interaction.reason || interaction.notes || null,
        href: `/products/${interaction.product_id}`,
      })),
      ...sales.map((sale) => ({
        id: sale.id,
        date: sale.created_at,
        label: "Sale recorded",
        detail: `Rs ${sale.total.toLocaleString("en-IN")}`,
        meta: sale.occasion || sale.payment_mode || null,
        href: "/sales?view=sold",
      })),
      ...alterations.map((alteration) => ({
        id: alteration.id,
        date: alteration.created_at,
        label: "Alteration",
        detail: productFor(alteration.product_id)?.title || "Product",
        meta: alteration.instructions,
        href: `/products/${alteration.product_id}`,
      })),
      ...returns.map((returnRow) => ({
        id: returnRow.id,
        date: returnRow.created_at,
        label: "Return",
        detail: productFor(returnRow.product_id)?.title || "Product",
        meta: returnRow.reason,
        href: `/products/${returnRow.product_id}`,
      })),
    ].sort((a, b) => b.date.localeCompare(a.date));
    return { customer, auth, interactions, liked, rejected, shown, sales, alterations, returns, preferences, activeCart, cartItems, productFor, timeline };
  }, [passport, s]);

  if (!passport || !data) {
    return (
      <SoftCard>
        <p className="text-xl font-black text-ink">Customer not found</p>
        <Link href="/sales" className="mt-4 inline-flex min-h-11 items-center rounded-full bg-sage px-5 text-sm font-black text-white">Back to Sales</Link>
      </SoftCard>
    );
  }

  const preferenceLine = [
    ...passport.preferred_categories,
    ...passport.preferred_colours,
    ...passport.preferred_fabrics,
    ...passport.preferred_occasions,
  ];

  return (
    <div className="space-y-5">
      <Link href="/sales" className="inline-flex items-center gap-2 text-sm font-black text-ink/55"><ArrowLeft size={16} />Back to Sales</Link>

      <SoftCard className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap gap-2">
              <StatusBadge value={passport.status} />
              <StatusBadge value={passport.otp_verified_at || data.auth?.otp_verified_at ? "OTP verified" : "OTP pending"} />
            </div>
            <h1 className="mt-3 font-display text-5xl text-ink">{passport.display_name}</h1>
            <p className="mt-2 text-sm font-bold text-ink/55">{passport.primary_phone || data.customer?.phone || "Phone pending"}</p>
            {passport.internal_notes && <p className="mt-3 max-w-2xl text-sm font-bold text-ink/60">{passport.internal_notes}</p>}
          </div>
          <Link href="/sales" className="inline-flex min-h-12 items-center rounded-full bg-sage px-5 text-sm font-black text-white">Open Sales</Link>
        </div>
      </SoftCard>

      <section className="grid gap-4 md:grid-cols-4">
        <SoftCard><p className="text-3xl font-black text-ink">{data.shown.length}</p><p className="text-sm font-bold text-ink/45">Shown</p></SoftCard>
        <SoftCard><p className="text-3xl font-black text-sageDark">{data.liked.length}</p><p className="text-sm font-bold text-ink/45">Liked</p></SoftCard>
        <SoftCard><p className="text-3xl font-black text-urgent">{data.rejected.length}</p><p className="text-sm font-bold text-ink/45">Rejected</p></SoftCard>
        <SoftCard><p className="text-3xl font-black text-ink">{data.cartItems.length}</p><p className="text-sm font-bold text-ink/45">Cart / Shortlist</p></SoftCard>
      </section>

      <section className="grid gap-5 xl:grid-cols-[1fr_1fr]">
        <Section title="Preferences">
          <div className="flex flex-wrap gap-2">
            {preferenceLine.length ? preferenceLine.map((item) => <span key={item} className="rounded-full bg-sageSoft px-3 py-2 text-sm font-black text-ink/65">{item}</span>) : <p className="text-sm font-bold text-ink/45">No preferences captured yet.</p>}
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <div className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/60">Budget<br /><span className="text-lg font-black text-ink">{passport.preferred_budget_min || passport.preferred_budget_max ? `Rs ${(passport.preferred_budget_min || 0).toLocaleString("en-IN")} - Rs ${(passport.preferred_budget_max || 0).toLocaleString("en-IN")}` : "Not set"}</span></div>
            <div className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/60">Notes<br /><span className="text-lg font-black text-ink">{passport.style_notes || passport.fit_notes || "No notes"}</span></div>
          </div>
          {data.preferences.length > 0 && <div className="mt-4 space-y-2">{data.preferences.slice(0, 5).map((preference) => <p key={preference.id} className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/60 ring-1 ring-border">{formatStatusLabel(preference.preference_type)}: {preference.preference_value}</p>)}</div>}
        </Section>

        <Section title="Activity Timeline">
          {data.timeline.length ? (
            <div className="space-y-3">
              {data.timeline.slice(0, 10).map((item) => (
                <Link key={item.id} href={item.href} className="block rounded-2xl bg-sageSoft p-3">
                  <p className="text-sm font-black text-ink">{item.label} · {item.detail}</p>
                  <p className="mt-1 text-xs font-bold text-ink/45">{new Date(item.date).toLocaleDateString("en-IN")}{item.meta ? ` · ${item.meta}` : ""}</p>
                </Link>
              ))}
            </div>
          ) : <p className="text-sm font-bold text-ink/45">No activity yet.</p>}
        </Section>
      </section>

      <section className="grid gap-5 xl:grid-cols-2">
        <Section title="Cart / Shortlist">
          {data.cartItems.length ? <div className="grid gap-3">{data.cartItems.map((item) => {
            const product = data.productFor(item.product_passport_id);
            return product ? <MiniProductCard key={item.id} product={product} note="Currently shortlisted" /> : null;
          })}</div> : <p className="text-sm font-bold text-ink/45">No products shortlisted yet.</p>}
        </Section>

        <Section title="Liked / Shortlisted">
          {data.liked.length ? <div className="grid gap-3">{data.liked.slice(0, 6).map((interaction) => {
            const product = data.productFor(interaction.product_id);
            return product ? <MiniProductCard key={interaction.id} product={product} note={interaction.notes || interaction.reason} /> : null;
          })}</div> : <p className="text-sm font-bold text-ink/45">No liked products yet.</p>}
        </Section>

        <Section title="Rejected">
          {data.rejected.length ? <div className="grid gap-3">{data.rejected.slice(0, 6).map((interaction) => {
            const product = data.productFor(interaction.product_id);
            return product ? <MiniProductCard key={interaction.id} product={product} note={interaction.reason || "Rejected"} /> : null;
          })}</div> : <p className="text-sm font-bold text-ink/45">No rejected products yet.</p>}
        </Section>
      </section>

      <section className="grid gap-5 xl:grid-cols-3">
        <Section title="Purchases">
          {data.sales.length ? <div className="space-y-3">{data.sales.map((sale) => <Link key={sale.id} href={`/print/sale-invoice/${sale.id}`} className="block rounded-2xl bg-sageSoft p-3"><ShoppingBag size={18} className="text-ink/40" /><p className="mt-2 font-black text-ink">Rs {sale.total.toLocaleString("en-IN")}</p><p className="text-xs font-bold text-ink/45">{sale.invoice_number || sale.id} · {sale.sale_date}</p></Link>)}</div> : <p className="text-sm font-bold text-ink/45">No purchases yet.</p>}
        </Section>
        <Section title="Alterations">
          {data.alterations.length ? <div className="space-y-3">{data.alterations.map((alteration) => <Link key={alteration.id} href={`/products/${alteration.product_id}`} className="block rounded-2xl bg-sageSoft p-3"><Sparkles size={18} className="text-ink/40" /><p className="mt-2 font-black text-ink">{formatStatusLabel(alteration.status)}</p><p className="text-xs font-bold text-ink/45">{alteration.instructions}</p></Link>)}</div> : <p className="text-sm font-bold text-ink/45">No alterations yet.</p>}
        </Section>
        <Section title="Returns">
          {data.returns.length ? <div className="space-y-3">{data.returns.map((returnRow) => <Link key={returnRow.id} href={`/print/sales-return/${returnRow.id}`} className="block rounded-2xl bg-sageSoft p-3"><RotateCcw size={18} className="text-ink/40" /><p className="mt-2 font-black text-ink">{returnRow.reason}</p><p className="text-xs font-bold text-ink/45">{returnRow.condition} · Rs {returnRow.refund_amount.toLocaleString("en-IN")}</p></Link>)}</div> : <p className="text-sm font-bold text-ink/45">No returns yet.</p>}
        </Section>
      </section>
    </div>
  );
}
