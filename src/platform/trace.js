// 동작 기록: 검증용 사본에서 창·트레이 이벤트를 파일에 한 줄씩 남긴다(설치된 앱에서만 생기는 문제를 확인하려고).
// 줄 형식: "<ISO 시각> +<이전 줄과의 간격>ms <이벤트> <세부 JSON>". 쓰기 실패는 조용히 넘긴다.
export function createTrace({ fs, file, now = () => Date.now() }) {
  let queue = Promise.resolve();
  let last = null;
  const trace = (event, detail) => {
    const t = now();
    const gap = last == null ? 0 : t - last;
    last = t;
    const line = `${new Date(t).toISOString()} +${gap}ms ${event}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`;
    queue = queue.then(() => fs.appendFile(file, line)).catch(() => {});
  };
  trace.flush = () => queue;
  return trace;
}
