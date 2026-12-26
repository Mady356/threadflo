import { notFound } from "next/navigation";
import { VyaparImportPage } from "@/components/threadflo/vyapar/VyaparImport";
export const dynamic = "force-dynamic";
export default function Page() { if (process.env.THREADFLO_VYAPAR_IMPORT !== "on") notFound(); return <VyaparImportPage />; }
