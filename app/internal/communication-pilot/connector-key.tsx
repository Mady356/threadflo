"use client";

import { useState } from "react";

/** Makes the key for the Mac connector and shows it once. It is never put in the address bar or stored by the page. */
export function ConnectorKey({ account, hasKey, create }: { account: string; hasKey: boolean; create: (account: string) => Promise<string> }) {
  const [state, setState] = useState<{ key?: string; busy?: boolean; failed?: boolean }>({});
  async function make() {
    setState({ busy: true });
    try { setState({ key: await create(account) }); } catch { setState({ failed: true }); }
  }
  return (
    <div>
      {state.key ? <p role="status">Paste this into the connector&apos;s setup on your Mac. It is shown once.<br /><code>{state.key}</code></p> : null}
      {state.failed ? <p role="alert">The key could not be created. Reload the page and try again.</p> : null}
      <button type="button" className="tf-button" disabled={state.busy} onClick={() => void make()}>{hasKey || state.key ? "Replace connection key" : "Create connection key"}</button>
      {hasKey ? <small> The Mac using the old key stops until you set it up again.</small> : null}
    </div>
  );
}
