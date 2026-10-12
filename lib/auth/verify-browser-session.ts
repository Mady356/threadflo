import { isTemporaryAuthError } from "./session-policy";

type Session = { access_token: string; user: { id: string } };
type Result = { data: { session: Session | null }; error: { name?: string; status?: number } | null };
type SessionClient = { getSession(): Promise<Result>; refreshSession(): Promise<Result> };

/** One bounded recovery attempt, never an authentication bypass or retry loop. */
export async function verifyBrowserSession(auth: SessionClient, request: (token: string) => Promise<Response>): Promise<Response | null> {
  const initial = await auth.getSession();
  if (isTemporaryAuthError(initial.error)) throw initial.error;
  if (initial.error || !initial.data.session) return null;
  const session = initial.data.session;
  const response = await request(session.access_token);
  if (response.status !== 401) return response;

  // A tab or middleware may already have rotated credentials while this request
  // was in flight. Reuse that token before asking Auth to rotate again.
  const latest = await auth.getSession();
  if (isTemporaryAuthError(latest.error)) throw latest.error;
  if (latest.error || !latest.data.session) return null;
  if (latest.data.session.user.id !== session.user.id) throw Error("Account changed during session verification");
  const renewed = latest.data.session.access_token !== session.access_token
    ? latest
    : await auth.refreshSession();
  if (isTemporaryAuthError(renewed.error)) throw renewed.error;
  if (renewed.error || !renewed.data.session) return null;
  if (renewed.data.session.user.id !== session.user.id) throw Error("Account changed during session verification");
  return request(renewed.data.session.access_token);
}
