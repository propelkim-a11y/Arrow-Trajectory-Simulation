const fs = require('fs'), vm = require('vm'), assert = require('assert');
const root = require('node:path').resolve(__dirname, '..');
const moduleSource = fs.readFileSync(root + '/weather-services.js', 'utf8');
const ui = fs.readFileSync(root + '/ui.js', 'utf8');
const results = [];
const storage = new Map();
const elements = new Map();
function element(id) {
  if (!elements.has(id)) elements.set(id, { value: '', textContent: '', hidden: false, checked: false, events: {}, addEventListener(name, fn) { this.events[name] = fn; }, dispatchEvent() {} });
  return elements.get(id);
}
let selectedRange = { id: 'seoul', name: '서울 테스트 활터', latitude: 37.57, longitude: 126.98 };
let fetchHandler = async () => ({ ok: true, json: async () => ({ googleMapsApiKey: 'test-public-map-key', kmaConfigured: false }) });
const context = {
  console, URLSearchParams, AbortController, setTimeout, clearTimeout, Event: class { constructor(type) { this.type = type; } },
  localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) },
  document: { getElementById: element }, navigator: { geolocation: null },
  fetch: (...args) => fetchHandler(...args),
  getSelectedArcheryRange: () => selectedRange,
  setBallisticWindVisibility(visible) { element('windX').hidden = !visible; element('windY').hidden = !visible; },
  saveSettings() {}, updateSelectedWeatherSummary() {},
  findNearestArcheryRange: () => null
};
context.window = context;
vm.createContext(context);
vm.runInContext(moduleSource, context);
const services = context.WeatherServices;
vm.runInContext('let weatherRequestSequence = 0; let currentLocationWeatherSequence = 0; let currentWeatherData = null; let lastAppliedWeatherProvider = null; const WEATHER_API_URL = "/api/weather";', context);
vm.runInContext(ui.slice(ui.indexOf('function getTargetBearing()'), ui.indexOf('function updateSelectedWeatherSummary()')), context);
vm.runInContext(ui.slice(ui.indexOf('function setWeatherSourceLabel('), ui.indexOf('function populateArcheryRangeSelect()')), context);
vm.runInContext(ui.slice(ui.indexOf('function setWeatherValue('), ui.indexOf('function setupArcheryRangeWeather()')), context);
vm.runInContext(ui.slice(ui.indexOf('function getGoogleMapsApiKey()'), ui.indexOf('function createMapMarkerContent(')), context);
const payload = (provider, temperature = 12, pressure = 1001) => ({ provider, source: { kind: provider === 'kma' ? '단기예보' : '현재 예보' }, current: { time: '2026-12-01T11:00', temperature_2m: temperature, relative_humidity_2m: 50, wind_speed_10m: 0, wind_direction_10m: 0, surface_pressure: pressure, precipitation_probability: null } });
function check(name, action) { action(); results.push({ name, pass: true }); }
(async () => {
  check('기본 출처 Open-Meteo', () => assert.equal(services.getProvider(), 'open-meteo'));
  check('출처 선택 저장 및 재시작 복원', () => { services.setProvider('kma'); const ctx = { window: {}, localStorage: context.localStorage }; vm.runInNewContext(moduleSource, ctx); assert.equal(ctx.window.WeatherServices.getProvider(), 'kma'); });
  check('결측값은 0으로 바꾸지 않음', () => { for (const value of [null, undefined, '', ' ']) assert.equal(services.numberOrNull(value), null); assert.equal(services.numberOrNull(0), 0); });
  check('기압 결측 시 공기밀도 계산 차단', () => { assert.equal(context.calculateAirDensity(20, 50, null), null); assert.equal(context.calculateAirDensity(20, 50, 0), null); assert(context.calculateAirDensity(20, 50, 1013.25) > 1); });
  check('강수확률 결측 유지 및 0% 보존', () => { assert.equal(services.precipitationProbability(payload('kma')), null); const p = payload('kma'); p.current.precipitation_probability = 0; assert.equal(services.precipitationProbability(p), 0); });
  check('필수 값 결측 응답 거부', () => { const p = payload('kma'); p.current.wind_speed_10m = null; assert.throws(() => services.normalize(p, 'kma')); });
  check('출처별 캐시 격리 및 기존 Open-Meteo 캐시 호환', () => {
    storage.set('arrow_sim_weather_seoul', JSON.stringify({ current: payload('open-meteo', 8).current }));
    assert.equal(services.readCache(selectedRange, 'open-meteo').current.temperature_2m, 8);
    assert.equal(services.readCache(selectedRange, 'kma'), null);
    services.writeCache(selectedRange, payload('kma', 10, null).current, { kind: '단기예보' }, 'kma');
    assert.equal(services.readCache(selectedRange, 'kma').current.temperature_2m, 10);
    assert.equal(services.readCache(selectedRange, 'open-meteo').current.temperature_2m, 8);
  });
  check('KMA 기압 미제공 시 탄도 공기밀도 입력 보존', () => {
    element('airDensity').value = '1.225';
    context.renderWeatherCurrent(payload('kma', 15, null).current, selectedRange, false, {}, 'kma');
    assert.equal(element('airDensity').value, '1.225');
    assert(element('weatherSource').textContent.includes('기압 미제공'));
    assert(element('weatherStatus').textContent.includes('입력값 유지'));
  });
  check('AWS TA·HM·PA로 실시간 공기밀도 계산 출처 표시', () => {
    const aws = payload('kma', 15, 1008);
    aws.source = { kind: 'AWS 1분자료 · 최근접 3개소 IDW', wind_is_aws_idw: true, wind_time: aws.current.time };
    element('airDensity').value = '1.225';
    context.renderWeatherCurrent(aws.current, selectedRange, false, aws.source, 'kma');
    assert.notEqual(element('airDensity').value, '1.225');
    assert(element('weatherSource').textContent.includes('AWS TA·HM·PA 실시간 계산'));
    assert(element('weatherAirDensity').textContent.includes('kg/m³'));
  });
  check('AWS IDW 사용 관측소 이름·지점번호·거리 표시', () => {
    const label = services.sourceText('kma', { kind: 'AWS 1분자료 · 최근접 3개소 IDW', wind_is_aws_idw: true, stations: [{ name: '난지', stn: 110, distance_km: 1.234 }] }, { temperature_2m: 15, relative_humidity_2m: 50, surface_pressure: 1008 });
    assert(label.includes('난지(110) 1.2km'));
  });
  check('AWS 실패 원인과 KMA fallback 표시', () => {
    const label = services.sourceText('kma', { kind: '4.1 초단기실황', aws_fallback: true, aws_error: 'aws_auth_error' }, { temperature_2m: 15, relative_humidity_2m: 50, surface_pressure: null });
    assert(label.includes('AWS 조회 실패 (인증·권한 오류)'));
    assert(label.includes('KMA 4.1 실황 fallback'));
  });
  services.setProvider('kma');
  let calls = 0;
  fetchHandler = async () => { calls++; return { ok: false, status: 503, json: async () => ({ error: 'kma_not_configured' }) }; };
  await context.loadArcheryRangeWeather();
  check('기상청 키 미설정 안내와 같은 출처의 캐시 유지', () => { assert.equal(calls, 1); assert(element('weatherUpdateNotice').textContent.includes('KMA_API_KEY')); assert(element('weatherStatus').textContent.includes('10.0°C')); });
  services.setProvider('open-meteo');
  const pending = [];
  fetchHandler = (url, options) => { pending.push({ url, options }); return new Promise(resolve => pending.at(-1).resolve = resolve); };
  const oldRequest = context.loadArcheryRangeWeather();
  services.setProvider('kma');
  const newRequest = context.loadArcheryRangeWeather();
  pending[1].resolve({ ok: true, json: async () => payload('kma', 22, null) }); await newRequest;
  pending[0].resolve({ ok: true, json: async () => payload('open-meteo', -20) }); await oldRequest;
  check('출처 변경 중 늦은 응답 차단', () => { assert(element('weatherStatus').textContent.includes('22.0°C')); assert(element('weatherSource').textContent.includes('기상청')); assert.equal(services.readCache(selectedRange, 'open-meteo').current.temperature_2m, 8); });
  check('선택 활터만 요청하고 프록시/캐시 우회 파라미터 사용', () => { assert.equal(pending.length, 2); for (const request of pending) { assert(request.url.startsWith('/api/weather?')); assert(request.url.includes('provider=')); assert(request.url.includes('_t=')); assert.equal(request.options.cache, 'no-store'); } });
  pending.length = 0;
  const firstRange = context.loadArcheryRangeWeather();
  selectedRange = { id: 'busan', name: '부산 테스트 활터', latitude: 35.17, longitude: 129.07 };
  const secondRange = context.loadArcheryRangeWeather();
  pending[1].resolve({ ok: true, json: async () => payload('kma', 23, null) }); await secondRange;
  pending[0].resolve({ ok: true, json: async () => payload('kma', -15, null) }); await firstRange;
  check('활터 변경 중 이전 활터 응답 차단', () => assert(element('weatherStatus').textContent.includes('부산 테스트 활터 · 온도 23.0°C')));
  let locationCallback;
  context.navigator.geolocation = { getCurrentPosition: callback => { locationCallback = callback; } };
  fetchHandler = async () => ({ ok: true, json: async () => payload('kma', 24, null) });
  await context.loadCurrentLocationWeather();
  await locationCallback({ coords: { latitude: 37.5, longitude: 127 } });
  check('현재 위치에도 선택 출처 적용, 결측 강수확률은 - 표시', () => { assert(element('currentLocationWeatherSource').textContent.includes('기상청')); assert.equal(element('currentWeatherTemperature').textContent, '24.0℃'); assert.equal(element('currentWeatherPrecipitation').textContent, '-'); });
  services.setProvider('open-meteo');
  await context.loadCurrentLocationWeather();
  services.setProvider('kma');
  await locationCallback({ coords: { latitude: 37.5, longitude: 127 } });
  check('위치 권한 응답 대기 중 출처 변경도 차단', () => assert.equal(element('currentWeatherTemperature').textContent, '24.0℃'));
  fetchHandler = async () => ({ ok: true, json: async () => ({ googleMapsApiKey: 'test-public-map-key', kmaConfigured: true }) });
  await services.loadConfig();
  check('Vercel 공용 지도 키 적용 및 개인 입력 우선', () => { assert.equal(context.getGoogleMapsApiKey(), 'test-public-map-key'); element('googleMapsApiKeyInput').value = 'personal-test-key'; assert.equal(context.getGoogleMapsApiKey(), 'personal-test-key'); });
  let configCalls = 0;
  const retryContext = { window: {}, localStorage: context.localStorage, AbortController, setTimeout, clearTimeout, fetch: async () => { configCalls++; return configCalls === 1 ? { ok: false } : { ok: true, json: async () => ({ googleMapsApiKey: 'retried-map-key', kmaConfigured: true }) }; } };
  vm.runInNewContext(moduleSource, retryContext);
  await retryContext.window.WeatherServices.loadConfig();
  await retryContext.window.WeatherServices.loadConfig();
  check('설정 조회 일시 실패 후 재시도', () => { assert.equal(configCalls, 2); assert.equal(retryContext.window.WeatherServices.getConfig().googleMapsApiKey, 'retried-map-key'); });
  selectedRange = { id: 'fresh-range', name: '새 테스트 활터', latitude: 37.5, longitude: 127 };
  services.setProvider('open-meteo');
  fetchHandler = async () => ({ ok: true, json: async () => payload('open-meteo', 18) });
  await context.loadArcheryRangeWeather();
  element('windX').value = '-2'; element('windY').value = '1.2';
  services.setProvider('kma');
  fetchHandler = async () => ({ ok: false, status: 503, json: async () => ({ error: 'kma_not_configured' }) });
  await context.loadArcheryRangeWeather();
  check('새 출처 실패 시 기존 탄도값 유지와 출처 안내, 풍속 입력은 보임', () => { assert.equal(element('windX').value, '-2'); assert.equal(element('windY').value, '1.2'); assert.equal(element('windX').hidden, false); assert(element('weatherUpdateNotice').textContent.includes('Open-Meteo')); assert(element('weatherUpdateNotice').textContent.includes('새 자료 미적용')); });
  services.setProvider('open-meteo');
  let resolveSlow;
  fetchHandler = () => new Promise(resolve => { resolveSlow = resolve; });
  const slowRequest = context.loadArcheryRangeWeather();
  element('windX').value = '4.4'; element('windY').value = '5.5'; element('airDensity').value = '1.111';
  const newer = payload('open-meteo', 20); newer.current.wind_speed_10m = 3; newer.current.wind_direction_10m = 90;
  resolveSlow({ ok: true, json: async () => newer }); await slowRequest;
  check('요청 대기 중 수동 변경한 바람·공기밀도 보존', () => { assert.equal(element('windX').value, '4.4'); assert.equal(element('windY').value, '5.5'); assert.equal(element('airDensity').value, '1.111'); assert(element('weatherStatus').textContent.includes('수동 변경한 탄도 입력값 유지')); });
  const report = { version: '5.56', pass: true, tests: results, errors: [] };
  fs.writeFileSync(root + '/verification/weather-client-report.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ pass: true, count: results.length, tests: results.map(item => item.name) }, null, 2));
})().catch(error => { console.error(error); process.exit(1); });
