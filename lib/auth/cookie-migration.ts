/** Remove host-only session cookies left behind when enabling subdomain SSO.
 * Same-name host and parent-domain cookies otherwise coexist; the SDK can read
 * the old refresh token even immediately after a successful password login.
 * Never copy tokens or delete the parent-domain cookie / unrelated app data.
 */
export function clearHostOnlyAuthCookies(input: {
  domain?: string;
  hostname: string;
  projectUrl: string;
  cookieNames: string[];
  remove: (cookie: string) => void;
}) {
  const domain = input.domain?.replace(/^\./, "").toLowerCase();
  if (!domain) return;
  const hostname = input.hostname.toLowerCase();
  // At the apex, a deletion without Domain would remove the shared cookie too.
  if (hostname === domain || !hostname.endsWith(`.${domain}`)) return;
  const key = `sb-${new URL(input.projectUrl).hostname.split(".")[0]}-auth-token`;
  for (const name of Array.from(new Set(input.cookieNames))) {
    if (name !== key && !new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.\\d+$`).test(name)) continue;
    input.remove(`${name}=; Path=/; Max-Age=0; SameSite=Lax`);
  }
}
