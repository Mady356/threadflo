export class IntelligenceError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  query: Record<string, string> = {},
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(
    "/api/intelligence/workspace?" + new URLSearchParams(query),
    {
      method: body ? "POST" : "GET",
      cache: "no-store",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: signal || AbortSignal.timeout(55000),
    },
  );
  const data = await response.json();
  if (!response.ok)
    throw new IntelligenceError(
      data.error || "Intelligence is unavailable",
      response.status,
    );
  return data;
}
