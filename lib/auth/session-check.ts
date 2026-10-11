/** Run outside the auth callback; only the most recent event may update UI. */
export function createSessionCheck<T>(load: () => Promise<T>, apply: (value: T) => void | Promise<void>, retry?: () => void) {
  let revision = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const invalidate = () => {
    revision += 1;
    clearTimeout(timer);
  };
  return {
    invalidate,
    schedule() {
      if (disposed) return;
      invalidate();
      const current = revision;
      timer = setTimeout(() => {
        void load().then(async value => {
          if (!disposed && current === revision) await apply(value);
        }).catch(() => {
          // Outages are not logout events. Data APIs still authorize requests.
          if (!disposed && current === revision) retry?.();
        });
      }, 0);
    },
    dispose() { disposed = true; invalidate(); },
  };
}
