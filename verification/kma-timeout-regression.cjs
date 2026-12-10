'use strict';
// 실제 소스를 VM에 로드하되 시간만 20배 빠르게 흘려 긴 예산·브라우저 재시도를 검사한다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');
const root = path.resolve(__dirname, '..');
const SCALE = 20;
const epoch = Date.now(), realStart = performance.now();
class ScaledDate extends Date {
  constructor(...args) { super(...(args.length ? args : [ScaledDate.now()])); }
  static now() { return epoch + (performance.now() - realStart) * SCALE; }
  static [Symbol.hasInstance](value) { return Object.prototype.toString.call(value) === '[object Date]'; }
}
const timers = new Set();
function scaledTimer(fn, delay) {
  const id = setTimeout(() => { timers.delete(id); fn(); }, delay / SCALE);
  timers.add(id); return id;
}
function clearScaledTimer(id) { timers.delete(id); clearTimeout(id); }
const NOW = new Date('2026-12-01T10:35:00+09:00');
const payload = { response: { header: { resultCode: '00' }, body: { items: { item: Object.entries({ TMP: '12', REH: '55', WSD: '2.5', VEC: '180', POP: '30' }).map(([category, fcstValue]) => ({ category, fcstValue, fcstDate: '20261201', fcstTime: '1100', nx: 60, ny: 127, baseDate: '20261201', baseTime: '0800' })) } } } };
const kmaContext = { module: { exports: {} }, process, URLSearchParams, AbortController, Date: ScaledDate, setTimeout: scaledTimer, clearTimeout: clearScaledTimer };
vm.createContext(kmaContext);
vm.runInContext(fs.readFileSync(path.join(root, 'server/weather/kma.js'), 'utf8'), kmaContext);
const kma = kmaContext.module.exports;
const options = fetchImpl => ({ latitude: 37.5665, longitude: 126.978, apiKey: 'synthetic-timeout-key', now: NOW, fetchImpl });
const response = () => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) });
const wait = virtualMs => new Promise(resolve => scaledTimer(resolve, virtualMs));
const tests = [];
async function test(name, fn) { await fn(); tests.push({ name, pass: true }); }
const uiSource = fs.readFileSync(path.join(root, 'ui.js'), 'utf8');
function clientEnvironment(fetchImpl) {
  const timeouts = [];
  let handler = fetchImpl;
  const storage = new Map();
  const context = {
    AbortController, URLSearchParams,
    location: { protocol: 'https:', hostname: 'example.test' },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    setTimeout(fn, ms) { timeouts.push(ms); return scaledTimer(fn, ms); }, clearTimeout: clearScaledTimer,
    fetch: (...args) => handler(...args)
  };
  context.window = context; vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'weather-services.js'), 'utf8'), context);
  vm.runInContext(uiSource.slice(uiSource.indexOf('function weatherErrorMessage('), uiSource.indexOf('function updateWeatherProviderHelp(')), context);
  context.WeatherServices.setPersonalKmaKey('synthetic-timeout-key');
  return { context, timeouts, setFetch: fn => { handler = fn; } };
}
const endpoint = '/api/weather?latitude=37.5665&longitude=126.978&provider=kma&_t=1';
let server;
(async () => {
  await test('서버10초·총22초·Vercel30초 예산 정렬', async () => {
    assert.equal(kma.ATTEMPT_TIMEOUT_MS, 10000); assert.equal(kma.TOTAL_TIMEOUT_MS, 22000);
    const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
    assert(config.functions['api/weather.js'].maxDuration * 1000 > kma.TOTAL_TIMEOUT_MS);
  });
  await test('HTTP400/401/403/404/429 본문이 멈춰도 확인한 오류 유지·추가 호출 없음', async () => {
    for (const status of [400, 401, 403, 404, 429]) {
      let calls = 0;
      const signals = [];
      await assert.rejects(kma.fetchKmaWeather(options(async (_url, init) => {
        calls++; signals.push(init.signal);
        return { ok: false, status, text: () => new Promise(() => {}) };
      })), error => error.code === ([401, 403].includes(status) ? 'kma_auth_error' : 'kma_upstream_error') && error.upstreamStatus === status && error.retryable === false);
      assert.equal(calls, 1);
      assert.equal(signals[0].aborted, true);
    }
  });
  await test('첫 10초 초과 뒤 같은 발표본의 7초 정상 응답 성공, 상류2회 이내', async () => {
    const requests = []; const signals = [];
    const result = await kma.fetchKmaWeather(options(async (url, init) => {
      requests.push(new URL(url).searchParams.get('base_time')); signals.push(init.signal);
      if (requests.length === 1) return new Promise(() => {});
      await wait(7000); return response();
    }));
    assert.equal(result.current.temperature_2m, 12); assert.deepEqual(requests, ['0800', '0800']);
    assert.equal(signals[0].aborted, true); assert.equal(signals[1].aborted, false);
  });
  await test('AbortSignal 무시 상류도 최대2회 이후 안전한 시간초과로 종료', async () => {
    let calls = 0; const signals = [];
    await assert.rejects(kma.fetchKmaWeather(options(async (_url, init) => { calls++; signals.push(init.signal); return new Promise(() => {}); })), error => error.code === 'kma_timeout');
    assert.equal(calls, 2); assert(signals.every(signal => signal.aborted));
  });
  await test('브라우저 KMA는 15초 정상 응답도 25초 예산 내 완료, 개인키 POST 유지', async () => {
    let calls = 0;
    const env = clientEnvironment(async (url, options) => { calls++; assert.equal(url, '/api/weather'); assert.equal(options.method, 'POST'); await wait(15000); assert.equal(options.signal.aborted, false); return { ok: true, json: async () => ({ provider: 'kma' }) }; });
    const result = await env.context.fetchWeatherWithRetry(endpoint);
    assert.equal(result.provider, 'kma'); assert.equal(calls, 1); assert(env.timeouts.includes(25000)); assert(!env.timeouts.includes(12000));
  });
  await test('서버의 KMA 시간초과는 브라우저에서 전체 재호출하지 않음', async () => {
    let calls = 0;
    const env = clientEnvironment(async () => { calls++; return { ok: false, status: 504, json: async () => ({ error: 'kma_timeout' }) }; });
    await assert.rejects(env.context.fetchWeatherWithRetry(endpoint), error => error.code === 'kma_timeout'); assert.equal(calls, 1);
  });
  await test('KMA 일일 한도 등 502 오류도 브라우저 자동 재호출 없음', async () => {
    let calls = 0;
    const env = clientEnvironment(async () => { calls++; return { ok: false, status: 502, json: async () => ({ error: 'kma_upstream_error' }) }; });
    await assert.rejects(env.context.fetchWeatherWithRetry(endpoint)); assert.equal(calls, 1);
  });
  await test('브라우저25초 대기초과와 AbortSignal 전달을 별도 진단', async () => {
    let calls = 0, signal;
    const env = clientEnvironment(async (_url, options) => { calls++; signal = options.signal; return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); }, { once: true })); });
    await assert.rejects(env.context.fetchWeatherWithRetry(endpoint), error => error.code === 'kma_client_timeout');
    assert.equal(calls, 1); assert.equal(signal.aborted, true);
    assert(env.context.weatherErrorMessage({ code: 'kma_client_timeout' }).includes('앱 대기초과'));
  });
  await test('플랫폼 HTML504·404와 KMA JSON시간초과를 구분', async () => {
    const env = clientEnvironment();
    for (const [status, code] of [[504, 'weather_proxy_timeout'], [404, 'weather_proxy_unavailable'], [502, 'weather_proxy_error']]) {
      env.setFetch(async () => ({ ok: false, status, json: async () => { throw new Error('html body'); } }));
      await assert.rejects(env.context.fetchWeatherWithRetry(endpoint), error => error.code === code);
    }
    assert(env.context.weatherErrorMessage({ code: 'kma_timeout' }).includes('KMA 시간초과'));
    assert(env.context.weatherErrorMessage({ code: 'weather_proxy_timeout' }).includes('프록시 시간초과'));
  });
  await test('Open-Meteo는 기존12초·최대2회 정책 유지', async () => {
    let calls = 0;
    const env = clientEnvironment(async (_url, options) => {
      calls++; assert.equal(options.method, 'GET'); assert.equal(options.body, undefined);
      return calls === 1 ? { ok: false, status: 502, json: async () => ({ error: 'open_meteo_error' }) } : { ok: true, json: async () => ({ provider: 'open-meteo' }) };
    });
    const result = await env.context.fetchWeatherWithRetry(endpoint.replace('provider=kma', 'provider=open-meteo'));
    assert.equal(result.provider, 'open-meteo'); assert.equal(calls, 2); assert.equal(env.timeouts.filter(ms => ms === 12000).length, 2); assert(!env.timeouts.includes(25000));
  });
  await test('실제 HTTP 프록시는 KMA 시간초과를 504로 반환하고 키 비노출', async () => {
    let calls = 0;
    const apiContext = { module: { exports: {} }, require: () => ({ fetchKmaWeather: opts => kma.fetchKmaWeather({ ...opts, now: NOW, fetchImpl: async () => { calls++; return new Promise(() => {}); } }) }), process, URL, URLSearchParams, AbortController, Buffer, setTimeout: scaledTimer, clearTimeout: clearScaledTimer };
    vm.createContext(apiContext); vm.runInContext(fs.readFileSync(path.join(root, 'api/weather.js'), 'utf8'), apiContext);
    server = http.createServer((req, res) => apiContext.module.exports(req, res));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const result = await fetch(`http://127.0.0.1:${server.address().port}/api/weather`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'kma', latitude: 37.5665, longitude: 126.978, kmaApiKey: 'synthetic-timeout-key' }) });
    const text = await result.text(); assert.equal(result.status, 504); assert.deepEqual(JSON.parse(text), { error: 'kma_timeout' });
    assert(!text.includes('synthetic')); assert(result.headers.get('cache-control').includes('no-store')); assert.equal(calls, 2);
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); server = null;
  });
  const report = { version: '5.56', pass: true, tests, mode: 'actual source + 20x scaled timers; local HTTP real', liveKmaAuthentication: false };
  fs.writeFileSync(path.join(__dirname, 'kma-timeout-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  for (const id of timers) clearTimeout(id);
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
