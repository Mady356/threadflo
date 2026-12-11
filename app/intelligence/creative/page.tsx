import Link from "next/link";
import { creativeLocalEnabled } from "@/lib/server/intelligence-creative";
import CreativeProject from "@/components/threadflo/intelligence/CreativeProject";

export default async function Page({searchParams}: {searchParams: Promise<Record<string, string | undefined>>}) {
  const query = await searchParams;
  if (!creativeLocalEnabled()) return <main className="in-page"><h1>Creative projects</h1><p>The isolated creative workspace is unavailable.</p><Link href="/intelligence">Back to Intelligence</Link></main>;
  return <CreativeProject branch={query.branch ?? ""} product={query.product ?? ""} profile={query.profile} initial={query.project} />;
}
