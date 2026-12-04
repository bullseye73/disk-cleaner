export const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

// 2의 거듭제곱 단위지만 표기는 GB/MB로 한다. 1 GiB 이상은 소수 1자리, 미만은 정수 MB.
export function formatBytes(bytes) {
  if (bytes >= GiB) return `${(bytes / GiB).toFixed(1)}GB`;
  return `${Math.round(bytes / MiB)}MB`;
}
