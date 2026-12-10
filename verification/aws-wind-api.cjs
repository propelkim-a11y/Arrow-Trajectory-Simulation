'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/weather');
const originalFetch = global.fetch;
const originalKey = process.env.KMA_API_KEY;
after(() => { global.fetch = originalFetch; if (originalKey === undefined) delete process.env.KMA_API_KEY; else process.env.KMA_API_KEY = originalKey; });
function jsonResponse(payload, status = 200) { return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(payload) }; }
const forecast = url => {
  const params = new URL(url).searchParams;
  const item = ['T1H', 'REH', 'WSD', 'VEC'].map((category, i) => ({ category, obsrValue: [18, 55, 3, 90][i], baseDate: params.get('base_date'), baseTime: params.get('base_time'), nx: Number(params.get('nx')), ny: Number(params.get('ny')) }));
  return { response: { header: { resultCode: '00' }, body: { items: { item } } } };
};

test('actual KMA request applies GPS AWS vector IDW result', async () => {
  process.env.KMA_API_KEY = 'test-key';
  const calls = [];
  global.fetch = async url => {
    calls.push(String(url));
    if (String(url).includes('/nph-aws2_min')) return { ok: true, status: 200, text: async () => '# AWS\nTM,STN,LON,LAT,HT,WD1,WS1,TA,HM,PA\n202612081000,42,126.59737,35.93681,2,90,4,19,51,1002' };
    return jsonResponse(forecast(url));
  };
  const req = { method: 'GET', url: '/api/weather', headers: {}, query: { provider: 'kma', kmaMode: 'actual', awsWind: '1', latitude: 35.93681, longitude: 126.59737, elevation: 2 } };
  let payload;
  const res = { statusCode: 0, setHeader() {}, end: raw => { payload = JSON.parse(raw); } };
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('/nph-aws2_min'), 'AWS 1분자료를 즉시 적용해야 함');
  assert.equal(payload.current.wind_speed_10m, 4);
  assert.equal(payload.current.wind_direction_10m, 90);
  assert.equal(payload.current.time, '2026-12-08T10:00');
  assert.equal(payload.current.temperature_2m, 19);
  assert.equal(payload.source.wind_is_aws_idw, true);
  assert.equal(payload.source.aws_environment_counts.PA, 1);
  assert.deepEqual(payload.source.stations[0].stn, 42);
});
