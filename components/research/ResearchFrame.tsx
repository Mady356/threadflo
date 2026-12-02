export function Frame({ children }: { children: React.ReactNode }) {
  return <div className="rx-root"><style>{CSS}</style>{children}</div>;
}

const CSS = `
.rx-root{position:fixed;inset:0;overflow:auto;z-index:40;background:var(--rx-bg);color:var(--rx-fg);font:13px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;padding:16px 20px 60px;
 --rx-bg:#f7f7f5;--rx-card:#fff;--rx-fg:#1c1c1a;--rx-muted:#6b6b66;--rx-line:#e3e3de;--rx-ok:#1f7a3a;--rx-warn:#9a5b00;--rx-bad:#b42318;--rx-info:#1d5fa8;--rx-accent:#2c2c28}
@media (prefers-color-scheme: dark){.rx-root{--rx-bg:#151514;--rx-card:#1e1e1c;--rx-fg:#ecece7;--rx-muted:#a3a39c;--rx-line:#33332f;--rx-ok:#5cc27f;--rx-warn:#e0a43b;--rx-bad:#ff7b6b;--rx-info:#7fb2ff;--rx-accent:#ecece7}}
.rx-root h1,.rx-root h2,.rx-root h3,.rx-root h4{color:var(--rx-fg)!important;font-family:inherit;letter-spacing:0}.rx-root h1{font-size:20px;margin:0}.rx-root h2{font-size:15px;margin:0 0 10px}.rx-root h3{font-size:13px;margin:12px 0 6px}.rx-root h4{font-size:12px;margin:6px 0}
.rx-head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;flex-wrap:wrap;margin-bottom:10px}.rx-head-right{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.rx-muted{color:var(--rx-muted)}.rx-tabs{display:flex;gap:4px;border-bottom:1px solid var(--rx-line);margin:8px 0 12px;overflow-x:auto}
.rx-tabs a[aria-current=page]{border-bottom-color:var(--rx-accent);font-weight:600}.rx-tabs button{border:0;background:none;padding:8px 12px;cursor:pointer;color:var(--rx-muted);border-bottom:2px solid transparent;font:inherit}.rx-tabs .rx-on{color:var(--rx-fg);border-bottom-color:var(--rx-accent);font-weight:600}
.rx-card{background:var(--rx-card);border:1px solid var(--rx-line);border-radius:8px;padding:14px;margin-bottom:14px;overflow-x:auto}
.rx-table{border-collapse:collapse;width:100%}.rx-table th,.rx-table td{border-bottom:1px solid var(--rx-line);padding:6px 8px;text-align:left;vertical-align:top}.rx-table th{font-weight:600;color:var(--rx-muted);white-space:nowrap}
.rx-dense td,.rx-dense th{padding:3px 6px;font-size:12px}.rx-click tbody tr{cursor:pointer}.rx-click tbody tr:hover,.rx-sel{background:color-mix(in srgb,var(--rx-info) 10%,transparent)}
.rx-badge{display:inline-block;padding:1px 7px;border-radius:10px;font-size:11px;margin:0 4px 2px 0;border:1px solid currentColor;white-space:nowrap}
.rx-ok{color:var(--rx-ok)}.rx-warn{color:var(--rx-warn)}.rx-bad{color:var(--rx-bad)}.rx-info{color:var(--rx-info)}.rx-badge.rx-muted{color:var(--rx-muted)}.rx-warn-text{color:var(--rx-warn);font-size:12px}
.rx-root button,.rx-button,.rx-root select,.rx-root input:not([type=checkbox]){font:inherit;padding:5px 9px;border:1px solid var(--rx-line);border-radius:6px;background:var(--rx-card);color:var(--rx-fg);cursor:pointer;text-decoration:none}
.rx-root button:disabled{opacity:.5;cursor:default}.rx-primary{background:var(--rx-accent)!important;color:var(--rx-bg)!important;border-color:var(--rx-accent)!important}.rx-danger{color:var(--rx-bad)!important}
.rx-form{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}.rx-actions{white-space:nowrap}.rx-actions button{margin-right:4px}
.rx-error{border:1px solid var(--rx-bad);color:var(--rx-bad);border-radius:6px;padding:8px 10px;margin:8px 0}.rx-note{border:1px solid var(--rx-info);border-radius:6px;padding:8px 10px;margin:8px 0}
.rx-empty{padding:24px;text-align:center;color:var(--rx-muted);border:1px dashed var(--rx-line);border-radius:8px}
.rx-split{display:flex;gap:14px;align-items:flex-start}.rx-grow{flex:1;min-width:0}.rx-detail{width:min(48%,720px);max-height:calc(100vh - 140px);overflow:auto;position:sticky;top:0}.rx-detail-head{display:flex;justify-content:space-between}
.rx-sbs{display:grid;grid-template-columns:1fr 1fr;gap:12px}.rx-side{display:flex;flex-direction:column;gap:6px}
.rx-json{font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:color-mix(in srgb,var(--rx-line) 35%,transparent);padding:8px;border-radius:6px;overflow:auto;max-height:520px}
.rx-indent{padding-left:14px;border-left:1px dotted var(--rx-line)}.rx-key{color:var(--rx-muted)}.rx-str{color:var(--rx-ok)}.rx-num{color:var(--rx-info)}.rx-null{color:var(--rx-muted);font-style:italic}.rx-masked{color:var(--rx-warn)}.rx-type{color:var(--rx-muted)}
.rx-exact{font-size:10px;color:var(--rx-muted)}.rx-changed{background:color-mix(in srgb,var(--rx-warn) 18%,transparent)}.rx-chip{display:inline-block;margin:0 4px 2px 0;padding:0 5px;border:1px solid var(--rx-line);border-radius:4px}
.rx-stats{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}.rx-stats button{display:flex;flex-direction:column;align-items:flex-start;min-width:110px}.rx-stats b{font-size:18px}.rx-stats .rx-on{border-color:var(--rx-accent)!important}
.rx-pair{position:relative;border:1px solid var(--rx-info);border-radius:8px;padding:28px 10px 10px;margin:10px 0}.rx-close{position:absolute;top:4px;right:6px}.rx-pager{display:flex;gap:8px;align-items:center;margin-top:8px}.rx-devcard{border-style:dashed}.rx-dev{color:var(--rx-warn)}
@media (max-width:900px){.rx-split{flex-direction:column}.rx-detail{width:100%;position:static;max-height:none}.rx-sbs{grid-template-columns:1fr}}
`;
