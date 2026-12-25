import { LiveWhatsApp } from "@/components/threadflo/whatsapp/LiveWhatsApp";
export const metadata = { title: "WhatsApp · Threadflo" };
/** The screens live here, not in the page, so they are not rebuilt on every step. `children` is empty. */
export default function Layout({ children }: { children: React.ReactNode }) { return <><LiveWhatsApp />{children}</>; }
