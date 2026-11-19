/** Resume navigation only: never replay capture, checkout or other URL actions. */
export function lastScreenKey(user: string, business: string) {
  return `threadflo:last-screen:v1:${encodeURIComponent(business)}:${encodeURIComponent(user)}`;
}

export function resumableScreen(href: string): string | null {
  if (!href.startsWith('/') || href.startsWith('//') || /[\\\u0000-\u0020]/.test(href)) return null;
  const url = new URL(href, 'https://threadflo.invalid');
  if (!/^\/(purchase|production|sales|more|intelligence|r)(\/|$)/.test(url.pathname)
    || url.pathname.startsWith('/more/unavailable')) return null;
  const query = new URLSearchParams();
  // These identify an existing view. Search text, signed URLs and action flags
  // are deliberately not retained in browser storage.
  for (const key of ['entity', 'job', 'worker', 'section', 'view', 'records', 'id', 'visit', 'sourceOrder']) {
    const value = url.searchParams.get(key);
    if (value && /^[a-zA-Z0-9_-]{1,100}$/.test(value)) query.set(key, value);
  }
  return `${url.pathname}${query.size ? `?${query}` : ''}`;
}
