'use strict';
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const { test } = require('node:test');
const root = require('node:path').resolve(__dirname, '..');
const servicesSource = fs.readFileSync(root + '/weather-services.js', 'utf8');
const ui = fs.readFileSync(root + '/ui.js', 'utf8');
const FIXED_NOW = Date.parse('2026-12-02T11:12:00+09:00');
function fakeClock() {
  let time = FIXED_NOW, next = 0;
  const timers = new Map();
  return {
    now: () => time,
    setTimer: (fn, delay) => { const id = ++next; timers.set(id, { fn, at: time + delay }); return id; },
    clearTimer: id => timers.delete(id),
    move: delta => { time += delta; },
    fire: () => { const entry = [...timers].sort((a, b) => a[1].at - b[1].at)[0]; if (!entry) return null; timers.delete(entry[0]); time = Math.max(time, entry[1].at); return entry[1].fn(); },
    count: () => timers.size,
    nextTime: () => Math.min(...[...timers.values()].map(timer => timer.at))
  };
}
function harness({ blockedStorage = false } = {}) {
  const storage = new Map(), elements = new Map(), clock = fakeClock();
  function element(id) {
    if (!elements.has(id)) elements.set(id, { value: '', textContent: '', hidden: false, checked: false, events: {}, addEventListener(name, fn) { this.events[name] = fn; }, dispatchEvent() {} });
    return elements.get(id);
  }
  let range = { id: 'seoul', name: '서울 테스트 활터', latitude: 37.57, longitude: 126.98 };
  let handler = async () => ({ ok: true, json: async () => actual() });
  const calls = [];
  class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : [clock.now()])); } static now() { return clock.now(); } }
  const context = {
    console, URLSearchParams, AbortController, Date: FixedDate, Map, setTimeout: clock.setTimer, clearTimeout: clock.clearTimer,
    Event: class { constructor(type) { this.type = type; } },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => { if (blockedStorage) throw Error('blocked'); storage.set(key, String(value)); }, removeItem: key => storage.delete(key) },
    document: { visibilityState: 'visible', getElementById: element }, navigator: { onLine: true },
    getSelectedArcheryRange: () => range,
    setBallisticWindVisibility(visible) { element('windX').hidden = !visible; element('windY').hidden = !visible; },
    saveSettings() {}, updateSelectedWeatherSummary() {}, findNearestArcheryRange: () => null,
    fetch: (url, options) => { calls.push({ url, options }); return handler(url, options); }
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(servicesSource, context);
  vm.runInContext('let weatherRequestSequence = 0; let currentLocationWeatherSequence = 0; let currentWeatherData = null; let lastAppliedWeatherProvider = null; const WEATHER_API_URL = "/api/weather";', context);
  vm.runInContext(ui.slice(ui.indexOf('function getTargetBearing()'), ui.indexOf('function updateSelectedWeatherSummary()')), context);
  vm.runInContext(ui.slice(ui.indexOf('function setWeatherSourceLabel('), ui.indexOf('function populateArcheryRangeSelect()')), context);
  vm.runInContext(ui.slice(ui.indexOf('function setWeatherValue('), ui.indexOf('function setupArcheryRangeWeather()')), context);
  context.WeatherServices.setProvider('kma');
  element('targetBearing').value = '0'; element('airDensity').value = '1.225';
  return { context, services: context.WeatherServices, clock, element, calls, storage, setHandler: fn => { handler = fn; }, setRange: value => { range = value; }, range: () => range };
}
function actual({ speed = 3, direction = 90, temperature = 18, time = '2026-12-02T11:00' } = {}) {
  return { provider: 'kma', kmaPart: 'actual', current: { time, temperature_2m: temperature, relative_humidity_2m: 55, wind_speed_10m: speed, wind_direction_10m: direction, surface_pressure: null, precipitation_probability: null }, source: { kind: '4.1 초단기실황', wind_is_observation: true, wind_operation: 'getUltraSrtNcst', wind_time: time, base_date: '20261202', base_time: '1100' } };
}
function forecast(mode = 'ultra', wind = 99, pop = 60) {
  return { provider: 'kma', kmaPart: mode, hourly: [{ time: '2026-12-02T11:00', temperature_2m: 20, wind_speed_10m: wind, wind_direction_10m: 270, precipitation_probability: pop }], source: { kind: mode === 'ultra' ? '4.2 초단기예보' : '4.3 단기예보', wind_is_observation: false } };
}
const ok = payload => ({ ok: true, json: async () => payload });
const failure = { ok: false, status: 502, json: async () => ({ error: 'kma_no_data' }) };
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

test('초기 요청은 bundle/예보 아닌 actual만 요청하여 먼저 적용', async () => {
  const h = harness(); await h.context.loadArcheryRangeWeather();
  assert.equal(h.calls.length, 1); assert.equal(new URLSearchParams(h.calls[0].url.split('?')[1]).get('kmaMode'), 'actual');
  assert.equal(h.element('weatherWindDirection').textContent, '동 (90°)에서 불어옴');
  assert.equal(h.element('windY').value, '-3.00'); assert.equal(h.element('airDensity').value, '1.225');
});
test('새로고침 click wrapper와 이벤트 객체 입력은 actual을 보장', async () => {
  assert(ui.includes("refreshButton?.addEventListener('click', () => loadArcheryRangeWeather('actual'))"));
  const h = harness(); await h.context.loadArcheryRangeWeather({ type: 'click' });
  assert(h.calls[0].url.includes('kmaMode=actual')); assert(!h.calls[0].url.includes('object'));
});
test('개인 키 실제 POST 본문에 actual 모드를 전달하고 URL에 키 미포함', async () => {
  const h = harness(); h.services.setPersonalKmaKey('test-private-key-only'); await h.context.loadArcheryRangeWeather();
  assert.equal(h.calls[0].url, '/api/weather'); const body = JSON.parse(h.calls[0].options.body);
  assert.equal(body.kmaMode, 'actual'); assert.equal(body.kmaApiKey, 'test-private-key-only');
  assert(!JSON.stringify(h.services.readCache(h.range(), 'kma')).includes('test-private-key-only'));
});
test('예약 조회 대기 및 실패 중 이전 표시·바람 입력·출처 보존', async () => {
  const h = harness(); await h.context.loadArcheryRangeWeather();
  const before = ['weatherWind', 'weatherWindDirection', 'weatherStatus', 'weatherSource'].map(id => h.element(id).textContent);
  let resolve; h.setHandler(() => new Promise(r => { resolve = r; }));
  const pending = h.context.loadArcheryRangeWeather('actual', true);
  assert.deepEqual(['weatherWind', 'weatherWindDirection', 'weatherStatus', 'weatherSource'].map(id => h.element(id).textContent), before);
  resolve(failure); await pending;
  assert.deepEqual(['weatherWind', 'weatherWindDirection', 'weatherStatus', 'weatherSource'].map(id => h.element(id).textContent), before);
  assert(h.element('weatherUpdateNotice').textContent.includes('이전 정보 표시 중'));
  h.element('targetBearing').value = '90'; h.context.updateBallisticWindInputs(); assert.equal(h.element('windX').value, '-3.00');
});
test('예보 성공은 실제 바람·실황 출처·자료시각을 바꾸지 않음', async () => {
  const h = harness(); await h.context.loadArcheryRangeWeather(); h.setHandler(async () => ok(forecast()));
  const oldWind = h.element('windY').value; await h.context.loadArcheryRangeWeather('ultra', true);
  const cached = h.services.readCache(h.range(), 'kma');
  assert.equal(cached.current.wind_speed_10m, 3); assert.equal(cached.current.wind_direction_10m, 90);
  assert.equal(cached.source.wind_is_observation, true); assert.equal(cached.source.wind_time, '2026-12-02T11:00');
  assert(h.element('weatherSource').textContent.includes('4.1 실황')); assert.equal(h.element('windY').value, oldWind);
  assert.equal(h.element('weatherPrecipitation').textContent, '60%');
});
test('실황 실패 후 보조 예보 성공으로 실황 지연 안내를 숨기지 않음', async () => {
  const h = harness(); await h.context.loadArcheryRangeWeather(); h.setHandler(async () => failure);
  await h.context.loadArcheryRangeWeather('actual', true); h.setHandler(async () => ok(forecast()));
  await h.context.loadArcheryRangeWeather('ultra', true);
  assert(h.element('weatherUpdateNotice').textContent.includes('실황 바람 업데이트 지연'));
});
test('불완전 실황 normalize 실패는 state/cache를 오염시키지 않음', async () => {
  const h = harness(); await h.context.loadArcheryRangeWeather(); h.setHandler(async () => ok(actual({ temperature: null, speed: 12 })));
  await h.context.loadArcheryRangeWeather('actual', true);
  assert.equal(h.context.rangeWeatherRuntime.data.current.wind_speed_10m, 3);
  h.setHandler(async () => ok(forecast())); await h.context.loadArcheryRangeWeather('ultra', true);
  assert.equal(h.services.readCache(h.range(), 'kma').current.wind_speed_10m, 3);
});
test('예보 요청이 뒤에 시작해도 앞선 정상 실황 응답을 폐기하지 않음', async () => {
  const h = harness(); await h.context.loadArcheryRangeWeather(); const pending = [];
  h.setHandler(() => new Promise(resolve => pending.push(resolve)));
  const a = h.context.loadArcheryRangeWeather('actual', true), u = h.context.loadArcheryRangeWeather('ultra', true);
  pending[1](ok(forecast())); await u; pending[0](ok(actual({ speed: 7, direction: 180 }))); await a;
  assert.equal(h.services.readCache(h.range(), 'kma').current.wind_speed_10m, 7);
  assert.equal(h.element('weatherWindDirection').textContent, '남 (180°)에서 불어옴');
});
test('같은 활터·키·서비스 중복 클릭은 한 요청으로 합침', async () => {
  const h = harness(); let resolve; h.setHandler(() => new Promise(r => { resolve = r; }));
  const a = h.context.loadArcheryRangeWeather(), b = h.context.loadArcheryRangeWeather();
  assert.equal(h.calls.length, 1); resolve(ok(actual())); await Promise.all([a, b]);
});
test('KMA→Open-Meteo→KMA 복귀는 오래된 세대의 요청을 공유하지 않음', async () => {
  const h = harness(), pending = []; h.setHandler(() => new Promise(resolve => pending.push(resolve)));
  const old = h.context.loadArcheryRangeWeather(); h.services.setProvider('open-meteo'); const om = h.context.loadArcheryRangeWeather();
  h.services.setProvider('kma'); const recent = h.context.loadArcheryRangeWeather(); assert.equal(pending.length, 3);
  pending[2](ok(actual({ speed: 8 }))); await recent; pending[0](ok(actual({ speed: 1 }))); await old;
  pending[1](ok({ ...actual(), provider: 'open-meteo' })); await om;
  assert.equal(h.services.readCache(h.range(), 'kma').current.wind_speed_10m, 8);
});
test('첫 실황 실패 후에도 10분 자동 재조회 기한 유지', async () => {
  const h = harness(); h.setHandler(async () => failure); await h.context.loadArcheryRangeWeather();
  assert.equal(h.context.rangeWeatherRuntime.scheduler.state().due.actual, FIXED_NOW + 600000);
  assert(h.clock.count() > 0);
});
test('localStorage 차단에서도 메모리 이전 화면과 바람은 유지', async () => {
  const h = harness({ blockedStorage: true }); await h.context.loadArcheryRangeWeather(); h.setHandler(async () => failure);
  await h.context.loadArcheryRangeWeather('actual', true);
  assert.equal(h.element('weatherWind').textContent, '3.0m/s'); assert(h.element('weatherUpdateNotice').textContent.includes('이전 정보'));
});
test('조회 대기 중 수동으로 변경한 바람값을 덮어쓰지 않음', async () => {
  const h = harness(); await h.context.loadArcheryRangeWeather(); let resolve;
  h.setHandler(() => new Promise(r => { resolve = r; })); const request = h.context.loadArcheryRangeWeather('actual', true);
  h.element('windY').value = '5.55'; resolve(ok(actual({ speed: 9 }))); await request;
  assert.equal(h.element('windY').value, '5.55'); assert(h.element('weatherStatus').textContent.includes('수동 변경'));
});
test('무풍 0°를 북풍으로 오인하지 않고 무풍 표시', async () => {
  const h = harness(); h.setHandler(async () => ok(actual({ speed: 0, direction: 0 }))); await h.context.loadArcheryRangeWeather();
  assert(h.element('weatherWindDirection').textContent.includes('무풍')); assert.equal(Number(h.element('windY').value), 0);
});
test('30분 넘은 실황은 조회 성공 후에도 자료 경과 안내', async () => {
  const h = harness(); h.setHandler(async () => ok(actual({ time: '2026-12-02T10:00' }))); await h.context.loadArcheryRangeWeather();
  assert(h.element('weatherUpdateNotice').textContent.includes('30분 이상'));
});
test('한국시각 parser는 무offset·Z·+09:00 같은 시각을 표시', () => {
  const h = harness(); assert.equal(h.services.weatherTimeMs('2026-12-02T11:00'), Date.parse('2026-12-02T02:00Z'));
  assert.equal(h.services.formatKstTime('2026-12-02T02:00:00Z'), '2026.12.02 11:00 (한국시간)');
  assert.equal(h.services.formatKstTime('2026-12-02T11:00+09:00'), h.services.formatKstTime('2026-12-02T11:00'));
});
test('기상 풍향을 과녁방위 기준 바람 이동 성분으로 변환', () => {
  const h = harness(); h.context.renderWeatherCurrent(actual({ direction: 0 }).current, h.range(), false, {}, 'kma');
  assert.equal(h.element('windX').value, '-3.00');
  h.context.renderWeatherCurrent(actual({ direction: 180 }).current, h.range(), false, {}, 'kma'); assert.equal(h.element('windX').value, '3.00');
  h.context.renderWeatherCurrent(actual({ direction: 90 }).current, h.range(), false, {}, 'kma'); assert.equal(h.element('windY').value, '-3.00');
  h.context.renderWeatherCurrent(actual({ direction: 270 }).current, h.range(), false, {}, 'kma'); assert.equal(h.element('windY').value, '3.00');
});
test('자동 스케줄러는 동시 기한에서도 actual 우선, 서비스 직렬 처리', async () => {
  const h = harness(), c = fakeClock(), calls = [], pending = [];
  const scheduler = h.services.createKmaScheduler({ run: mode => { calls.push(mode); return new Promise(resolve => pending.push(resolve)); }, now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, random: () => 0 });
  scheduler.start('A'); c.move(600000); const first = c.fire(); assert.deepEqual(calls, ['actual']);
  assert.equal(c.count(), 0); scheduler.resume(); assert.equal(c.count(), 0);
  pending.shift()(); await first; await flush(); const second = c.fire(); assert.deepEqual(calls, ['actual', 'ultra']);
  pending.shift()(); await second; await flush(); const third = c.fire(); assert.deepEqual(calls, ['actual', 'ultra', 'village']);
  pending.shift()(); await third; scheduler.stop(); assert.equal(c.count(), 0);
});
test('stop/start 중 실행하던 callback 완료 후 타이머 부활/중복 없음', async () => {
  const h = harness(), c = fakeClock(); let resolve;
  const scheduler = h.services.createKmaScheduler({ run: () => new Promise(r => { resolve = r; }), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  scheduler.start('A'); const old = c.fire(); scheduler.stop(); assert.equal(c.count(), 0);
  scheduler.start('B'); resolve(); await old; await flush(); assert.equal(c.count(), 1);
  assert.equal(scheduler.state().context, 'B'); scheduler.stop(); assert.equal(c.count(), 0);
});
test('백그라운드/오프라인에서 멈추고 복귀 시 지난 actual 기한 우선 조회', async () => {
  const h = harness(), c = fakeClock(), calls = []; let active = false;
  const scheduler = h.services.createKmaScheduler({ run: async mode => calls.push(mode), isActive: () => active, now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  scheduler.start('A'); assert.equal(c.count(), 0); c.move(720000); active = true; scheduler.resume(); await c.fire(); await flush();
  assert.deepEqual(calls, ['actual']); scheduler.stop();
});
