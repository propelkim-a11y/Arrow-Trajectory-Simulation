// 소속정의 무풍 관중 기준과 현재 습사정의 실제 겨냥점. 입력·발시 상태를 변경하지 않는다.
(function (global) {
  'use strict';
  const RAD = Math.PI / 180, TILT = 15 * RAD, CENTER_Y = 1.333;
  const STORAGE_KEY = 'arrow_sim_personal_aim_reference_v1';
  const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
  function validEnvironment(e) {
    return e && ['baseX', 'targetHeight', 'launchHeight', 'launchZ', 'sightHeight', 'dragCoeff', 'liftCoeff', 'diameter', 'mass', 'airDensity', 'windX', 'windZ'].every(k => Number.isFinite(e[k]))
      && e.baseX > 0 && e.baseX <= 200 && e.mass > 0 && e.diameter > 0 && e.airDensity > 0 && e.dragCoeff >= 0;
  }
  function boardPoint(e, y, z) {
    return { x: e.baseX + y * Math.sin(TILT), y: e.targetHeight + y * Math.cos(TILT), z };
  }
  function sightAngles(e, y, z) {
    const p = boardPoint(e, y, z);
    return { pitch: Math.atan2(p.y - e.sightHeight, Math.hypot(p.x, p.z - e.launchZ)) / RAD, yaw: Math.atan2(p.z - e.launchZ, p.x) / RAD };
  }
  function projectSight(e, pitchDeg, yawDeg) {
    if (!validEnvironment(e) || !Number.isFinite(pitchDeg) || !Number.isFinite(yawDeg)) return null;
    const p = pitchDeg * RAD, a = yawDeg * RAD;
    const d = { x: Math.cos(p) * Math.cos(a), y: Math.sin(p), z: Math.cos(p) * Math.sin(a) };
    const denominator = Math.cos(TILT) * d.x - Math.sin(TILT) * d.y;
    if (denominator <= 1e-6) return null;
    const t = (Math.cos(TILT) * e.baseX + Math.sin(TILT) * (e.sightHeight - e.targetHeight)) / denominator;
    if (!(t > 0) || !Number.isFinite(t)) return null;
    const world = { x: t * d.x, y: e.sightHeight + t * d.y, z: e.launchZ + t * d.z };
    const y = (world.y - e.targetHeight) / Math.cos(TILT);
    return Number.isFinite(y) && Number.isFinite(world.z) ? { y, z: world.z, world } : null;
  }
  // 기존 fire/updatePhysics와 동일한 항력·양력 식, dt=0.016. 실제 발사 상태는 사용하지 않는다.
  function simulate(e, velocity, pitchDeg, yawDeg) {
    if (!validEnvironment(e) || !(velocity > 0) || !Number.isFinite(pitchDeg) || !Number.isFinite(yawDeg)) return null;
    const p = pitchDeg * RAD, a = yawDeg * RAD, dt = 0.016;
    const area = Math.PI * (e.diameter / 2) ** 2 * 2.5;
    let x = 0, y = e.launchHeight, z = e.launchZ;
    let vx = velocity * Math.cos(p) * Math.cos(a), vy = velocity * Math.sin(p), vz = velocity * Math.cos(p) * Math.sin(a);
    for (let i = 0; i < 4000; i++) {
      const rx = vx - e.windX, ry = vy, rz = vz - e.windZ;
      const speed = Math.hypot(rx, ry, rz) || 0.001;
      const flowPitch = Math.atan2(ry, Math.hypot(rx, rz)), flowYaw = Math.atan2(rz, rx);
      const attack = Math.atan2(vy, Math.hypot(vx, vz)) - flowPitch;
      const drag = 0.5 * e.airDensity * speed ** 2 * e.dragCoeff * area;
      const lift = 0.5 * e.airDensity * speed ** 2 * (e.liftCoeff + 2 * Math.sin(attack) * Math.cos(attack)) * area;
      const ax = (-drag * Math.cos(flowPitch) * Math.cos(flowYaw) - lift * Math.sin(flowPitch) * Math.cos(flowYaw)) / e.mass;
      const ay = -9.81 + (-drag * Math.sin(flowPitch) + lift * Math.cos(flowPitch)) / e.mass;
      const az = (-drag * Math.cos(flowPitch) * Math.sin(flowYaw) - lift * Math.sin(flowPitch) * Math.sin(flowYaw)) / e.mass;
      const previous = { x, y, z };
      vx += ax * dt; vy += ay * dt; vz += az * dt;
      x += vx * dt; y += vy * dt; z += vz * dt;
      if (![x, y, z, vx, vy, vz].every(Number.isFinite)) return null;
      const before = Math.cos(TILT) * (previous.x - e.baseX) - Math.sin(TILT) * (previous.y - e.targetHeight);
      const after = Math.cos(TILT) * (x - e.baseX) - Math.sin(TILT) * (y - e.targetHeight);
      if (before <= 0 && after >= 0) {
        const f = Math.abs(before) / Math.max(Math.abs(before) + Math.abs(after), 1e-9);
        return { y: (previous.y + (y - previous.y) * f - e.targetHeight) / Math.cos(TILT), z: previous.z + (z - previous.z) * f, time: (i + f) * dt };
      }
      if (y < Math.min(-30, e.targetHeight - 30) || x > e.baseX + 50 || (vx <= 0 && x < e.baseX)) return null;
    }
    return null;
  }
  function norm(point) { return point ? Math.hypot(point.y - CENTER_Y, point.z) : Infinity; }
  // 초기속도를 바꾸지 않고 고각·좌우각을 동시에 구한다. 낮은 탄도 해를 찾는다.
  function solveDirection(e, velocity, seed = {}) {
    if (!validEnvironment(e) || !Number.isFinite(velocity) || velocity < 10 || velocity > 150) return null;
    let pitch = Number.isFinite(seed.pitch) ? seed.pitch : 15;
    let yaw = Number.isFinite(seed.yaw) ? seed.yaw : Math.atan2(-e.launchZ, e.baseX) / RAD;
    let point = simulate(e, velocity, pitch, yaw);
    if (!point) {
      let best = null;
      for (let angle = -15; angle <= 55; angle += 2) {
        const candidate = simulate(e, velocity, angle, yaw);
        if (candidate && (!best || norm(candidate) < norm(best.point))) best = { pitch: angle, point: candidate };
      }
      if (!best) return null;
      pitch = best.pitch; point = best.point;
    }
    for (let i = 0; i < 20; i++) {
      if (norm(point) <= 0.015) return { pitch, yaw, velocity, error: norm(point), impact: point };
      const h = 0.02, pp = simulate(e, velocity, pitch + h, yaw), yp = simulate(e, velocity, pitch, yaw + h);
      if (!pp || !yp) break;
      const a = (pp.y - point.y) / h, b = (yp.y - point.y) / h, c = (pp.z - point.z) / h, d = (yp.z - point.z) / h;
      const det = a * d - b * c;
      if (!Number.isFinite(det) || Math.abs(det) < 1e-8) break;
      const ey = point.y - CENTER_Y, ez = point.z;
      const dp = clamp((-d * ey + b * ez) / det, -8, 8), dy = clamp((c * ey - a * ez) / det, -5, 5);
      let accepted = false;
      for (let fraction = 1; fraction >= 0.03125; fraction /= 2) {
        const nextPitch = clamp(pitch + dp * fraction, -20, 60), nextYaw = clamp(yaw + dy * fraction, -25, 25);
        const next = simulate(e, velocity, nextPitch, nextYaw);
        if (norm(next) < norm(point)) { pitch = nextPitch; yaw = nextYaw; point = next; accepted = true; break; }
      }
      if (!accepted) break;
    }
    return norm(point) <= 0.03 ? { pitch, yaw, velocity, error: norm(point), impact: point } : null;
  }
  // 발시고각을 고정하고 무풍에서 관중 탄속과 좌우 발사방향을 함께 구한다.
  function calibrate(e, pitch, aimY = CENTER_Y, aimZ = 0, identity = {}) {
    if (!validEnvironment(e) || !Number.isFinite(pitch) || pitch <= 0 || pitch >= 60 || !Number.isFinite(aimY) || !Number.isFinite(aimZ)) return null;
    const calm = { ...e, windX: 0, windZ: 0 };
    const yaw = Math.atan2(-e.launchZ, e.baseX + CENTER_Y * Math.sin(TILT)) / RAD;
    let lo = null, hi = null;
    for (let v = 10; v <= 150; v += 2) {
      const p = simulate(calm, v, pitch, yaw);
      if (!p) continue;
      if (p.y <= CENTER_Y) lo = { v, p };
      if (p.y >= CENTER_Y && lo) { hi = { v, p }; break; }
    }
    if (!lo || !hi) return null;
    for (let i = 0; i < 24; i++) {
      const v = (lo.v + hi.v) / 2, p = simulate(calm, v, pitch, yaw);
      if (!p) return null;
      if (p.y < CENTER_Y) lo = { v, p }; else hi = { v, p };
    }
    const velocity = Number(((lo.v + hi.v) / 2).toFixed(3));
    const impact = simulate(calm, velocity, pitch, yaw);
    if (norm(impact) > 0.03) return null;
    const sight = sightAngles(calm, aimY, aimZ);
    return { version: 1, rangeId: String(identity.rangeId || ''), rangeName: String(identity.rangeName || '소속정'), savedAt: Date.now(), velocity, launchPitch: pitch, launchYaw: yaw, sightPitch: sight.pitch, sightYaw: sight.yaw, aimY, aimZ, environment: calm };
  }
  function validReference(r) {
    return r && r.version === 1 && validEnvironment(r.environment) && r.environment.windX === 0 && r.environment.windZ === 0
      && ['velocity', 'launchPitch', 'launchYaw', 'sightPitch', 'sightYaw', 'aimY', 'aimZ'].every(k => Number.isFinite(r[k]))
      && r.velocity >= 10 && r.velocity <= 150 && r.launchPitch > 0 && r.launchPitch < 60 && Math.abs(r.launchYaw) <= 25 && Math.abs(r.sightPitch) < 85 && Math.abs(r.sightYaw) < 85;
  }
  function correctedAim(reference, e, velocity = reference?.velocity) {
    if (!validReference(reference) || !validEnvironment(e) || !Number.isFinite(velocity) || Math.abs(velocity - reference.velocity) > 0.005) return null;
    const direction = solveDirection(e, reference.velocity, { pitch: reference.launchPitch, yaw: reference.launchYaw });
    if (!direction) return null;
    const pitch = reference.sightPitch + direction.pitch - reference.launchPitch;
    const yaw = reference.sightYaw + direction.yaw - reference.launchYaw;
    const point = projectSight(e, pitch, yaw);
    return point ? { ...point, sightPitch: pitch, sightYaw: yaw, direction, deltaPitch: direction.pitch - reference.launchPitch, deltaYaw: direction.yaw - reference.launchYaw, predictedLocalY: point.y - CENTER_Y, predictedLocalZ: point.z } : null;
  }
  function createStore(storage) {
    let reference = null, persistent = true;
    try { const parsed = JSON.parse(storage?.getItem(STORAGE_KEY) || 'null'); if (validReference(parsed)) reference = parsed; } catch (_) { /* 손상/차단이면 새 기준 필요 */ }
    return {
      get: () => reference ? JSON.parse(JSON.stringify(reference)) : null,
      set(value) {
        if (!validReference(value)) throw new Error('기준 표 자료가 올바르지 않습니다.');
        const candidate = JSON.parse(JSON.stringify(value));
        persistent = true;
        try { if (!storage) throw Error('storage unavailable'); storage.setItem(STORAGE_KEY, JSON.stringify(candidate)); } catch (_) { persistent = false; }
        reference = candidate;
        return { persisted: persistent };
      },
      clear() {
        try { if (!storage) throw Error('storage unavailable'); storage.removeItem(STORAGE_KEY); } catch (_) { return false; }
        reference = null; return true;
      },
      isPersistent: () => persistent
    };
  }
  const api = { STORAGE_KEY, CENTER_Y, validEnvironment, boardPoint, sightAngles, projectSight, simulate, solveDirection, calibrate, validReference, correctedAim, createStore };
  if (typeof module === 'object' && module.exports) module.exports = api;
  global.AimReference = api;
})(typeof window === 'object' ? window : globalThis);
