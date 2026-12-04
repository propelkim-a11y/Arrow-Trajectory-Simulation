// 이미지 픽셀 → 도면 좌표(1m 단위) → 화면 픽셀의 단일 변환.
// DOM/Canvas에 의존하지 않아 수치 회귀 검사에도 같은 코드를 사용한다.
(function (root) {
  'use strict';
  const EPS = 1e-9;
  function valid(matrix) {
    return Array.isArray(matrix) && matrix.length === 6
      && matrix.every(Number.isFinite)
      && Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]) > EPS * EPS;
  }
  function apply(m, p) {
    return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
  }
  function multiply(left, right) {
    const [a, b, c, d, e, f] = left;
    const [g, h, i, j, k, l] = right;
    return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j,
      a * k + c * l + e, b * k + d * l + f];
  }
  function inverse(m) {
    if (!valid(m)) return null;
    const [a, b, c, d, e, f] = m;
    const det = a * d - b * c;
    return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
  }
  function frameMatrix(frame, pan = { x: 0, y: 0 }) {
    return [frame.scale, 0, 0, frame.scale, frame.x + pan.x, frame.y + pan.y];
  }
  function fitAtCenter(width, height, center, renderedScale, rotation = 0) {
    const c = Math.cos(rotation) * renderedScale;
    const s = Math.sin(rotation) * renderedScale;
    return [c, s, -s, c, center.x - c * width / 2 + s * height / 2,
      center.y - s * width / 2 - c * height / 2];
  }
  // 일반 배경: 수동 회전값은 그대로 두고 수평/수직 거리로 배율 결정.
  // 두 점의 높이/횡방향 편차는 shear로 별도 보정하므로 자동 회전하지 않는다.
  function registerWithoutRotation(p, q, first, second, rotation = 0, horizontal = false) {
    const cos = Math.cos(rotation), sin = Math.sin(rotation);
    const dx = q.x - p.x, dy = q.y - p.y;
    const vx = cos * dx - sin * dy, vy = sin * dx + cos * dy;
    const tx = second.x - first.x, ty = second.y - first.y;
    const primary = horizontal ? vx : vy;
    const desired = horizontal ? tx : ty;
    if (Math.abs(primary) < EPS || Math.abs(desired) < EPS) return null;
    const scale = desired / primary;
    // 방향이 반대이면 이미지 뒤집기 대신 수동 회전을 요청한다.
    if (!(scale > 0) || !Number.isFinite(scale)) return null;
    const shear = horizontal ? (ty - scale * vy) / vx : (tx - scale * vx) / vy;
    const correction = horizontal ? [scale, shear, 0, scale, 0, 0] : [scale, 0, shear, scale, 0, 0];
    const m = multiply(correction, [cos, sin, -sin, cos, 0, 0]);
    const mapped = apply(m, p);
    m[4] = first.x - mapped.x;
    m[5] = first.y - mapped.y;
    return valid(m) ? m : null;
  }
  // 위성지도만 두 GPS 점 방향을 도면의 사대→과녁 방향으로 자동 회전한다.
  function registerSimilarity(p, q, first, second) {
    const dx = q.x - p.x, dy = q.y - p.y;
    const tx = second.x - first.x, ty = second.y - first.y;
    const length2 = dx * dx + dy * dy;
    if (length2 < EPS || tx * tx + ty * ty < EPS) return null;
    const a = (tx * dx + ty * dy) / length2;
    const b = (ty * dx - tx * dy) / length2;
    const m = [a, b, -b, a, 0, 0];
    const mapped = apply(m, p);
    m[4] = first.x - mapped.x;
    m[5] = first.y - mapped.y;
    return valid(m) ? m : null;
  }
  function edit(m, pivot, scaleRatio, rotationDelta, shift) {
    const c = Math.cos(rotationDelta) * scaleRatio;
    const s = Math.sin(rotationDelta) * scaleRatio;
    return multiply([c, s, -s, c,
      pivot.x - c * pivot.x + s * pivot.y + shift.x,
      pivot.y - s * pivot.x - c * pivot.y + shift.y], m);
  }
  root.BackgroundTransform = { valid, apply, multiply, inverse, frameMatrix, fitAtCenter,
    registerWithoutRotation, registerSimilarity, edit };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.BackgroundTransform;
})(typeof window !== 'undefined' ? window : globalThis);
