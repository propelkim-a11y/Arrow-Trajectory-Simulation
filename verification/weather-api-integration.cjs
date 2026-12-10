const http = require('http'), fs = require('fs'), assert = require('assert');
const root = require('node:path').resolve(__dirname, '..');
const weather = require(root + '/api/weather');
const config = require(root + '/api/config');
const nativeFetch = global.fetch;
const savedKma = process.env.KMA_API_KEY, savedMaps = process.env.GOOGLE_MAPS_API_KEY;
const testSecret = 'test-server-only-secret-never-public';
let upstreamMode = 'open', calls = [];
const checks = [];
function upstream(url) {
  const parsed = new URL(url);
  calls.push(parsed);
  if (parsed.hostname === 'api.open-meteo.com') {
    assert.equal(parsed.searchParams.get('wind_speed_unit'), 'ms');
    assert.equal(parsed.searchParams.get('temperature_unit'), 'celsius');
    assert(parsed.searchParams.has('_t'));
    return new Response(JSON.stringify({ current: { time: '2026-12-01T11:00', temperature_2m: 12, relative_humidity_2m: 60, wind_speed_10m: 3, wind_direction_10m: 270, surface_pressure: 1008 }, hourly: { time: ['2026-12-01T11:00'], precipitation_probability: [30] } }));
  }
  assert.equal(parsed.hostname, 'apihub.kma.go.kr');
  assert.equal(parsed.searchParams.get('authKey'), testSecret);
  assert.equal(parsed.searchParams.get('dataType'), 'JSON');
  if (upstreamMode === 'auth') return new Response(JSON.stringify({ response: { header: { resultCode: '30', resultMsg: 'invalid ' + testSecret } } }));
  if (upstreamMode === 'invalid') return new Response('upstream failure ' + testSecret, { status: 500 });
  const hour = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 13);
  const date = hour.slice(0, 10).replaceAll('-', ''), time = hour.slice(11) + '00';
  const item = Object.entries({ TMP: '11', REH: '55', WSD: '2.5', VEC: '180', POP: '40' }).map(([category, fcstValue]) => ({ category, fcstValue, fcstDate: date, fcstTime: time, nx: Number(parsed.searchParams.get('nx')), ny: Number(parsed.searchParams.get('ny')), baseDate: parsed.searchParams.get('base_date'), baseTime: parsed.searchParams.get('base_time') }));
  return new Response(JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item } } } }));
}
global.fetch = async (url) => upstream(url);
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  req.query = Object.fromEntries(url.searchParams);
  Promise.resolve(url.pathname === '/api/config' ? config(req, res) : weather(req, res)).catch(() => { res.statusCode = 500; res.end('internal_test_failure'); });
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(route, options) {
    const response = await nativeFetch(base + route, options);
    const text = await response.text();
    assert(!text.includes(testSecret), 'KMA secret must never appear in HTTP response');
    assert(response.headers.get('cache-control').includes('no-store'));
    return { status: response.status, body: JSON.parse(text) };
  }
  async function test(name, fn) { await fn(); checks.push({ name, pass: true }); }
  delete process.env.KMA_API_KEY;
  delete process.env.GOOGLE_MAPS_API_KEY;
  await test('키 미설정 상태 공개', async () => { const result = await request('/api/config'); assert.equal(result.status, 200); assert.equal(result.body.kmaConfigured, false); assert.equal(result.body.googleMapsApiKey, ''); });
  await test('기상청 키 미설정은 외부 요청 없이 503', async () => { calls = []; const result = await request('/api/weather?provider=kma&latitude=37.57&longitude=126.98'); assert.equal(result.status, 503); assert.equal(result.body.error, 'kma_not_configured'); assert.equal(calls.length, 0); });
  await test('알 수 없는 출처 거부', async () => { assert.equal((await request('/api/weather?provider=other&latitude=37&longitude=127')).status, 400); });
  await test('빈 좌표와 범위 밖 좌표 거부', async () => { for (const route of ['/api/weather?longitude=127', '/api/weather?latitude=&longitude=127', '/api/weather?latitude=91&longitude=127']) assert.equal((await request(route)).status, 400); });
  await test('JSON 없는 날씨 POST와 설정 API POST 거부', async () => { assert.equal((await request('/api/weather', { method: 'POST' })).status, 415); assert.equal((await request('/api/config', { method: 'POST' })).status, 405); });
  await test('기존 기본 Open-Meteo 호환', async () => { calls = []; const result = await request('/api/weather?latitude=37.57&longitude=126.98'); assert.equal(result.status, 200); assert.equal(result.body.provider, 'open-meteo'); assert.equal(result.body.current.wind_speed_10m, 3); assert.equal(calls.length, 1); });
  process.env.KMA_API_KEY = testSecret;
  process.env.GOOGLE_MAPS_API_KEY = 'test-public-google-maps-key';
  await test('공개 설정은 Google 키와 KMA 설정 여부만 반환', async () => { const result = await request('/api/config'); assert.equal(result.body.googleMapsApiKey, 'test-public-google-maps-key'); assert.equal(result.body.kmaConfigured, true); assert.deepEqual(Object.keys(result.body).sort(), ['googleMapsApiKey', 'kmaConfigured']); });
  await test('KMA 단기예보 변환 및 서버 환경변수만 사용', async () => { calls = []; const result = await request('/api/weather?provider=kma&latitude=37.57&longitude=126.98&authKey=untrusted-client-key'); assert.equal(result.status, 200); assert.equal(result.body.provider, 'kma'); assert.equal(result.body.current.temperature_2m, 11); assert.equal(result.body.current.surface_pressure, null); assert.equal(result.body.current.precipitation_probability, 40); assert.equal(result.body.source.is_forecast, true); assert.equal(calls.length, 1); });
  upstreamMode = 'auth';
  await test('외부 인증 오류 본문과 키 비노출', async () => { calls = []; const result = await request('/api/weather?provider=kma&latitude=37.57&longitude=126.98'); assert.equal(result.status, 502); assert.equal(result.body.error, 'kma_auth_error'); assert.equal(calls.length, 1); });
  await test('기상청 지원 격자 밖 좌표 거부', async () => { const result = await request('/api/weather?provider=kma&latitude=0&longitude=0'); assert.equal(result.status, 400); assert.equal(result.body.error, 'kma_out_of_area'); });
  upstreamMode = 'invalid';
  await test('외부 서버 실패는 안전한 오류로 반환', async () => { const result = await request('/api/weather?provider=kma&latitude=37.57&longitude=126.98'); assert.equal(result.status, 502); assert.equal(result.body.error, 'kma_upstream_error'); });
  const report = { version: '5.56', pass: true, tests: checks, liveKmaAuthentication: false, externalResponses: 'mocked; HTTP routing real' };
  fs.writeFileSync(root + '/verification/weather-api-report.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ pass: true, count: checks.length, tests: checks.map(item => item.name) }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  global.fetch = nativeFetch;
  if (savedKma === undefined) delete process.env.KMA_API_KEY; else process.env.KMA_API_KEY = savedKma;
  if (savedMaps === undefined) delete process.env.GOOGLE_MAPS_API_KEY; else process.env.GOOGLE_MAPS_API_KEY = savedMaps;
  await new Promise(resolve => server.close(resolve));
});
