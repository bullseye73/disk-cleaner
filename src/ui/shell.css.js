// 창 테두리(hiddenInset 제목 표시줄)·권한/설치 안내 화면·기능 꺼짐 안내. STYLES의 변수를 그대로 쓴다.
export const SHELL_STYLES = `
.head { padding-top: 34px; -webkit-app-region: drag; app-region: drag; }
.head button, .gate button, .notice button { -webkit-app-region: no-drag; app-region: no-drag; }

.gate { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 10px; padding: 48px 32px; -webkit-app-region: drag; app-region: drag; }
.gate h1 { font-size: 20px; font-weight: 700; letter-spacing: -.01em; margin: 0 0 2px; }
.gate p { margin: 0; color: var(--muted); max-width: 40ch; }
.gate ul { margin: 4px 0 0; padding-left: 18px; color: var(--ink); }
.gate-actions { display: flex; gap: 8px; margin-top: 12px; }
.gate-actions .primary { width: auto; padding: 8px 18px; }

.notice { display: flex; align-items: center; gap: 10px; margin: 0 16px 8px; padding: 6px 10px; border-left: 3px solid var(--warn); background: var(--surface); border-radius: 0 6px 6px 0; font-size: 12px; }
.notice span { flex: 1; color: var(--muted); }
.notice[hidden] { display: none; }
`;
