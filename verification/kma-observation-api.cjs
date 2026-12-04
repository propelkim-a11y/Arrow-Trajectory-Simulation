'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/weather');
const originalFetch = global.fetch, savedKey = process.env.KMA_API_KEY;
after(() => { global.fetch = originalFetch; if (savedKey === undefined) delete process.env.KMA_API_KEY; else process.env.KMA_API_KEY = savedKey; });
function response(payload, status = 200) { return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(payload) }; }
function observation(url) {
  const params = new URL(url).searchParams;
  return { response: { header: { resultCode: '00' }, body: { items: { item: ['T1H', 'REH', 'WSD', 'VEC'].map((category, i) => ({ category, obsrValue: [18, 55, 3, 90][i], baseDate: params.get('base_date'), baseTime: params.get('base_time'), nx: Number(params.get('nx')), ny: Number(params.get('ny')) })) } } } };
}
async function invoke({ method = 'GET', mode = 'actual', key, query = {} } = {}) {
  const req = { method, url: '/api/weather', headers: method === 'POST' ? { 'content-type': 'application/json', origin: 'https://app.example', host: 'app.example' } : {} };
  const fields = { provider: 'kma', latitude: 37.57, longitude: 126.98, kmaMode: mode, ...query };
  if (method === 'POST') req.body = { ...fields, kmaApiKey: key }; else req.query = fields;
  const headers = {}; let payload;
  const res = { statusCode: 0, setHeader: (k, v) => { headers[k] = v; }, end: raw => { payload = JSON.parse(raw); } };
  await handler(req, res); return { status: res.statusCode, payload, headers };
}
test('공용 GET actual은 4.1 공식 경로 한 곳과 서버 키만 사용', async () => {
  process.env.KMA_API_KEY = 'fake-public-key'; const calls = [];
  global.fetch = async url => { calls.push(url); return response(observation(url)); };
  const result = await invoke({ query: { authKey: 'fake-query-key', kmaApiKey: 'fake-query-key' } });
  assert.equal(result.status, 200); assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0]).pathname, '/api/typ02/openApi/VilageFcstInfoService_2.0/getUltraSrtNcst');
  assert.equal(new URL(calls[0]).searchParams.get('authKey'), 'fake-public-key');
  assert.equal(result.payload.source.wind_is_observation, true); assert(result.headers['Cache-Control'].includes('no-store'));
});
test('개인 POST actual은 공용 키보다 개인 키 우선 및 응답 비노출', async () => {
  process.env.KMA_API_KEY = 'fake-public-key'; const calls = [];
  global.fetch = async url => { calls.push(url); return response(observation(url)); };
  const result = await invoke({ method: 'POST', key: 'fake-personal-key' });
  assert.equal(result.status, 200); assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0]).searchParams.get('authKey'), 'fake-personal-key');
  assert(!JSON.stringify(result).includes('fake-personal-key')); assert(!JSON.stringify(result).includes('fake-public-key'));
});
test('잘못된 명시 mode는 예보로 전환하지 않고 외부 요청 없이 거부', async () => {
  let calls = 0; global.fetch = async () => { calls++; throw Error('not expected'); };
  const result = await invoke({ mode: '[object PointerEvent]' }); assert.equal(result.status, 400);
  assert.equal(result.payload.error, 'kma_invalid_request'); assert.equal(calls, 0);
});
test('실황 인증 거부는 안전한 숫자 코드만 반환하고 예보/공용 키로 대체하지 않음', async () => {
  const calls = []; global.fetch = async url => { calls.push(url); return response({ result: { status: 32, message: 'fake-personal-key' } }, 403); };
  const result = await invoke({ method: 'POST', key: 'fake-personal-key' });
  assert.equal(result.status, 502); assert.deepEqual(result.payload, { error: 'kma_auth_error', upstreamStatus: 403, resultCode: '32' });
  assert.equal(calls.length, 1); assert(new URL(calls[0]).pathname.endsWith('/getUltraSrtNcst'));
});
test('bundle 호환 요청은 예보 실패에도 정상 실제 관측 바람 반환', async () => {
  process.env.KMA_API_KEY = 'fake-public-key'; const calls = [];
  global.fetch = async url => { calls.push(url); return new URL(url).pathname.endsWith('/getUltraSrtNcst') ? response(observation(url)) : response({ code: '403' }, 403); };
  const result = await invoke({ mode: 'bundle' }); assert.equal(result.status, 200); assert.equal(calls.length, 3);
  assert.equal(result.payload.current.wind_direction_10m, 90); assert.equal(result.payload.source.warnings.length, 2);
});
