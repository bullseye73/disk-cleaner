// 캔버스로 아이콘을 그린다(브라우저 전용, 단위 테스트 없음).
function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')];
}

// 256px 앱 아이콘: 둥근 사각형 위에 디스크 사용량 링.
export function drawAppIcon() {
  const [c, g] = canvas(256);
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#3d8f7d'); grad.addColorStop(1, '#1f5c50');
  g.fillStyle = grad; g.beginPath(); g.roundRect(16, 16, 224, 224, 52); g.fill();
  g.lineWidth = 26; g.lineCap = 'round';
  g.strokeStyle = 'rgba(255,255,255,.28)'; g.beginPath(); g.arc(128, 128, 64, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = '#fff'; g.beginPath(); g.arc(128, 128, 64, -Math.PI / 2, Math.PI * 0.72); g.stroke();
  return c.toDataURL('image/png');
}

// 메뉴바 템플릿 아이콘: 검정 + 투명(macOS가 색을 입힌다). 점 위치는 36px 기준.
export function drawTrayIcon() {
  const [c, g] = canvas(36);
  g.strokeStyle = '#000'; g.lineWidth = 5; g.lineCap = 'round';
  g.beginPath(); g.arc(18, 18, 11, -Math.PI / 2, Math.PI * 0.72); g.stroke();
  g.globalAlpha = 0.35; g.beginPath(); g.arc(18, 18, 11, Math.PI * 0.72, Math.PI * 1.5); g.stroke();
  return c.toDataURL('image/png');
}
