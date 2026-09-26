"use client";
import { useParams } from "next/navigation";
import { JobTimeline } from "@/components/threadflo/Desk";

export default function Page() {
  const params = useParams<{ id: string }>();
  return <JobTimeline id={decodeURIComponent(params.id)} />;
}
