// 520x760 창에 맞춘 조밀한 유틸리티 스타일. 밝은/어두운 모드는 CSS 변수로 전환한다.
export const STYLES = `
:root {
  --bg: #f6f7f7; --surface: #ffffff; --ink: #1d2523; --muted: #66726f; --line: #dfe4e2;
  --accent: #23735f; --accent-ink: #ffffff; --warn: #b7791f; --danger: #c0392b; --ok: #23735f;
  --hover: #eef2f1; --shadow: 0 6px 20px rgba(20,40,35,.14);
  font: 13px/1.4 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Apple SD Gothic Neo", system-ui, sans-serif;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #161a19; --surface: #1e2423; --ink: #e6ecea; --muted: #8d9a96; --line: #2e3836;
    --accent: #4cb59b; --accent-ink: #0d1b17; --warn: #e0a84a; --danger: #ef6f60; --ok: #4cb59b;
    --hover: #28302e; --shadow: 0 6px 20px rgba(0,0,0,.5);
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--bg); color: var(--ink); }
#app { display: flex; flex-direction: column; height: 100vh; max-width: 520px; margin: 0 auto; }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

.head { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 2px 12px; padding: 14px 16px 10px; }
.head .big { font-size: 34px; font-weight: 700; letter-spacing: -.02em; font-variant-numeric: tabular-nums; grid-row: span 1; }
.head.level-ok .big { color: var(--ok); } .head.level-warn .big { color: var(--warn); } .head.level-danger .big { color: var(--danger); }
.meta { display: flex; flex-direction: column; } .meta .title { color: var(--muted); font-size: 12px; } .meta .free { font-weight: 600; }
.head-actions { display: flex; gap: 6px; }
.meter { grid-column: 1 / -1; height: 4px; border-radius: 2px; background: var(--line); overflow: hidden; margin-top: 8px; }
.meter i { display: block; height: 100%; background: var(--ok); transition: width .3s; }
.level-warn .meter i { background: var(--warn); } .level-danger .meter i { background: var(--danger); }

.chart-wrap { padding: 0 16px 6px; }
.chart { width: 100%; height: 110px; display: block; }
.chart .guide { stroke-width: 1; stroke-dasharray: 3 3; } .chart .guide.warn { stroke: var(--warn); } .chart .guide.danger { stroke: var(--danger); }
.chart .guide-label { font-size: 9px; } .chart .guide-label.warn { fill: var(--warn); } .chart .guide-label.danger { fill: var(--danger); }
.chart .trace { fill: none; stroke: var(--ok); stroke-width: 1.8; stroke-linejoin: round; }
.chart.level-warn .trace { stroke: var(--warn); } .chart.level-danger .trace { stroke: var(--danger); }
.chart .area { fill: var(--ok); opacity: .1; } .chart.level-warn .area { fill: var(--warn); } .chart.level-danger .area { fill: var(--danger); }
.chart .dot { fill: var(--ok); } .chart.level-warn .dot { fill: var(--warn); } .chart.level-danger .dot { fill: var(--danger); }
.chart .empty { fill: var(--muted); font-size: 11px; }

.scroll { flex: 1; overflow-y: auto; padding: 0 16px; }
.group { margin-bottom: 12px; }
.group h2 { font-size: 12px; font-weight: 600; margin: 8px 0 2px; }
.hint { margin: 0 0 4px; color: var(--muted); font-size: 11.5px; }
.rows { list-style: none; margin: 0; padding: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
.row { display: grid; grid-template-columns: 18px 1fr auto auto 28px; align-items: center; gap: 8px; padding: 7px 8px 7px 10px; position: relative; }
.row + .row { border-top: 1px solid var(--line); }
.row.locked { color: var(--muted); }
.row input[type=checkbox] { accent-color: var(--accent); width: 15px; height: 15px; margin: 0; }
.name { display: flex; flex-direction: column; min-width: 0; }
.name .label { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.name .path, .name .reason { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tag { font-size: 11px; color: var(--warn); border: 1px solid currentColor; border-radius: 9px; padding: 0 6px; white-space: nowrap; }
.size { font-variant-numeric: tabular-nums; font-weight: 600; min-width: 52px; text-align: right; }
.more { position: relative; }
.icon-btn { background: none; border: 0; border-radius: 6px; padding: 2px 6px; color: var(--muted); }
.icon-btn:hover { background: var(--hover); color: var(--ink); }
.menu { position: absolute; right: 0; top: 100%; z-index: 5; min-width: 130px; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; box-shadow: var(--shadow); padding: 4px; }
.menu-item { display: block; width: 100%; text-align: left; background: none; border: 0; border-radius: 5px; padding: 6px 8px; }
.menu-item:hover { background: var(--hover); }
.min-size { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin: 4px 0 6px; }
.min-label { color: var(--muted); font-size: 12px; }
.seg { display: inline-flex; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; background: var(--surface); }
.seg button { background: none; border: 0; padding: 3px 9px; font-size: 12px; font-variant-numeric: tabular-nums; }
.seg button + button { border-left: 1px solid var(--line); }
.seg button.on { background: var(--accent); color: var(--accent-ink); font-weight: 600; }
.seg button:not(.on):hover { background: var(--hover); }
.hidden-note { color: var(--muted); font-size: 11.5px; }
.empty-note { color: var(--muted); text-align: center; margin: 24px 0; }
.result { white-space: pre-wrap; font: inherit; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; margin: 0 0 12px; }

footer { padding: 10px 16px 12px; border-top: 1px solid var(--line); background: var(--bg); }
.primary { width: 100%; padding: 10px; border: 0; border-radius: 8px; background: var(--accent); color: var(--accent-ink); font-weight: 600; font-size: 14px; }
.primary:disabled { background: var(--line); color: var(--muted); cursor: default; }
.ghost { background: none; border: 1px solid var(--line); border-radius: 6px; padding: 4px 10px; }
.ghost:hover { background: var(--hover); }
.ex-panel { margin-top: 8px; }
.ex-panel summary { cursor: pointer; color: var(--muted); padding: 2px 0; }
.ex-add { display: flex; gap: 6px; margin: 6px 0; }
.path-input { flex: 1; min-width: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; padding: 4px 8px; }
.ex-list { list-style: none; margin: 0; padding: 0; max-height: 120px; overflow-y: auto; }
.ex { display: flex; align-items: center; gap: 6px; padding: 3px 0; }
.ex-path { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;
