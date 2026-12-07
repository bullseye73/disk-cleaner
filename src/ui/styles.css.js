// 520x760 창에 맞춘 조밀한 스타일. 흰 글자를 얹는 버튼은 강조색의 진한 톤(--accent-strong, 흰 글자 5.5:1)을 쓴다. 파스텔 팔레트(크기 구간 색)와 밝은/어두운 모드는 CSS 변수로 전환한다.
// 어두운 모드의 파스텔은 같은 색상·채도에서 명도만 낮춘 값이다(글자는 밝은 잉크로 바꿔 대비 4.5:1 이상).
export const STYLES = `
:root {
  --bg: #f6f7f7; --surface: #ffffff; --ink: #26323A; --muted: #5f6b70; --line: #e2e4e1;
  --accent: #3E8E7E; --accent-strong: #2F7466; --accent-text: #2F7466; --accent-ink: #ffffff; --ok: #3E8E7E; --hover: #eef1ef; --shadow: 0 6px 20px rgba(38,50,58,.14);
  --warn: #E0A458; --danger: #D9707A; --warn-ink: #815318; --danger-ink: #a12b36;
  --band-xl: #A7C7E7; --band-l: #B5E3D0; --band-m: #F7D9B0; --band-s: #E4DAF3; --band-other: #B8BEC6; --track: #ECEAE5;
  --tile-ink: #26323A; --tile-hover: rgba(38,50,58,.07); --tile-sel: #26323A;
  font: 13px/1.4 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Apple SD Gothic Neo", system-ui, sans-serif;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #171b1e; --surface: #1f2529; --ink: #e6ecea; --muted: #97a3a6; --line: #30393d;
    --accent: #3E8E7E; --accent-strong: #2F7466; --accent-text: #6fbfae; --accent-ink: #ffffff; --ok: #6fbfae; --hover: #283034; --shadow: 0 6px 20px rgba(0,0,0,.5);
    --warn-ink: #E0A458; --danger-ink: #e48c94;
    --band-xl: #255788; --band-l: #2a6f53; --band-m: #8b560e; --band-s: #522d8b; --band-other: #76808a; --track: #2d3438;
    --tile-ink: #e6ecea; --tile-hover: rgba(255,255,255,.10); --tile-sel: #e6ecea;
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--bg); color: var(--ink); }
#app { display: flex; flex-direction: column; height: 100vh; width: 100%; }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
h2 { font-size: 12px; font-weight: 600; margin: 0 0 6px; }

/* 상단 줄 */
.top { display: flex; align-items: center; gap: 10px; min-height: 38px; padding: 6px 12px 6px 80px; border-bottom: 1px solid var(--line); }
.app-name { font-weight: 600; }
.usage-error { flex: 1; color: var(--danger-ink); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.usage-error[hidden] { display: block; visibility: hidden; }
.head-actions { display: flex; gap: 6px; margin-left: auto; }

.scroll { flex: 1; overflow-y: auto; padding: 12px 16px 0; }
.scroll > section { margin-bottom: 16px; }

/* 디스크 도넛 줄: 창 폭을 디스크 수만큼 나눠 꽉 채운다(좁으면 줄바꿈). 도넛도 칸 폭을 따라 커진다. */
.disks { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
.disk { display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 8px 4px 8px; background: none; border: 1px solid transparent; border-radius: 10px; text-align: center; min-width: 0; }
.disk:hover { background: var(--hover); }
.disk.on { background: var(--surface); border-color: var(--line); box-shadow: inset 0 -2px 0 var(--accent); }
.ring { display: block; width: clamp(104px, 62%, 152px); aspect-ratio: 1; margin-bottom: 4px; }
.donut { width: 100%; height: 100%; display: block; }
.donut .track { fill: none; stroke: var(--track); }
.donut .pct { font-size: 20px; font-weight: 700; fill: var(--ink); font-variant-numeric: tabular-nums; letter-spacing: -.01em; }
.donut .pct.level-warn { fill: var(--warn-ink); } .donut .pct.level-danger { fill: var(--danger-ink); }
.disk-name { font-weight: 600; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.disk-cap { font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
.disk-bus { font-size: 11px; color: var(--muted); }
.disk-free { display: none; }
.muted-note { grid-column: 1 / -1; color: var(--muted); text-align: center; margin: 24px 0; }

.arc.band-xl, .swatch.band-xl, .tile.band-xl { fill: var(--band-xl); background: var(--band-xl); }
.arc.band-l, .swatch.band-l, .tile.band-l { fill: var(--band-l); background: var(--band-l); }
.arc.band-m, .swatch.band-m, .tile.band-m { fill: var(--band-m); background: var(--band-m); }
.arc.band-s, .swatch.band-s, .tile.band-s { fill: var(--band-s); background: var(--band-s); }
.arc.band-other { fill: var(--band-other); }
.arc { stroke: var(--bg); stroke-width: .75; }

/* 24시간 그래프 */
.chart { width: 100%; height: 110px; display: block; }
.chart .guide { stroke-width: 1; stroke-dasharray: 3 3; } .chart .guide.warn { stroke: var(--warn); } .chart .guide.danger { stroke: var(--danger); }
.chart .guide-label { font-size: 9px; } .chart .guide-label.warn { fill: var(--warn-ink); } .chart .guide-label.danger { fill: var(--danger-ink); }
.chart .trace { fill: none; stroke: var(--ok); stroke-width: 1.8; stroke-linejoin: round; }
.chart.level-warn .trace { stroke: var(--warn); } .chart.level-danger .trace { stroke: var(--danger); }
.chart .area { fill: var(--ok); opacity: .12; } .chart.level-warn .area { fill: var(--warn); } .chart.level-danger .area { fill: var(--danger); }
.chart .dot { fill: var(--ok); } .chart.level-warn .dot { fill: var(--warn); } .chart.level-danger .dot { fill: var(--danger); }
.chart .empty { fill: var(--muted); font-size: 11px; }

/* 크기: 경로 줄, 트리맵, 구간 */
.size-bar { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; min-height: 24px; }
.crumbs { display: flex; align-items: center; min-width: 0; overflow: hidden; }
.crumb { background: none; border: 0; padding: 1px 2px; border-radius: 4px; color: var(--accent-text); white-space: nowrap; }
.crumb:hover { background: var(--hover); }
.crumb + .crumb::before, .crumb.here:not(:first-child)::before { content: "/"; color: var(--muted); margin: 0 4px 0 2px; }
.crumb.here { color: var(--ink); font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
.size-status { color: var(--muted); font-size: 11.5px; white-space: nowrap; margin-left: auto; }
.ghost.small { padding: 2px 8px; font-size: 12px; white-space: nowrap; }
.treemap { position: relative; height: 200px; border-radius: 8px; overflow: hidden; background: var(--track); transform-origin: center; }
.treemap.enter { animation: tm-enter .18s ease-out; }
@keyframes tm-enter { from { opacity: .3; transform: scale(.97); } to { opacity: 1; transform: none; } }
.treemap.empty { display: flex; align-items: center; justify-content: center; color: var(--muted); }
.treemap { list-style: none; margin: 0; padding: 0; }
.tile { position: absolute; border-right: 1.5px solid var(--bg); border-bottom: 1.5px solid var(--bg); overflow: hidden; transition: opacity .12s; }
.treemap.has-sel .tile:not(.sel) { opacity: .5; }
.tile.sel .tile-body { box-shadow: inset 0 0 0 2px var(--tile-sel); }
.tile-body { display: flex; flex-direction: column; justify-content: flex-start; gap: 1px; width: 100%; height: 100%; padding: 5px 6px; border: 0; border-radius: 0; background: none; color: var(--tile-ink); text-align: left; overflow: hidden; font-size: 11.5px; line-height: 1.25; cursor: pointer; }
.tile.sel .tile-body.drill { cursor: zoom-in; }
.tile-body:hover { background: var(--tile-hover); }
.tile-body:focus-visible { outline-offset: -3px; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.tile-name { font-weight: 600; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tile-size { font-variant-numeric: tabular-nums; opacity: .85; }
.tile-detail { display: flex; align-items: center; gap: 8px; min-height: 30px; margin-top: 6px; padding: 0 2px; font-size: 12px; }
.detail-hint { color: var(--muted); font-size: 11.5px; }
.detail-name { font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.detail-num { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.detail-actions { display: flex; gap: 6px; margin-left: auto; }
.ghost.up { color: var(--accent-text); }
.bands { list-style: none; display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin: 8px 0 0; padding: 0; }
.band { display: flex; flex-direction: column; gap: 1px; padding: 6px 8px; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; min-width: 0; }
.band-label { display: flex; align-items: center; gap: 5px; color: var(--muted); font-size: 11px; white-space: nowrap; }
.swatch { width: 9px; height: 9px; border-radius: 3px; flex: none; }
.band-count { font-weight: 700; font-size: 15px; font-variant-numeric: tabular-nums; }
.band-sum { color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }

/* 정리(주 디스크만) */
.cleanup { border-top: 1px solid var(--line); padding-top: 10px; }
.group { margin-bottom: 12px; }
.group h2 { margin: 8px 0 2px; }
.hint { margin: 0 0 4px; color: var(--muted); font-size: 11.5px; }
.rows { list-style: none; margin: 0; padding: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
.row { display: grid; grid-template-columns: 18px 1fr auto auto 28px; align-items: center; gap: 8px; padding: 7px 8px 7px 10px; position: relative; }
.row + .row { border-top: 1px solid var(--line); }
.row.locked { color: var(--muted); }
.row input[type=checkbox] { accent-color: var(--accent); width: 15px; height: 15px; margin: 0; }
.name { display: flex; flex-direction: column; min-width: 0; }
.name .label { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.name .path, .name .reason { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tag { font-size: 11px; color: var(--warn-ink); border: 1px solid currentColor; border-radius: 9px; padding: 0 6px; white-space: nowrap; }
.size { font-variant-numeric: tabular-nums; font-weight: 600; min-width: 52px; text-align: right; }
.more { position: relative; }
.icon-btn { background: none; border: 0; border-radius: 6px; padding: 2px 6px; color: var(--muted); }
.icon-btn:hover { background: var(--hover); color: var(--ink); }
.menu { position: absolute; right: 0; top: 100%; z-index: 5; min-width: 130px; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; box-shadow: var(--shadow); padding: 4px; }
.menu-item { display: block; width: 100%; text-align: left; background: none; border: 0; border-radius: 5px; padding: 6px 8px; }
.menu-item:hover { background: var(--hover); }
.min-size { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin: 0 0 6px; }
.min-label { color: var(--muted); font-size: 12px; }
.min-size .seg { display: inline-flex; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; background: var(--surface); }
.min-size .seg button { background: none; border: 0; padding: 3px 9px; font-size: 12px; font-variant-numeric: tabular-nums; }
.min-size .seg button + button { border-left: 1px solid var(--line); }
.min-size .seg button.on { background: var(--accent-strong); color: var(--accent-ink); font-weight: 600; }
.min-size .seg button:not(.on):hover { background: var(--hover); }
.hidden-note { color: var(--muted); font-size: 11.5px; }
.empty-note { color: var(--muted); text-align: center; margin: 24px 0; }
.result { white-space: pre-wrap; font: inherit; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; margin: 0 0 12px; }
.trash-bar { position: sticky; bottom: 0; padding: 8px 0; background: var(--bg); }
.primary { width: 100%; padding: 10px; border: 0; border-radius: 8px; background: var(--accent-strong); color: var(--accent-ink); font-weight: 700; font-size: 14px; }
.primary:disabled { background: var(--line); color: var(--muted); cursor: default; }
.ghost { background: none; border: 1px solid var(--line); border-radius: 6px; padding: 4px 10px; }
.ghost:hover { background: var(--hover); }
.ex-panel { margin: 4px 0 12px; }
.ex-panel summary { cursor: pointer; color: var(--muted); padding: 2px 0; }
.ex-add { display: flex; gap: 6px; margin: 6px 0; }
.path-input { flex: 1; min-width: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; padding: 4px 8px; }
.ex-list { list-style: none; margin: 0; padding: 0; max-height: 120px; overflow-y: auto; }
.ex { display: flex; align-items: center; gap: 6px; padding: 3px 0; }
.ex-path { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* 메뉴바 팝오버: 도넛이 주인공. 카드 테두리·고르기 표시 없이 도넛만 크게, 요약은 이름-값 두 칸 정렬. */
.pop-top { min-height: 36px; padding: 4px 14px 4px 80px; border-bottom: 0; }
.pop-top .app-name { margin-left: auto; color: var(--muted); font-size: 12px; font-weight: 500; }
.pop { flex: 1; display: flex; flex-direction: column; gap: 14px; padding: 4px 16px 16px; overflow: hidden; }
.pop-disks { grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 4px; }
.pop .disk, .pop .disk.on { background: none; border-color: transparent; box-shadow: none; padding: 6px 4px 4px; }
.pop .disk:hover { background: var(--hover); }
.pop .ring { width: clamp(112px, 80%, 136px); }
.pop .disk-name { font-size: 13px; margin-top: 2px; }
.pop .disk-cap { display: none; }
.pop .disk-free { display: block; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
.pop-sum { margin: 0; border-top: 1px solid var(--line); }
.pop-row { display: flex; align-items: baseline; gap: 12px; padding: 8px 2px; border-bottom: 1px solid var(--line); }
.pop-row dt { color: var(--muted); font-size: 12px; white-space: nowrap; }
.pop-row dd { margin: 0 0 0 auto; display: flex; flex-direction: column; align-items: flex-end; min-width: 0; }
.pop-val { font-weight: 700; font-size: 15px; font-variant-numeric: tabular-nums; }
.pop-extra { color: var(--muted); font-size: 11.5px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pop-actions { display: flex; gap: 6px; margin-top: auto; }
.pop-actions .pop-full { flex: 1; width: auto; padding: 8px 10px; font-size: 13px; }
.pop-actions .ghost { padding: 7px 12px; }

.foot { padding: 4px 16px 6px; border-top: 1px solid var(--line); color: var(--muted); font-size: 11px; text-align: right; font-variant-numeric: tabular-nums; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
`;
