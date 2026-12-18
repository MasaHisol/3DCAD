// HTML viewer: styles (inlined into the runtime; the exported file allows inline styles only).
export const CSS = `
*{box-sizing:border-box}
#hv{position:fixed;inset:0;display:grid;grid-template-columns:270px 1fr;grid-template-rows:44px 1fr;font:13px system-ui,"Segoe UI","Hiragino Sans","Yu Gothic UI",sans-serif;color:#1f2933;background:#eef1f5}
#hv.nopanel{grid-template-columns:0 1fr}
.hv-top{grid-column:1/3;display:flex;align-items:center;gap:4px;padding:0 8px;background:#1f2933;color:#fff;overflow-x:auto}
.hv-title{font-weight:600;margin-right:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px}
.hv-top button{background:transparent;color:#e4e7eb;border:1px solid transparent;border-radius:4px;padding:5px 8px;cursor:pointer;white-space:nowrap;font:inherit}
.hv-top button:hover{background:#323f4b}.hv-top button.on{background:#1f6feb;color:#fff}
.hv-sep{width:1px;height:22px;background:#52606d;margin:0 4px}
.hv-side{background:#fff;border-right:1px solid #cbd2d9;display:flex;flex-direction:column;min-height:0;overflow:hidden}
.hv-tabs{display:flex;border-bottom:1px solid #cbd2d9;flex-wrap:wrap}
.hv-tabs button{flex:1;border:0;background:#f5f7fa;padding:7px 4px;cursor:pointer;font:inherit;border-bottom:2px solid transparent}
.hv-tabs button.on{background:#fff;border-bottom-color:#1f6feb;font-weight:600}
.hv-pane{flex:1;overflow:auto;padding:4px 0}
.hv-row{display:flex;align-items:center;gap:4px;padding:3px 8px 3px calc(8px + var(--d,0)*14px);cursor:pointer;white-space:nowrap}
.hv-row:hover{background:#f0f4f8}.hv-row.sel{background:#d9e8ff}.hv-row.off{color:#9aa5b1}
.hv-row .eye{border:0;background:none;cursor:pointer;width:22px;padding:0;font-size:14px;color:inherit}
.hv-row .nm{overflow:hidden;text-overflow:ellipsis}
.hv-group>.nm{font-weight:600}
.hv-vp{position:relative;overflow:hidden;min-width:0;min-height:0}
.hv-vp canvas{display:block}
.hv-labels{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.hv-lbl{position:absolute;transform:translate(-50%,-50%);background:rgba(255,255,255,.92);border:1px solid currentColor;border-radius:3px;padding:1px 5px;font-size:12px;white-space:pre;color:#1565c0}
.hv-lbl.note{color:#00897b}.hv-lbl.meas{color:#e8710a;font-weight:600}
.hv-markup{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}
.hv-menu{position:fixed;z-index:20;background:#fff;border:1px solid #cbd2d9;border-radius:6px;box-shadow:0 6px 24px rgba(0,0,0,.18);padding:4px 0;min-width:200px}
.hv-menu button{display:block;width:100%;text-align:left;border:0;background:none;padding:6px 14px;font:inherit;cursor:pointer}
.hv-menu button:hover:not(:disabled){background:#e8f0fe}.hv-menu button:disabled{color:#9aa5b1;cursor:default}
.hv-menu hr{border:0;border-top:1px solid #e4e7eb;margin:4px 0}
.hv-status{position:absolute;left:8px;bottom:8px;background:rgba(31,41,51,.85);color:#fff;border-radius:4px;padding:4px 8px;font-size:12px;pointer-events:none}
.hv-status:empty{display:none}
.hv-section{position:absolute;right:8px;top:8px;background:#fff;border:1px solid #cbd2d9;border-radius:6px;padding:8px;display:flex;gap:6px;align-items:center}
.hv-sheet{position:absolute;inset:0;background:#fff;z-index:5;display:flex;flex-direction:column}
.hv-sheet-bar{display:flex;gap:8px;align-items:center;padding:6px 10px;border-bottom:1px solid #cbd2d9}
.hv-sheet-stage{flex:1;overflow:hidden;position:relative;cursor:grab;background:#d9dee4}
.hv-sheet-stage img{position:absolute;left:0;top:0;transform-origin:0 0;background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.2)}
.hv-info{padding:10px 12px;line-height:1.6}.hv-info dt{color:#52606d;font-size:12px}.hv-info dd{margin:0 0 8px}
.hv-mk{padding:6px 10px;border-bottom:1px solid #eef1f5;cursor:pointer}.hv-mk:hover{background:#f0f4f8}
.hv-mk b{display:inline-block;min-width:22px;color:#fff;border-radius:10px;text-align:center;margin-right:6px}
.hv-gate{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#eef1f5}
.hv-card{background:#fff;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.12);padding:24px 28px;width:min(420px,92vw)}
.hv-card h1{font-size:18px;margin:0 0 12px}.hv-card input{width:100%;padding:8px;font:inherit;margin:8px 0;border:1px solid #cbd2d9;border-radius:4px}
.hv-card button{padding:7px 16px;font:inherit;background:#1f6feb;color:#fff;border:0;border-radius:4px;cursor:pointer}
.hv-err{color:#d32f2f;min-height:1.4em}
@media (max-width:700px){#hv{grid-template-columns:0 1fr}#hv.panel{grid-template-columns:220px 1fr}}
`;
