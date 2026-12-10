'use strict';

// AimReference의 공유 소스를 읽기만 한다. 앱 입력·발시 상태·브라우저 캐시는 이 모듈 밖이다.
// 외부 패키지, 전역 시각 패치, 모듈 재로드 또는 앱 소스 변경 없이 공개 API를 검증한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const AimReference = require('../aim-reference.js');
const {
  CENTER_Y, STORAGE_KEY, validEnvironment, validReference, boardPoint,
  sightAngles, projectSight, simulate, calibrate, solveDirection, correctedAim, createStore
} = AimReference;

const DEG = Math.PI / 180;
const RESIDUAL = 0.03;
const environment = {
  baseX: Math.sqrt(145 ** 2 - 1.33 ** 2),
  targetHeight: 1.33,
  launchHeight: 1.7,
  launchZ: -3,
  sightHeight: 1.6,
  dragCoeff: 0.35,
  liftCoeff: 0.03,
  diameter: 0.0085,
  mass: 0.02625,
  airDensity: 1.225,
  windX: 0,
  windZ: 0
};
const reference = calibrate(environment, 15.5, 1.333, 0, { rangeName: '소속정' });
const clone = value => JSON.parse(JSON.stringify(value));
const env = changes => ({ ...environment, ...changes });
const range = distance => Math.sqrt(distance ** 2 - environment.targetHeight ** 2);

function near(actual, expected, tolerance = 1e-8, label = '') {
  assert.ok(Number.isFinite(actual), `${label}: non-finite result ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: ${actual} differs from ${expected}, tolerance ${tolerance}`);
}
function finiteTree(value, label = 'result') {
  assert.ok(value && typeof value === 'object', `${label}: expected a result`);
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'number') assert.ok(Number.isFinite(item), `${label}.${key} is non-finite`);
    else if (item && typeof item === 'object') finiteTree(item, `${label}.${key}`);
  }
}
function centerImpact(current, velocity, pitch, yaw, label = '') {
  const point = simulate(current, velocity, pitch, yaw);
  assert.ok(point, `${label}: trajectory did not intersect the board plane`);
  finiteTree(point, label || 'impact');
  const residual = Math.hypot(point.y - 1.333, point.z);
  assert.ok(residual <= RESIDUAL, `${label}: center residual ${residual} m > ${RESIDUAL} m`);
  return residual;
}
function fixedSolution(current, ref = reference, label = '') {
  const result = correctedAim(ref, current);
  assert.ok(result, `${label}: no corrected aim`);
  finiteTree(result, label || 'correction');
  assert.equal(result.direction.velocity, ref.velocity, `${label}: initial speed changed`);
  const residual = centerImpact(current, ref.velocity, result.direction.pitch, result.direction.yaw, label);
  near(result.direction.impact.y, simulate(current, ref.velocity, result.direction.pitch, result.direction.yaw).y, 1e-12);
  near(result.direction.impact.z, simulate(current, ref.velocity, result.direction.pitch, result.direction.yaw).z, 1e-12);
  near(result.direction.error, residual, 1e-12, `${label}: reported residual`);
  near(result.sightPitch - result.direction.pitch, ref.sightPitch - ref.launchPitch, 1e-10, `${label}: pitch offset`);
  near(result.sightYaw - result.direction.yaw, ref.sightYaw - ref.launchYaw, 1e-10, `${label}: yaw offset`);
  near(result.predictedLocalY, result.y - 1.333, 1e-12);
  near(result.predictedLocalZ, result.z, 1e-12);
  return result;
}
function withoutTimestamp(ref) {
  const { savedAt, ...rest } = ref;
  assert.ok(Number.isFinite(savedAt));
  return rest;
}
function freezeDeep(value) {
  for (const child of Object.values(value)) if (child && typeof child === 'object') freezeDeep(child);
  return Object.freeze(value);
}
function memoryStorage(initial) {
  const data = new Map(initial === undefined ? [] : [[STORAGE_KEY, initial]]);
  return {
    data,
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); }
  };
}

// 01–12: 소속정 무풍 고각 고정 보정과 현재 습사정의 고정 탄속 동시 pitch/yaw 해.
test('01 baseline: measured pitch 15.5 calibrates a calm center hit and restores zero mark', () => {
  assert.equal(CENTER_Y, 1.333);
  assert.ok(validEnvironment(environment));
  assert.ok(validReference(reference));
  assert.equal(reference.rangeName, '소속정');
  assert.equal(reference.launchPitch, 15.5);
  assert.equal(reference.aimY, 1.333);
  assert.equal(reference.aimZ, 0);
  assert.ok(reference.velocity >= 10 && reference.velocity <= 150);
  centerImpact(reference.environment, reference.velocity, reference.launchPitch, reference.launchYaw, 'baseline');
  const zero = fixedSolution(environment);
  near(zero.y, 1.333);
  near(zero.z, 0);
  near(zero.deltaPitch, 0);
  near(zero.deltaYaw, 0);
});

test('02 calibration speed follows measured pitch, not the saved personal sight point', () => {
  const low = calibrate(environment, 14, 1.333, 0);
  const high = calibrate(environment, 17, 1.333, 0);
  assert.ok(low && high);
  assert.equal(low.launchPitch, 14);
  assert.equal(high.launchPitch, 17);
  assert.notEqual(low.velocity, high.velocity);
  for (const item of [low, high]) centerImpact(item.environment, item.velocity, item.launchPitch, item.launchYaw);
  const personal = calibrate(environment, 15.5, 7, -5);
  assert.ok(personal);
  assert.equal(personal.velocity, reference.velocity);
  assert.equal(personal.launchPitch, reference.launchPitch);
  assert.equal(personal.launchYaw, reference.launchYaw);
});

test('03 calibration ignores existing wind and stores a cloned calm environment', () => {
  for (const wind of [{ windX: 3, windZ: -3 }, { windX: -3, windZ: 3 }]) {
    const source = env(wind), before = clone(source);
    const result = calibrate(source, 15.5, 1.333, 0, { rangeName: '소속정' });
    assert.ok(result);
    assert.deepEqual(withoutTimestamp(result), withoutTimestamp(reference));
    assert.equal(result.environment.windX, 0);
    assert.equal(result.environment.windZ, 0);
    assert.notStrictEqual(result.environment, source);
    assert.deepEqual(source, before);
    centerImpact(result.environment, result.velocity, result.launchPitch, result.launchYaw);
  }
});

test('04 arbitrary personal Y/Z, including outside the board, restores the same baseline point', () => {
  for (const [y, z] of [[0, -0.7], [2.4, 0.8], [-1.2, -4], [7, 5]]) {
    const personal = calibrate(environment, 15.5, y, z);
    assert.ok(validReference(personal), `personal point ${y},${z}`);
    assert.equal(personal.aimY, y);
    assert.equal(personal.aimZ, z);
    const result = fixedSolution(environment, personal, `personal ${y},${z}`);
    near(result.y, y);
    near(result.z, z);
    assert.equal(personal.velocity, reference.velocity);
  }
});

test('05 current correction preserves the personal launch-versus-sight angle differences', () => {
  const current = env({ baseX: range(120), targetHeight: 6, windX: 3, windZ: -3 });
  for (const [y, z] of [[1.333, 0], [-1.2, -4], [7, 5]]) {
    const personal = calibrate(environment, 15.5, y, z);
    const result = fixedSolution(current, personal);
    near(result.deltaPitch, result.direction.pitch - personal.launchPitch);
    near(result.deltaYaw, result.direction.yaw - personal.launchYaw);
    const projected = projectSight(current, result.sightPitch, result.sightYaw);
    near(result.y, projected.y);
    near(result.z, projected.z);
  }
});

test('06 a 120 m range lowers the aim from the 145 m personal baseline', () => {
  const baseline = fixedSolution(environment);
  const nearer = fixedSolution(env({ baseX: range(120) }));
  assert.ok(nearer.y < baseline.y);
  assert.ok(nearer.deltaPitch < 0);
});

test('07 a 170 m range raises the aim from the 145 m personal baseline', () => {
  const baseline = fixedSolution(environment);
  const farther = fixedSolution(env({ baseX: range(170) }));
  assert.ok(farther.y > baseline.y);
  assert.ok(farther.deltaPitch > 0);
});

test('08 a target ground height of 6 m changes the mark and still centers the trajectory', () => {
  const baseline = fixedSolution(environment);
  const raised = fixedSolution(env({ targetHeight: 6 }));
  assert.ok(Math.abs(raised.y - baseline.y) > 0.03);
  assert.notEqual(raised.direction.pitch, baseline.direction.pitch);
});

test('09 crosswind +3/-3 moves the aim in opposite lateral directions', () => {
  const baseline = fixedSolution(environment);
  const positive = fixedSolution(env({ windZ: 3 }));
  const negative = fixedSolution(env({ windZ: -3 }));
  assert.ok(positive.z < baseline.z);
  assert.ok(negative.z > baseline.z);
  assert.ok(positive.deltaYaw < 0 && negative.deltaYaw > 0);
});

test('09b a headwind raises the aim and a wind from the right moves it right', () => {
  const baseline = fixedSolution(environment);
  const headwind = fixedSolution(env({ windX: -3 }));
  const rightWind = fixedSolution(env({ windZ: -3 }));
  assert.ok(headwind.y > baseline.y, `headwind aim ${headwind.y} must be above ${baseline.y}`);
  assert.ok(headwind.deltaPitch > 0, `headwind pitch ${headwind.deltaPitch} must be positive`);
  assert.ok(rightWind.z > baseline.z, `right-wind aim ${rightWind.z} must be right of ${baseline.z}`);
  assert.ok(rightWind.deltaYaw > 0, `right-wind yaw ${rightWind.deltaYaw} must be positive`);
});

test('10 windX +3/-3 both change Y without imposing a monotonic lift-model assumption', () => {
  const baseline = fixedSolution(environment);
  for (const windX of [3, -3]) {
    const result = fixedSolution(env({ windX }), reference, `windX=${windX}`);
    assert.ok(Math.abs(result.y - baseline.y) > 1e-4);
  }
});

test('11 every range/height/wind solution keeps reference speed and re-simulates within 0.03 m', () => {
  const cases = [
    {}, { baseX: range(120) }, { baseX: range(170) }, { targetHeight: 6 },
    { windZ: 3 }, { windZ: -3 }, { windX: 3 }, { windX: -3 },
    { windX: 3, windZ: -3 }, { windX: -3, windZ: 3 },
    { baseX: range(120), targetHeight: 6, windX: -3, windZ: -3 },
    { baseX: range(170), targetHeight: 6, windX: 3, windZ: 3 }
  ];
  for (const [index, change] of cases.entries()) {
    const current = env(change);
    fixedSolution(current, reference, `case ${index}`);
    const direction = solveDirection(current, reference.velocity, {
      pitch: reference.launchPitch, yaw: reference.launchYaw
    });
    assert.ok(direction, `direct solver case ${index}`);
    assert.equal(direction.velocity, reference.velocity);
    centerImpact(current, reference.velocity, direction.pitch, direction.yaw, `direct case ${index}`);
  }
});

test('12 mixed wind needs simultaneous pitch/yaw correction, not a fixed-yaw vertical-only solve', () => {
  const current = env({ windX: 3, windZ: -3 });
  const result = fixedSolution(current);
  assert.ok(Math.abs(result.deltaPitch) > 1e-4);
  assert.ok(Math.abs(result.deltaYaw) > 1e-4);
  const verticalOnly = simulate(current, reference.velocity, result.direction.pitch, reference.launchYaw);
  assert.ok(verticalOnly);
  assert.ok(Math.hypot(verticalOnly.y - 1.333, verticalOnly.z) > RESIDUAL);
});

// 13–19: independent geometry, invalid inputs, and genuine physical impossibility.
test('13 a supplied firing-speed mismatch fails; a tolerance match never changes solved speed', () => {
  for (const velocity of [reference.velocity + 0.01, reference.velocity - 0.01, NaN, Infinity, 0]) {
    assert.equal(correctedAim(reference, environment, velocity), null);
  }
  const result = correctedAim(reference, env({ windZ: 3 }), reference.velocity + 0.004);
  assert.ok(result);
  assert.equal(result.direction.velocity, reference.velocity);
  centerImpact(env({ windZ: 3 }), reference.velocity, result.direction.pitch, result.direction.yaw);
});

test('14 projected sight ray intersects the 15-degree board plane by independent vector geometry', () => {
  const current = env({ targetHeight: 6, sightHeight: 2.2, launchZ: -4 });
  const dot = (a, b) => a.reduce((sum, item, index) => sum + item * b[index], 0);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const origin = [0, current.sightHeight, current.launchZ];
  const planeOrigin = [current.baseX, current.targetHeight, 0];
  const up = [Math.sin(15 * DEG), Math.cos(15 * DEG), 0];
  const normal = cross(up, [0, 0, 1]);
  for (const [pitch, yaw] of [[2.5, -1.2], [-3, 4], [18, 0.8]]) {
    const direction = [Math.cos(pitch * DEG) * Math.cos(yaw * DEG), Math.sin(pitch * DEG), Math.cos(pitch * DEG) * Math.sin(yaw * DEG)];
    const t = dot(normal, planeOrigin.map((item, index) => item - origin[index])) / dot(normal, direction);
    assert.ok(t > 0);
    const world = origin.map((item, index) => item + t * direction[index]);
    const result = projectSight(current, pitch, yaw);
    assert.ok(result);
    near(result.world.x, world[0], 1e-10);
    near(result.world.y, world[1], 1e-10);
    near(result.world.z, world[2], 1e-10);
    near(dot(normal, world.map((item, index) => item - planeOrigin[index])), 0, 1e-10);
    near(result.y, dot(world.map((item, index) => item - planeOrigin[index]), up), 1e-10);
    near(result.z, world[2], 1e-10);
    const onBoard = boardPoint(current, result.y, result.z);
    near(onBoard.x, result.world.x, 1e-10);
    near(onBoard.y, result.world.y, 1e-10);
    near(onBoard.z, result.world.z, 1e-10);
  }
});

test('15 sightAngles and projectSight invert each other, including outside-board personal points', () => {
  for (const current of [environment, env({ baseX: range(120), targetHeight: 6, sightHeight: 2.2 })]) {
    for (const [y, z] of [[1.333, 0], [0, -1], [-2, -4], [7, 5]]) {
      const angles = sightAngles(current, y, z);
      finiteTree(angles);
      const result = projectSight(current, angles.pitch, angles.yaw);
      assert.ok(result);
      near(result.y, y, 1e-9);
      near(result.z, z, 1e-9);
      const point = boardPoint(current, y, z);
      near(result.world.x, point.x, 1e-9);
      near(result.world.y, point.y, 1e-9);
      near(result.world.z, point.z, 1e-9);
    }
  }
});

test('16 all public validated calculation entry points reject invalid environments', () => {
  const invalid = [null, undefined, {}, env({ baseX: 0 }), env({ baseX: 201 }),
    env({ mass: 0 }), env({ diameter: 0 }), env({ airDensity: 0 }), env({ dragCoeff: -0.01 })];
  for (const key of Object.keys(environment)) {
    for (const value of [undefined, NaN, Infinity, -Infinity, '1']) invalid.push(env({ [key]: value }));
  }
  for (const current of invalid) {
    assert.ok(!validEnvironment(current));
    assert.equal(calibrate(current, 15.5), null);
    assert.equal(simulate(current, reference.velocity, 15.5, 0), null);
    assert.equal(solveDirection(current, reference.velocity), null);
    assert.equal(correctedAim(reference, current), null);
    assert.equal(projectSight(current, 1, 1), null);
  }
});

test('17 non-finite angles/speeds, out-of-range calibration and invalid references fail safely', () => {
  for (const pitch of [0, -1, 60, 61, NaN, Infinity, -Infinity]) assert.equal(calibrate(environment, pitch), null);
  for (const [y, z] of [[NaN, 0], [0, Infinity]]) assert.equal(calibrate(environment, 15.5, y, z), null);
  for (const velocity of [0, -1, NaN, Infinity, -Infinity]) assert.equal(simulate(environment, velocity, 15.5, 0), null);
  for (const velocity of [9.999, 150.001, NaN, Infinity]) assert.equal(solveDirection(environment, velocity), null);
  for (const angle of [NaN, Infinity, -Infinity]) {
    assert.equal(simulate(environment, reference.velocity, angle, 0), null);
    assert.equal(simulate(environment, reference.velocity, 15.5, angle), null);
    assert.equal(projectSight(environment, angle, 0), null);
    assert.equal(projectSight(environment, 0, angle), null);
  }
  for (const bad of [null, {}, { ...reference, version: 2 }, { ...reference, velocity: 9 },
    { ...reference, environment: env({ windZ: 3 }) }, { ...reference, sightPitch: NaN }]) {
    assert.ok(!validReference(bad));
    assert.equal(correctedAim(bad, environment), null);
  }
});

test('18 genuinely unreachable 10 m/s high ground returns null, not the last off-center plane hit', () => {
  // With zero lift/drag/wind, even a vertical 10 m/s shot cannot rise above h0+v²/(2g).
  // The discrete integrator loses height faster than this continuous upper bound.
  const impossible = env({ baseX: 10, targetHeight: 20, dragCoeff: 0, liftCoeff: 0 });
  const centerWorld = boardPoint(impossible, 1.333, 0);
  assert.ok(impossible.launchHeight + 10 ** 2 / (2 * 9.81) < centerWorld.y);
  const offCenter = simulate(impossible, 10, 15.5, reference.launchYaw);
  assert.ok(offCenter, 'fixture must actually yield a last plane crossing');
  assert.ok(Math.hypot(offCenter.y - 1.333, offCenter.z) > 10);
  assert.equal(solveDirection(impossible, 10), null);
  assert.equal(correctedAim({ ...reference, velocity: 10 }, impossible), null);
  assert.equal(calibrate(impossible, 15.5), null);
});

test('19 extreme high ground is unreachable at reference speed and cannot produce a false aim', () => {
  const impossible = env({ targetHeight: 500, dragCoeff: 0, liftCoeff: 0 });
  const centerWorld = boardPoint(impossible, 1.333, 0);
  assert.ok(impossible.launchHeight + reference.velocity ** 2 / (2 * 9.81) < centerWorld.y);
  assert.ok(impossible.launchHeight + (150 * Math.sin(15.5 * DEG)) ** 2 / (2 * 9.81) < centerWorld.y,
    'even maximum calibration speed at fixed measured pitch cannot reach the center height');
  assert.equal(solveDirection(impossible, reference.velocity), null);
  assert.equal(correctedAim(reference, impossible), null);
  assert.equal(calibrate(impossible, 15.5), null);
  assert.equal(solveDirection(env({ targetHeight: 60, dragCoeff: 0, liftCoeff: 0 }), 10), null);
});

// 20–23: all input data stays untouched; no app cache or actual firing state is assumed.
test('20 frozen environment/reference/identity and actual-firing-like extra fields remain untouched', () => {
  const current = freezeDeep(env({ windX: 3, windZ: -3, actualPitch: 23, actualYaw: -2, actualVelocity: 61 }));
  const identity = freezeDeep({ rangeId: 'home-range', rangeName: '소속정' });
  const beforeEnv = clone(current), beforeRef = clone(reference), beforeIdentity = clone(identity);
  const ref = freezeDeep(clone(reference));
  assert.ok(calibrate(current, 15.5, 7, -4, identity));
  fixedSolution(current, ref);
  assert.ok(solveDirection(current, ref.velocity));
  assert.ok(simulate(current, ref.velocity, ref.launchPitch, ref.launchYaw));
  const angles = sightAngles(current, 7, -4);
  assert.ok(projectSight(current, angles.pitch, angles.yaw));
  boardPoint(current, 7, -4);
  assert.deepEqual(current, beforeEnv);
  assert.deepEqual(ref, beforeRef);
  assert.deepEqual(reference, beforeRef);
  assert.deepEqual(identity, beforeIdentity);
});

test('21 eye height changes the reference sight key data and current marks, not calibrated speed', () => {
  const elevated = env({ sightHeight: 2.2 });
  const eyeRef = calibrate(elevated, 15.5, 1.333, 0, { rangeId: 'eye-height', rangeName: '소속정' });
  assert.ok(eyeRef);
  assert.equal(eyeRef.rangeId, 'eye-height');
  assert.equal(eyeRef.environment.sightHeight, 2.2);
  assert.notEqual(eyeRef.sightPitch, reference.sightPitch);
  assert.equal(eyeRef.velocity, reference.velocity);
  assert.equal(eyeRef.launchPitch, reference.launchPitch);
  assert.equal(eyeRef.launchYaw, reference.launchYaw);
  const baseline = fixedSolution(environment);
  const changedEye = fixedSolution(elevated);
  assert.ok(Math.abs(changedEye.y - baseline.y) > 0.03);
  const restored = fixedSolution(elevated, eyeRef);
  near(restored.y, eyeRef.aimY);
  near(restored.z, eyeRef.aimZ);
});

test('22 repeated calls are deterministic and fresh, and changed inputs do not leak stale outputs', () => {
  const baseline = fixedSolution(environment);
  const changed = fixedSolution(env({ windZ: 3 }));
  assert.notDeepEqual(changed, baseline);
  const restored = fixedSolution(environment);
  assert.deepEqual(restored, baseline);
  assert.notStrictEqual(restored, baseline);
  assert.notStrictEqual(restored.direction, baseline.direction);
  assert.notStrictEqual(restored.world, baseline.world);
  restored.world.y = 999;
  assert.deepEqual(fixedSolution(environment), baseline);
  const alternate = calibrate(environment, 15.5, 7, 5);
  assert.notDeepEqual(fixedSolution(environment, alternate), baseline);
  assert.deepEqual(fixedSolution(environment), baseline);
});

test('23 boundary angles yield finite accepted data or explicit null, with repeatable results', () => {
  const nearLimit = calibrate(environment, 59.9999);
  assert.ok(validReference(nearLimit));
  finiteTree(nearLimit);
  centerImpact(environment, nearLimit.velocity, nearLimit.launchPitch, nearLimit.launchYaw);
  assert.deepEqual(withoutTimestamp(calibrate(environment, 59.9999)), withoutTimestamp(nearLimit));
  assert.equal(calibrate(environment, 60), null);
  assert.equal(calibrate(environment, 0), null);
  for (const angle of [-84.999, 84.999]) {
    assert.ok(validReference({ ...reference, sightYaw: angle }));
    const result = projectSight(environment, 0, angle);
    finiteTree(result);
    assert.deepEqual(projectSight(environment, 0, angle), result);
  }
  assert.ok(!validReference({ ...reference, sightYaw: 85 }));
  assert.ok(!validReference({ ...reference, sightPitch: -85 }));
  finiteTree(projectSight(environment, 74.999, 0));
  assert.equal(projectSight(environment, 75, 0), null, 'parallel ray must not yield an enormous false point');
  assert.equal(projectSight(environment, 75.001, 0), null);
  assert.equal(projectSight(environment, 0, 180), null);
});

// 24–28: local persistence is isolated with an in-memory storage double.
test('24 store clones input and returned nested data and persists under the public storage key', () => {
  const storage = memoryStorage(), store = createStore(storage), input = clone(reference);
  assert.equal(store.get(), null);
  assert.deepEqual(store.set(input), { persisted: true });
  assert.equal(store.isPersistent(), true);
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), reference);
  input.environment.sightHeight = 9;
  input.aimY = 999;
  assert.deepEqual(store.get(), reference);
  const returned = store.get();
  returned.environment.targetHeight = 999;
  returned.aimZ = 999;
  assert.deepEqual(store.get(), reference);
  assert.notStrictEqual(store.get(), store.get());
});

test('25 store reloads a valid reference and safely ignores corrupt, invalid or blocked reads', () => {
  const storage = memoryStorage();
  createStore(storage).set(reference);
  const reloaded = createStore(storage);
  assert.deepEqual(reloaded.get(), reference);
  const returned = reloaded.get();
  returned.environment.mass = 0;
  assert.deepEqual(reloaded.get(), reference);
  for (const raw of ['{broken', 'null', '[]', '{}', JSON.stringify({ ...reference, version: 2 }),
    JSON.stringify({ ...reference, environment: env({ windX: 3 }) }),
    JSON.stringify({ ...reference, velocity: null })]) {
    assert.equal(createStore(memoryStorage(raw)).get(), null, `unsafe stored data ${raw}`);
  }
  assert.equal(createStore({ getItem() { throw Error('read blocked'); } }).get(), null);
  assert.equal(createStore(undefined).get(), null);
});

test('26 an invalid store set throws and retains both the previous valid memory and persisted data', () => {
  const storage = memoryStorage(), store = createStore(storage);
  store.set(reference);
  const persisted = storage.getItem(STORAGE_KEY);
  for (const bad of [null, {}, { ...reference, velocity: NaN }, { ...reference, launchPitch: 60 },
    { ...reference, environment: env({ mass: 0 }) }]) {
    assert.throws(() => store.set(bad), /기준 표 자료/);
    assert.deepEqual(store.get(), reference);
    assert.equal(storage.getItem(STORAGE_KEY), persisted);
    assert.equal(store.isPersistent(), true);
  }
});

test('27 blocked or unavailable set uses a cloned volatile reference and reports non-persistence', () => {
  for (const storage of [undefined, {
    getItem() { throw Error('read blocked'); },
    setItem() { throw Error('write blocked'); },
    removeItem() { throw Error('remove blocked'); }
  }]) {
    const store = createStore(storage), input = clone(reference);
    assert.deepEqual(store.set(input), { persisted: false });
    assert.equal(store.isPersistent(), false);
    input.environment.launchHeight = 99;
    assert.deepEqual(store.get(), reference);
    assert.equal(store.clear(), false);
    assert.deepEqual(store.get(), reference);
    assert.equal(store.isPersistent(), false);
  }
});

test('28 successful clear deletes storage; failed clear retains the valid reference and reload data', () => {
  const storage = memoryStorage(), store = createStore(storage);
  store.set(reference);
  const persisted = storage.getItem(STORAGE_KEY);
  storage.removeItem = () => { throw Error('remove blocked'); };
  assert.equal(store.clear(), false);
  assert.deepEqual(store.get(), reference);
  assert.equal(storage.getItem(STORAGE_KEY), persisted);
  assert.deepEqual(createStore(storage).get(), reference);
  assert.equal(store.isPersistent(), true);
  storage.removeItem = key => storage.data.delete(key);
  assert.equal(store.clear(), true);
  assert.equal(store.get(), null);
  assert.equal(storage.getItem(STORAGE_KEY), null);
  assert.equal(createStore(storage).get(), null);
  assert.equal(store.clear(), true);
});
