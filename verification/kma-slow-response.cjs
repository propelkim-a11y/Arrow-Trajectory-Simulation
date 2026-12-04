'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fetchKmaWeather, ATTEMPT_TIMEOUT_MS, TOTAL_TIMEOUT_MS } = require('../server/weather/kma');
const now = new Date('2026-12-01T10:35:00+09:00');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const payload = { response: { header: { resultCode: '00' }, body: { items: { item: Object.entries({ TMP: '12', REH: '55', WSD: '2.5', VEC: '180', POP: '30' }).map(([category, fcstValue]) => ({ category, fcstValue, fcstDate: '20261201', fcstTime: '1100', nx: 60, ny: 127, baseDate: '20261201', baseTime: '0800' })) } } } };
(async () => {
  assert.equal(ATTEMPT_TIMEOUT_MS, 10000); assert.equal(TOTAL_TIMEOUT_MS, 22000);
  const tests = await Promise.all(['slow_headers', 'slow_body'].map(async mode => {
    let calls = 0;
    let signal;
    const started = performance.now();
    const result = await fetchKmaWeather({ latitude: 37.5665, longitude: 126.978, apiKey: 'fake-delay-test-key', now, fetchImpl: async (_url, options) => {
      calls++; signal = options.signal;
      if (mode === 'slow_headers') await wait(5000);
      else await wait(2000);
      return { ok: true, status: 200, text: async () => { if (mode === 'slow_body') await wait(3000); return JSON.stringify(payload); } };
    } });
    const elapsedMs = Math.round(performance.now() - started);
    assert.equal(calls, 1); assert.equal(signal.aborted, false); assert.equal(result.current.temperature_2m, 12); assert(elapsedMs >= 4900 && elapsedMs < ATTEMPT_TIMEOUT_MS);
    return { name: mode === 'slow_headers' ? '5초 뒤 정상 헤더가 도착해도 성공' : '헤더 2초+본문 3초 정상 응답 성공', pass: true, calls, elapsedMs };
  }));
  const report = { version: '5.56', pass: true, tests, externalResponses: 'mocked; real 5-second timers', liveKmaAuthentication: false };
  fs.writeFileSync(path.join(__dirname, 'kma-slow-response-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
