"use client";

import { useEffect } from "react";

export default function AppError({ error }: { error: Error }) {
  useEffect(() => {
    if (error.name === "ChunkLoadError") window.dispatchEvent(new Event("threadflo:chunk-error"));
  }, [error]);
  if (error.name !== "ChunkLoadError") throw error;
  return (
    <main className="tf-loading" role="alert">
      Part of threadflo could not load. Check your connection and resolve any interrupted work before refreshing.
    </main>
  );
}
