"use client";

import { useState } from "react";
import { Glyph } from "../control-room/map/journey-icon";
import work from "../control-room/map/hq-work.module.css";
import styles from "./outreach.module.css";

/** Makes the key for the Mac connector and shows it once. It is never put in the address bar or stored by the page. */
export function ConnectorKey({ account, hasKey, create }: { account: string; hasKey: boolean; create: (account: string) => Promise<string> }) {
  const [state, setState] = useState<{ key?: string; busy?: boolean; failed?: boolean }>({});
  async function make() {
    setState({ busy: true });
    try { setState({ key: await create(account) }); } catch { setState({ failed: true }); }
  }
  return <div className={styles.key}>
    {state.key && <p role="status" className={styles.keyOnce}>Paste this into the connector’s setup on your Mac. It is shown once.<code>{state.key}</code></p>}
    {state.failed && <p role="alert" className={styles.problem}>The key could not be created. Reload the page and try again.</p>}
    <button type="button" className={work.btn} data-primary={!hasKey && !state.key || undefined} disabled={state.busy} onClick={() => void make()}>
      <Glyph name="key-round" />{hasKey || state.key ? "Replace connection key" : "Create connection key"}</button>
    {hasKey && !state.key && <small>The Mac using the old key stops until it is set up again.</small>}
  </div>;
}
