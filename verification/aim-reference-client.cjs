'use strict';
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const ui = fs.readFileSync(root + '/ui.js', 'utf8');
const physics = fs.readFileSync(root + '/physics.js', 'utf8');
function harness(saved = new Map()) {
  const elements = new Map(), calls = [];
  function element(id) {
    if (!elements.has(id)) elements.set(id, { value: '', checked: false, textContent: '', readOnly: false, style: {}, classList: { add() {}, remove() {}, contains: () => false }, setAttribute() {}, closest: () => null, dispatchEvent() {} });
    return elements.get(id);
  }
  const values = { weight: 26.25, diameter: 8.5, dragCoeff: .35, liftCoeff: .03, angle: 15.5, velocity: 60.3, yawAngle: 1.58, launchHeight: 1.7, sightHeight: 1.6, launchZ: -3, windX: 0, windY: 0, targetDistance: 145, targetHeight: 1.33, airDensity: 1.225, losTargetY: 1.333, losTargetZ: 0 };
  for (const [id, value] of Object.entries(values)) element(id).value = String(value);
  element('autoLos').checked = true; element('useLos').checked = true; element('lockLos').checked = false;
  const ctx = new Proxy({ createRadialGradient: () => ({ addColorStop() {} }) }, { get(target, key) { if (key in target) return target[key]; return (...args) => calls.push([key, ...args]); } });
  element('simCanvas').getContext = () => ctx;
  element('simCanvas').getBoundingClientRect = () => ({ left: 20, top: 40, width: 500, height: 400 });
  let range = { id: 'home', name: '소속정' };
  const context = {
    console, Math, Date, JSON, Map, Number, setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    localStorage: { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, String(v)), removeItem: k => saved.delete(k) },
    document: { getElementById: element, querySelector: () => null }, navigator: {},
    getSelectedArcheryRange: () => range, saveSettings() {}, currentView: 'target',
    backgroundImages: { target: {}, side: {}, top: {}, front: {} }, backgroundStates: { target: {} },
    DEFAULT_BACKGROUND_ASSETS: {}, getViewBackground: () => null, isTopSatelliteMapEnabled: () => false, isArrowFollowEnabled: () => false,
    topSatelliteMapState: { map: null }, addEventListener() {}, devicePixelRatio: 1,
  };
  context.window = context; vm.createContext(context);
  vm.runInContext(fs.readFileSync(root + '/background-transform.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync(root + '/aim-reference.js', 'utf8'), context);
  vm.runInContext(ui.slice(0, ui.indexOf('// 시작 시 화면 snapshot')), context);
  vm.runInContext(physics, context);
  vm.runInContext('dprWidth = 500; dprHeight = 400;', context);
  return { context, element, calls, saved, setRange: r => { range = r; }, draw: () => { calls.length = 0; context.drawScene(); }, reference: () => context.getPersonalAimReference() };
}
const close = (a, b, eps = .005) => assert(Math.abs(a - b) < eps, `${a} != ${b}`);
test('기준 미설정 자동 모드는 과녁 중심을 오조준 성공점처럼 표시하지 않음', () => {
  const h = harness(); h.draw(); assert(h.element('aimCorrectionStatus').textContent.includes('미설정')); assert.equal(h.element('losPitchDisplay').textContent, '-'); assert(!h.calls.some(c => c[0] === 'fillText' && c[1] === '오조준'));
});
test('무풍 기준 저장은 탄속만 명시 적용하고 발시고각·좌우각·현재 바람은 보존', () => {
  const h = harness(); h.element('windX').value = '-4'; h.element('windY').value = '3';
  const before = ['angle', 'yawAngle', 'windX', 'windY'].map(id => h.element(id).value);
  assert(h.context.savePersonalAimReference());
  assert.deepEqual(['angle', 'yawAngle', 'windX', 'windY'].map(id => h.element(id).value), before);
  assert.equal(Number(h.element('velocity').value), h.reference().velocity); assert.equal(h.reference().environment.windX, 0); assert.equal(h.reference().environment.windZ, 0);
});
test('같은 소속정 무풍에서 기준 표를 그대로 표시', () => {
  const h = harness(); assert(h.context.savePersonalAimReference()); h.draw(); close(Number(h.element('losTargetY').value), 1.333); close(Number(h.element('losTargetZ').value), 0); assert(h.calls.some(c => c[0] === 'fillText' && c[1] === '오조준'));
});
test('활터 변경과 거리·고도차 입력은 기준과 탄속을 바꾸지 않고 표만 보정', () => {
  const h = harness(); h.context.savePersonalAimReference(); const reference = JSON.stringify(h.reference()), speed = h.element('velocity').value;
  h.setRange({ id: 'practice', name: '습사정' }); h.element('targetDistance').value = '170'; h.element('targetHeight').value = '6'; h.draw();
  assert.equal(JSON.stringify(h.reference()), reference); assert.equal(h.element('velocity').value, speed); assert(Number(h.element('losTargetY').value) > 1.333); assert(h.element('aimReferenceStatus').textContent.includes('소속정'));
});
test('횡풍에서 주황 오조준점과 수치가 바람 반대쪽으로 이동', () => {
  const h = harness(); h.context.savePersonalAimReference(); h.element('windY').value = '3'; h.draw(); assert(Number(h.element('losTargetZ').value) < 0); assert(h.element('aimCorrectionStatus').textContent.includes('왼쪽'));
});
test('눈높이 변경은 캐시를 무효화해 실제 시선의 높이를 갱신', () => {
  const h = harness(); h.context.savePersonalAimReference(); const first = h.context.calculateAutomaticLosAimPoint(); h.element('sightHeight').value = '2'; const next = h.context.calculateAutomaticLosAimPoint(); assert.notEqual(first.y, next.y);
});
test('재실행은 별도 저장 기준을 복원하고 자동 계산 결과를 새 기준으로 쓰지 않음', () => {
  const h = harness(); h.context.savePersonalAimReference(); const r = h.reference(); h.element('windY').value = '3'; h.draw();
  const reload = harness(h.saved); assert.equal(JSON.stringify(reload.reference()), JSON.stringify(r)); reload.element('velocity').value = String(r.velocity); reload.draw(); close(Number(reload.element('losTargetY').value), r.aimY);
});
test('수동 개인 표를 저장하면 같은 기준에서 해당 위치를 유지', () => {
  const h = harness(); h.element('autoLos').checked = false; h.element('losTargetY').value = '3.4'; h.element('losTargetZ').value = '-1.2'; assert(h.context.savePersonalAimReference()); h.element('autoLos').checked = true; h.draw(); close(Number(h.element('losTargetY').value), 3.4); close(Number(h.element('losTargetZ').value), -1.2);
});
test('자동 계산 상태에서 다시 저장해도 보정 결과로 개인 표를 오염시키지 않음', () => {
  const h = harness(); h.context.savePersonalAimReference(); h.element('windY').value = '3'; h.draw(); assert(Number(h.element('losTargetZ').value) < 0); h.context.savePersonalAimReference(); close(h.reference().aimY, 1.333); close(h.reference().aimZ, 0);
});
test('계산 실패는 마지막 점·각도를 새 성공 결과처럼 그리지 않음', () => {
  const h = harness(); h.context.savePersonalAimReference(); h.draw(); h.element('targetHeight').value = '-1000'; h.draw(); assert.equal(h.element('losPitchDisplay').textContent, '-'); assert(h.element('aimCorrectionStatus').textContent.includes('계산할 수 없습니다')); assert(!h.calls.some(c => c[0] === 'fillText' && c[1] === '오조준'));
});
test('사용자가 탄속을 바꾸면 기준속도 불일치를 안내하고 자동 결과를 숨김', () => {
  const h = harness(); h.context.savePersonalAimReference(); h.element('velocity').value = '90'; h.draw(); assert(h.element('aimCorrectionStatus').textContent.includes('탄속이 기준과 다릅니다')); assert.equal(h.element('velocity').value, '90'); assert.equal(h.element('losPitchDisplay').textContent, '-');
});
test('수동 모드에서는 Y·Z를 자동 덮어쓰지 않고 실제 보드 경사로 시선 계산', () => {
  const h = harness(); h.context.savePersonalAimReference(); h.element('autoLos').checked = false; h.element('losTargetY').value = '4'; h.element('losTargetZ').value = '2'; h.draw(); assert.equal(h.element('losTargetY').value, '4'); assert.equal(h.element('losTargetZ').value, '2'); assert.equal(h.element('losTargetY').readOnly, false); const expected = h.context.AimReference.sightAngles(h.context.getAimEnvironment(), 4, 2); close(Number.parseFloat(h.element('losPitchDisplay').textContent), expected.pitch, .01);
});
test('측면·평면 표보기 종점은 같은 물리 보드 좌표를 사용', () => {
  const h = harness(); h.context.savePersonalAimReference(); h.element('windY').value = '3';
  for (const view of ['side', 'top', 'front']) { h.context.currentView = view; h.draw(); const point = h.context.calculateAutomaticLosAimPoint(); assert(point); assert(h.calls.some(c => c[0] === 'arc' && c[3] === 3)); }
});
test('과녁 밖·화면 밖의 큰 오조준점을 테두리로 고정하지 않고 별도 안내', () => {
  const h = harness(); h.context.savePersonalAimReference(); h.element('targetDistance').value = '190'; h.draw(); assert(Number(h.element('losTargetY').value) > 2.667); assert(h.element('aimCorrectionStatus').textContent.includes('과녁 밖')); assert(h.calls.some(c => c[0] === 'fillText' && String(c[1]).includes('오조준점 화면 밖')));
});
test('기준 해제는 다른 날씨·입력값을 지우지 않음', () => {
  const h = harness(); h.context.savePersonalAimReference(); const before = h.element('velocity').value; assert(h.context.clearPersonalAimReference()); assert.equal(h.reference(), null); assert.equal(h.element('velocity').value, before); h.draw(); assert(h.element('aimCorrectionStatus').textContent.includes('미설정'));
});
test('실제 fireArrow는 자동 오조준과 무관하게 입력 발시고각·좌우각을 사용', () => {
  const h = harness(); h.context.savePersonalAimReference(); h.element('windY').value = '3'; h.draw();
  const original = [h.element('angle').value, h.element('yawAngle').value, h.element('velocity').value];
  // 첫 적분 전의 실제 발사 벡터를 검사한다. fireArrow 함수 자체는 원본 그대로 실행한다.
  vm.runInContext('animate = function () {};', h.context); h.context.fireArrow();
  const state = vm.runInContext('({ ...arrowState })', h.context); const velocity = Number(original[2]), pitch = Number(original[0]) * Math.PI / 180, yaw = Number(original[1]) * Math.PI / 180;
  close(state.vx, velocity * Math.cos(pitch) * Math.cos(yaw), 1e-8); close(state.vy, velocity * Math.sin(pitch), 1e-8); close(state.vz, velocity * Math.cos(pitch) * Math.sin(yaw), 1e-8);
  assert.deepEqual([h.element('angle').value, h.element('yawAngle').value, h.element('velocity').value], original);
});

test('기준 사용 중 추천 고각·좌우각은 동일 탄속·동일 관중 해와 일치', () => {
  const h = harness(); h.context.savePersonalAimReference(); h.element('windX').value = '-4'; h.element('windY').value = '3';
  const point = h.context.calculateAutomaticLosAimPoint(); const pitch = h.context.calculateRecommendedLaunchAngle(), yaw = h.context.calculateRecommendedYawCorrection();
  close(pitch.angle, point.direction.pitch, 1e-8); close(yaw.yaw, point.direction.yaw, 1e-8); assert.equal(pitch.velocity, h.reference().velocity); assert.equal(yaw.velocity, h.reference().velocity);
});
test('표 보정의 내부 관중 해를 수동 입력했을 때 실제 animate 적분도 과녁 중심 관중', () => {
  const h = harness(); h.context.savePersonalAimReference();
  for (const [distance, height, forward, lateral] of [[145, 1.33, 0, 0], [170, 6, -4, 3], [120, -2, 3, -3]]) {
    h.element('targetDistance').value = String(distance); h.element('targetHeight').value = String(height); h.element('windX').value = String(forward); h.element('windY').value = String(lateral);
    const point = h.context.calculateAutomaticLosAimPoint(); assert(point);
    h.element('angle').value = String(point.direction.pitch); h.element('yawAngle').value = String(point.direction.yaw);
    h.context.fireArrow();
    vm.runInContext('for (let i = 0; i < 1000 && isFlying; i++) animate();', h.context);
    const hit = vm.runInContext('({...targetHitMetrics})', h.context); assert.equal(hit.isHit, true); close(hit.localY, 0, .031); close(hit.localZ, 0, .031);
  }
});

test('기존 탄속 추천 실패에도 유효한 기준 표의 최신 좌우 추천을 표시', () => {
  const h = harness(); h.context.savePersonalAimReference(); h.element('angle').value = '-15'; h.element('windY').value = '3';
  assert.equal(h.context.calculateRecommendedVelocity(), null); const expected = h.context.calculateRecommendedYawCorrection(); assert(expected);
  h.element('recommendedYawCorrection').textContent = '이전 추천'; h.context.updateRecommendationUI();
  assert(h.element('recommendedYawCorrection').textContent.includes(expected.yaw.toFixed(2))); assert(!h.element('recommendedYawCorrection').textContent.includes('이전 추천'));
});
