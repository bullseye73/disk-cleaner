export const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

// 2의 거듭제곱 단위지만 표기는 GB/MB로 한다. 1 GiB 이상은 소수 1자리 GB, 미만은 정수 MB.
// MB로 반올림했을 때 1024MB 이상이 되는 값(예: 1023.6MiB)도 GB로 표기해 "1024MB"가 나오지 않게 한다.
export function formatBytes(bytes) {
  if (bytes >= GiB || Math.round(bytes / MiB) >= 1024) return `${(bytes / GiB).toFixed(1)}GB`;
  return `${Math.round(bytes / MiB)}MB`;
}
