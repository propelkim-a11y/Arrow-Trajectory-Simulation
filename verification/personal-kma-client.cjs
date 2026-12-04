// Node VM 기반 검사. 모든 키는 가짜 시험용 문자열이며 실제 외부 인증은 하지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'weather-services.js'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'ui.js'), 'utf8');
const tests = [];
function check(name, action) { action(); tests.push({ name, pass: true }); }
function createEnvironment(storage = new Map(), blocked = false) {
  const elements = new Map();
  const getElement = id => {
    if (!elements.has(id)) elements.set(id, { value: '', textContent: '', hidden: false, checked: false, events: {}, addEventListener(type, handler) { this.events[type] = handler; }, dispatchEvent() {} });
    return elements.get(id);
  };
  let handler = async () => ({ ok: true, status: 200, json: async () => ({ googleMapsApiKey: '', kmaConfigured: false }) });
  const range = { id: 'test-range', name: '시험 활터', latitude: 37.5, longitude: 127 };
  const context = {
    console, URLSearchParams, AbortController, setTimeout, clearTimeout,
    location: { protocol: 'https:', hostname: 'test.example' },
    Event: class { constructor(type) { this.type = type; } },
    localStorage: {
      getItem(key) { if (blocked) throw new Error('storage_blocked'); return storage.get(key) ?? null; },
      setItem(key, value) { if (blocked) throw new Error('storage_blocked'); storage.set(key, String(value)); },
      removeItem(key) { if (blocked) throw new Error('storage_blocked'); storage.delete(key); }
    },
    document: { getElementById: getElement }, navigator: { geolocation: null },
    fetch: (...args) => handler(...args), getSelectedArcheryRange: () => range,
    setBallisticWindVisibility() {}, saveSettings() {}, updateSelectedWeatherSummary() {},
    findNearestArcheryRange: () => null
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(source, context);
  vm.runInContext('let weatherRequestSequence = 0; let currentLocationWeatherSequence = 0; let currentWeatherData = null; let lastAppliedWeatherProvider = null; const WEATHER_API_URL = "/api/weather";', context);
  vm.runInContext(ui.slice(ui.indexOf('function getTargetBearing()'), ui.indexOf('function updateSelectedWeatherSummary()')), context);
  vm.runInContext(ui.slice(ui.indexOf('function setWeatherSourceLabel('), ui.indexOf('function populateArcheryRangeSelect()')), context);
  vm.runInContext(ui.slice(ui.indexOf('function setWeatherValue('), ui.indexOf('function setupArcheryRangeWeather()')), context);
  return { context, services: context.WeatherServices, storage, element: getElement, range, setFetch(fn) { handler = fn; } };
}
const weather = temperature => ({ provider: 'kma', source: { kind: '단기예보' }, current: { time: '2026-12-01T11:00', temperature_2m: temperature, relative_humidity_2m: 50, wind_speed_10m: 1, wind_direction_10m: 45, surface_pressure: null, precipitation_probability: 0 } });
const success = temperature => ({ ok: true, status: 200, json: async () => weather(temperature) });
const endpoint = '/api/weather?latitude=37.5&longitude=127&provider=kma&_t=1';
(async () => {
  const env = createEnvironment();
  const { services: s, context: c, element: el, storage } = env;
  check('처음에는 개인 키 없음, 공용 GET 사용', () => { assert.equal(s.getPersonalKmaKey(), ''); assert.equal(s.buildWeatherRequest(endpoint).options.method, 'GET'); });
  check('개인 키 저장 시 주변 공백 제거 및 전용 저장소 사용', () => { assert.equal(s.setPersonalKmaKey('  test-private-kma-key-A  ').persisted, true); assert.equal(s.getPersonalKmaKey(), 'test-private-kma-key-A'); assert.equal(storage.get('arrow_sim_kma_api_key'), 'test-private-kma-key-A'); });
  check('재실행 시 개인 키 복원', () => assert.equal(createEnvironment(storage).services.getPersonalKmaKey(), 'test-private-kma-key-A'));
  check('잘못된 형식은 거부하고 기존 키 보존', () => {
    for (const value of [null, ['x'], 'a b', 'a\nb', 'a\u0000b', '한글', 'x'.repeat(1025)]) assert.throws(() => s.setPersonalKmaKey(value));
    assert.equal(s.getPersonalKmaKey(), 'test-private-kma-key-A');
  });
  check('최대 1024자의 키 허용', () => { s.setPersonalKmaKey('x'.repeat(1024)); assert.equal(s.getPersonalKmaKey().length, 1024); s.setPersonalKmaKey('test-private-kma-key-A'); });
  check('개인 KMA 키는 POST 본문만 사용, URL에 넣지 않음', () => {
    const request = s.buildWeatherRequest(endpoint);
    assert.equal(request.url, '/api/weather'); assert.equal(request.options.method, 'POST');
    assert.equal(request.options.headers['Content-Type'], 'application/json');
    const body = JSON.parse(request.options.body);
    assert.equal(body.kmaApiKey, 'test-private-kma-key-A'); assert.equal(body.provider, 'kma'); assert.equal(body.latitude, '37.5');
    assert(!request.url.includes('test-private'));
  });
  check('Open-Meteo와 다른 경로에는 개인 KMA 키를 보내지 않음', () => {
    for (const url of [endpoint.replace('provider=kma', 'provider=open-meteo'), '/api/config?provider=kma', 'https://external.example/api/weather?provider=kma']) {
      const request = s.buildWeatherRequest(url); assert.equal(request.options.method, 'GET'); assert.equal(request.options.body, undefined);
    }
  });
  check('공개 HTTP와 file 주소에서는 개인 키 전송 차단', () => {
    c.location = { protocol: 'http:', hostname: 'test.example' };
    assert.throws(() => s.buildWeatherRequest(endpoint), error => error.code === 'weather_insecure_context');
    c.location = { protocol: 'file:', hostname: '' };
    assert.throws(() => s.buildWeatherRequest(endpoint));
    c.location = { protocol: 'http:', hostname: 'localhost' }; assert.equal(s.buildWeatherRequest(endpoint).options.method, 'POST');
    c.location = { protocol: 'https:', hostname: 'test.example' };
  });
  check('키 삭제와 재시작 후 복원 안 됨, 공용 GET으로 복귀', () => {
    const revision = s.getCredentialRevision(); s.setPersonalKmaKey('');
    assert(s.getCredentialRevision() > revision); assert(!storage.has('arrow_sim_kma_api_key'));
    assert.equal(createEnvironment(storage).services.getPersonalKmaKey(), ''); assert.equal(s.buildWeatherRequest(endpoint).options.method, 'GET');
  });
  check('브라우저 저장 차단에도 이번 실행의 키는 유지하고 실패 여부 반환', () => {
    const restricted = createEnvironment(new Map(), true).services;
    assert.equal(restricted.setPersonalKmaKey('test-session-only').persisted, false); assert.equal(restricted.getPersonalKmaKey(), 'test-session-only');
    assert.equal(restricted.setPersonalKmaKey('').persisted, false); assert.equal(restricted.getPersonalKmaKey(), '');
  });
  s.setProvider('kma'); s.setPersonalKmaKey('test-private-kma-key-A');
  c.setupPersonalKmaKeyControls();
  check('개인 키 입력 복원 및 키 우선 안내', () => {
    assert.equal(el('kmaApiKeyInput').value, 'test-private-kma-key-A'); c.updateWeatherProviderHelp();
    assert.equal(el('kmaPersonalKeyPanel').hidden, false); assert(el('weatherProviderHelp').textContent.includes('개인 키를 우선'));
    assert(!el('kmaKeyStatus').textContent.includes('test-private'));
  });
  check('입력 중인 미저장 키는 사용하지 않음', () => { el('kmaApiKeyInput').value = 'test-draft-key'; assert.equal(s.getPersonalKmaKey(), 'test-private-kma-key-A'); });
  const requests = [];
  env.setFetch(async (url, options) => { requests.push({ url, options }); return success(17); });
  el('kmaApiKeyInput').value = 'test-private-kma-key-B'; el('saveKmaApiKeyBtn').events.click();
  await new Promise(resolve => setImmediate(resolve));
  check('저장·적용 버튼은 새 개인 키로 선택한 활터를 조회', () => {
    assert.equal(s.getPersonalKmaKey(), 'test-private-kma-key-B'); assert.equal(requests.length, 1);
    assert.equal(JSON.parse(requests[0].options.body).kmaApiKey, 'test-private-kma-key-B');
    assert.equal(requests[0].options.cache, 'no-store'); assert.equal(requests[0].options.mode, 'same-origin');
    assert(el('weatherStatus').textContent.includes('17.0°C')); assert(el('kmaKeyStatus').textContent.includes('브라우저에 저장'));
  });
  check('날씨 캐시와 공개 설정에 개인 키가 포함되지 않음', () => {
    assert(!storage.get('arrow_sim_weather_kma_test-range').includes('test-private'));
    assert(!JSON.stringify(s.getConfig()).includes('test-private'));
  });
  el('clearKmaApiKeyBtn').events.click(); await new Promise(resolve => setImmediate(resolve));
  check('삭제·공용 키 버튼은 저장 키 제거 후 공용 GET 사용', () => {
    assert.equal(el('kmaApiKeyInput').value, ''); assert(!storage.has('arrow_sim_kma_api_key'));
    assert.equal(requests.at(-1).options.method, 'GET'); assert.equal(requests.at(-1).options.body, undefined);
  });
  const countBeforeEmpty = requests.length;
  el('saveKmaApiKeyBtn').events.click();
  check('빈 입력 저장은 조회 없이 안내', () => { assert.equal(requests.length, countBeforeEmpty); assert(el('kmaKeyStatus').textContent.includes('입력하세요')); });
  s.setPersonalKmaKey('test-private-kma-key-A');
  let geolocationCallback;
  c.navigator.geolocation = { getCurrentPosition(callback) { geolocationCallback = callback; } };
  await c.loadCurrentLocationWeather(); await geolocationCallback({ coords: { latitude: 37.51, longitude: 127.01 } });
  check('현재 위치 조회도 개인 키와 현재 위치 좌표를 사용', () => {
    const request = requests.at(-1); assert.equal(request.options.method, 'POST');
    const body = JSON.parse(request.options.body); assert.equal(body.latitude, '37.51'); assert.equal(body.kmaApiKey, 'test-private-kma-key-A');
    assert.equal(el('currentWeatherTemperature').textContent, '17.0℃');
  });
  await c.loadCurrentLocationWeather();
  const beforeGeoChange = requests.length; s.setPersonalKmaKey('test-private-kma-key-B');
  await geolocationCallback({ coords: { latitude: 37.5, longitude: 127 } });
  check('위치 권한 대기 중 키가 바뀌면 이전 요청 차단', () => assert.equal(requests.length, beforeGeoChange));
  const pending = [];
  env.setFetch((url, options) => new Promise(resolve => pending.push({ resolve, url, options })));
  const oldRequest = c.loadArcheryRangeWeather(); s.setPersonalKmaKey('test-private-kma-key-C');
  const newRequest = c.loadArcheryRangeWeather(); pending[1].resolve(success(30)); await newRequest;
  pending[0].resolve(success(-9)); await oldRequest;
  check('키 변경 전 늦은 활터 응답은 화면과 캐시에 반영하지 않음', () => {
    assert(el('weatherStatus').textContent.includes('30.0°C')); assert.equal(s.readCache(env.range, 'kma').current.temperature_2m, 30);
  });
  const oldLocation = c.loadCurrentLocationWeather(); await oldLocation;
  const locationPromise = geolocationCallback({ coords: { latitude: 37.5, longitude: 127 } });
  s.setPersonalKmaKey('test-private-kma-key-D'); pending.at(-1).resolve(success(-30)); await locationPromise;
  check('키 변경 전 늦은 현재 위치 응답도 반영하지 않음', () => assert.equal(el('currentWeatherTemperature').textContent, '17.0℃'));
  let errorCalls = 0;
  env.setFetch(async () => { errorCalls++; return { ok: false, status: 502, json: async () => ({ error: 'kma_auth_error' }) }; });
  await c.loadArcheryRangeWeather();
  check('개인 키 인증 실패는 재시도나 공용 키 전환 없이 안내, 기존 캐시 유지', () => {
    assert.equal(errorCalls, 1); assert.equal(s.getPersonalKmaKey(), 'test-private-kma-key-D');
    assert(el('weatherUpdateNotice').textContent.includes('인증키')); assert(el('weatherStatus').textContent.includes('30.0°C'));
  });
  errorCalls = 0;
  env.setFetch(async () => { errorCalls++; s.setPersonalKmaKey('test-private-kma-key-E'); return { ok: false, status: 502, json: async () => ({ error: 'kma_timeout' }) }; });
  await assert.rejects(c.fetchWeatherWithRetry(endpoint));
  check('키 변경 후 이전 키로 브라우저 추가 호출하지 않음', () => assert.equal(errorCalls, 1));
  env.setFetch(async () => ({ ok: true, json: async () => ({ googleMapsApiKey: 'public-map-key', kmaConfigured: true, kmaApiKey: 'should-not-store' }) }));
  await s.loadConfig();
  check('공개 설정 응답의 예상 밖 키 필드는 저장하지 않음', () => assert(!JSON.stringify(s.getConfig()).includes('should-not-store')));
  check('Open-Meteo 선택 시 개인 키 입력 패널 숨김', () => { s.setProvider('open-meteo'); c.updateWeatherProviderHelp(); assert.equal(el('kmaPersonalKeyPanel').hidden, true); });
  const blocked = createEnvironment(new Map(), true); blocked.services.setProvider('kma'); blocked.context.setupPersonalKmaKeyControls();
  blocked.setFetch(async () => success(10)); blocked.element('kmaApiKeyInput').value = 'test-session-key'; blocked.element('saveKmaApiKeyBtn').events.click();
  check('저장 실패는 세션 사용 안내, 삭제 실패는 사이트 데이터 확인 안내', () => {
    assert(blocked.element('kmaKeyStatus').textContent.includes('이번 실행'));
    blocked.element('clearKmaApiKeyBtn').events.click(); assert(blocked.element('kmaKeyStatus').textContent.includes('사이트 데이터'));
  });
  check('HTML은 암호 입력·자동완성 차단·로컬 보관 주의문과 버튼을 제공', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert(/type="password" id="kmaApiKeyInput"/.test(html)); assert(html.includes('aria-describedby="kmaKeyHelp kmaKeyStatus"'));
    assert(html.includes('브라우저 저장은 암호화 보관이 아니며')); assert(html.includes('id="clearKmaApiKeyBtn"'));
  });
  const backupContext = {
    window: {}, localStorage: env.context.localStorage, document: { getElementById: el },
    getSelectedArcheryRange: () => env.range, BACKGROUND_VIEWS: [], currentView: 'top', selectedBackgroundView: 'top',
    googleSatelliteMapState: { manualPositions: null }, topSatelliteMapState: { rotationOffset: 0, editMode: false, sourceCamera: null },
    defaultBackgroundSettings: { opacity: 0.55, scale: 1 }, ARCHERY_RANGES: [env.range], getRangeProfileStorageKey: id => `profile_${id}`
  };
  vm.createContext(backupContext);
  vm.runInContext(ui.slice(ui.indexOf('function captureCurrentRangeProfile()'), ui.indexOf('function saveCurrentRangeProfile()')), backupContext);
  vm.runInContext(ui.slice(ui.indexOf('function collectAllRangeProfilesForBackup()'), ui.indexOf('function downloadJsonFile(')), backupContext);
  storage.set('profile_test-range', JSON.stringify(backupContext.captureCurrentRangeProfile()));
  check('실제 프로필 캡처 및 전체 백업 함수에 개인 키 미포함', () => {
    assert(!JSON.stringify(backupContext.captureCurrentRangeProfile()).includes('test-private'));
    assert(!JSON.stringify(backupContext.collectAllRangeProfilesForBackup()).includes('test-private'));
    assert(!ui.slice(ui.indexOf('const INPUT_IDS = ['), ui.indexOf('];', ui.indexOf('const INPUT_IDS = ['))).includes('kmaApiKeyInput'));
  });
  check('PWA는 POST와 날씨 API를 정적 캐시에 넣지 않음', () => {
    const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8'); assert(sw.includes("if (event.request.method !== 'GET') return;"));
    assert(sw.includes("['/api/weather', '/api/config'].includes(requestUrl.pathname)"));
  });
  const report = { version: '5.56', pass: true, mode: 'Node VM + fake credentials', tests, limitations: ['실제 기상청 인증키 미사용', '브라우저 UI·실기기 미검사'] };
  fs.writeFileSync(path.join(root, 'verification/personal-kma-client-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ pass: true, count: tests.length, tests: tests.map(test => test.name) }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
