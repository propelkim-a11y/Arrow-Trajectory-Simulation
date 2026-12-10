'use strict';

// Run: node --test verification/kma-unit.cjs (from project root). No network/key required.
const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect } = require('node:util');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const modulePath = path.resolve(__dirname, '../server/weather/kma.js');
const {
  fetchKmaWeather, latLonToGrid, getKmaBaseTime, previousKmaBaseTime,
  parseForecastTime, parseKmaNumber, parseKmaWeather, KmaWeatherError,
  KMA_ENDPOINT, TOTAL_TIMEOUT_MS, ATTEMPT_TIMEOUT_MS
} = require(modulePath);
const NOW = new Date('2026-12-01T10:35:00+09:00');
const GRID = { nx: 60, ny: 127 };
const BASE = { base_date: '20261201', base_time: '0800' };
const SECRET = 'mock-secret+/=&not-real';
const defaults = { TMP: '7.5', REH: '65', WSD: '2.3', VEC: '270', POP: '20' };
function rows(time = '1100', overrides = {}, date = '20261201', meta = {}) {
  return Object.entries({ ...defaults, ...overrides }).filter(([, value]) => value !== undefined).map(([category, fcstValue]) => ({
    category, fcstDate: date, fcstTime: time, fcstValue, ...GRID,
    baseDate: BASE.base_date, baseTime: BASE.base_time, ...meta
  }));
}
function payload(items = rows(), resultCode = '00') {
  return { response: { header: { resultCode, resultMsg: 'NORMAL_SERVICE' }, body: { items: { item: items }, totalCount: items.length } } };
}
function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => typeof body === 'string' ? body : JSON.stringify(body) };
}
function options(fetchImpl, extra = {}) {
  return { latitude: 37.5665, longitude: 126.9780, apiKey: SECRET, now: NOW, fetchImpl, ...extra };
}
function parse(body, extra = {}) { return parseKmaWeather(body, { now: NOW, grid: GRID, base: BASE, ...extra }); }
function errorCode(code) {
  return error => {
    assert(error instanceof KmaWeatherError);
    assert.equal(error.code, code);
    assert(Number.isInteger(error.status));
    return true;
  };
}
function assertNoSecret(value) {
  const text = inspect(value, { depth: 20 }) + JSON.stringify(value) + String(value && value.stack);
  assert(!text.includes(SECRET));
  assert(!text.includes(encodeURIComponent(SECRET)));
  assert(!text.includes('authKey='));
}

test('official Lambert reference point and guide example', () => {
  assert.deepEqual(latLonToGrid(38, 126), { nx: 43, ny: 136 });
  assert.deepEqual(latLonToGrid(37.488201, 126.929810), { nx: 59, ny: 125 });
  assert.deepEqual(latLonToGrid(37.5665, 126.9780), GRID);
  assert.deepEqual(latLonToGrid('37.5665', '126.9780'), GRID);
});

test('common South Korea grids: Busan and Jeju', () => {
  assert.deepEqual(latLonToGrid(35.1796, 129.0756), { nx: 98, ny: 76 });
  assert.deepEqual(latLonToGrid(33.4996, 126.5312), { nx: 53, ny: 38 });
});

test('out-of-area and invalid inputs do not create a KMA request', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return response(payload()); };
  await assert.rejects(fetchKmaWeather(options(fetchImpl, { latitude: 40.7128, longitude: -74.0060 })), errorCode('kma_out_of_area'));
  for (const latitude of ['', ' ', null, undefined, true, NaN, Infinity, '37abc', 91]) {
    await assert.rejects(fetchKmaWeather(options(fetchImpl, { latitude })), errorCode('kma_invalid_request'));
  }
  assert.equal(calls, 0);
});

test('all daily base slots switch exactly after 20-minute grace', () => {
  for (const hour of [2, 5, 8, 11, 14, 17, 20, 23]) {
    const date = `2026-12-01T${String(hour).padStart(2, '0')}:20:00+09:00`;
    const base = getKmaBaseTime(new Date(date));
    assert.deepEqual(base, { base_date: '20261201', base_time: `${String(hour).padStart(2, '0')}00` });
    assert.deepEqual(getKmaBaseTime(new Date(new Date(date).getTime() - 1)), previousKmaBaseTime(base));
  }
});

test('KST day/month/year rollover and leap day', () => {
  assert.deepEqual(getKmaBaseTime(new Date('2027-01-01T00:05:00+09:00')), { base_date: '20261231', base_time: '2300' });
  assert.deepEqual(getKmaBaseTime(new Date('2026-12-01T02:19:59+09:00')), { base_date: '20261130', base_time: '2300' });
  assert.deepEqual(getKmaBaseTime(new Date('2024-03-01T02:19:00+09:00')), { base_date: '20240229', base_time: '2300' });
  assert.deepEqual(previousKmaBaseTime({ base_date: '20270101', base_time: '0200' }), { base_date: '20261231', base_time: '2300' });
});

test('KST base time is independent of process TZ', () => {
  const source = `console.log(JSON.stringify(require(${JSON.stringify(modulePath)}).getKmaBaseTime(new Date('2026-11-30T17:19:59Z'))));`;
  for (const TZ of ['UTC', 'America/Los_Angeles', 'Asia/Seoul']) {
    const result = execFileSync(process.execPath, ['-e', source], { env: { ...process.env, TZ }, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(result), { base_date: '20261130', base_time: '2300' });
  }
});

test('invalid Date and invalid forecast date/time rejected', () => {
  assert.throws(() => getKmaBaseTime(new Date('bad')), errorCode('kma_invalid_request'));
  assert.throws(() => previousKmaBaseTime({ base_date: 'bad', base_time: '0800' }), errorCode('kma_invalid_request'));
  for (const [date, time] of [['20260230', '1000'], ['20261201', '2400'], ['20261201', '1060'], ['20261301', '1000'], ['2026121', '1000'], ['20261201', '100']]) {
    assert.equal(parseForecastTime(date, time), null);
  }
  assert.equal(parseForecastTime('20261201', '0000').time, '2026-12-01T00:00');
});

test('missing values and sentinel values never coerce into calm wind', () => {
  for (const value of ['', ' ', null, undefined, true, false, [], {}, 'NaN', 'Infinity', '-999', '-999.9', '999', '900', '-900', '-99', '2m/s']) {
    assert.equal(parseKmaNumber(value, 'WSD'), null, inspect(value));
  }
  assert.equal(parseKmaNumber('0', 'WSD'), 0);
  assert.equal(parseKmaNumber(0, 'WSD'), 0);
  assert.equal(parseKmaNumber(' 2.3 ', 'WSD'), 2.3);
  assert.equal(parseKmaNumber('-5.2', 'TMP'), -5.2);
});

test('category-specific ranges are checked', () => {
  for (const [value, category] of [[101, 'REH'], [-1, 'REH'], [101, 'POP'], [-1, 'POP'], [-0.1, 'WSD'], [151, 'WSD'], [361, 'VEC'], [-1, 'VEC'], [-91, 'TMP'], [61, 'TMP'], [20, 'SKY']]) {
    assert.equal(parseKmaNumber(value, category), null);
  }
  assert.equal(parseKmaNumber(360, 'VEC'), 360);
  assert.equal(parseKmaNumber(0, 'REH'), 0);
  assert.equal(parseKmaNumber(100, 'POP'), 100);
});

test('emitted contract includes same-hour metrics, no pressure, model attribution', () => {
  const actual = parse(payload());
  assert.deepEqual(actual.current, {
    time: '2026-12-01T11:00', temperature_2m: 7.5, relative_humidity_2m: 65,
    wind_speed_10m: 2.3, wind_direction_10m: 270, surface_pressure: null, precipitation_probability: 20
  });
  assert.equal(actual.provider, 'kma');
  assert.equal(actual.source.id, 'kma');
  assert.equal(actual.source.name, '기상청 API허브');
  assert.equal(actual.source.kind, '단기예보');
  assert.equal(actual.source.attribution, '기상청');
  assert.equal(actual.source.is_forecast, true);
  assert.equal(actual.source.pressure_available, false);
  assert.deepEqual(actual.source.grid, GRID);
  assert.equal(actual.source.base_time, '0800');
  assert.equal(actual.current_units.wind_speed_10m, 'm/s');
  assert.equal(actual.timezone, 'Asia/Seoul');
  assertNoSecret(actual);
});

test('closest complete hour selected from unsorted rows, with future tie-break', () => {
  const body = payload([...rows('1200', { TMP: '12' }), ...rows('1000', { TMP: '10' }), ...rows('1100', { TMP: '11' })].reverse());
  assert.equal(parse(body).current.temperature_2m, 11);
  assert.equal(parse(body, { now: new Date('2026-12-01T10:10:00+09:00') }).current.temperature_2m, 10);
  assert.equal(parse(body, { now: new Date('2026-12-01T10:30:00+09:00') }).current.temperature_2m, 11);
});

test('midnight forecast dates compare using real KST timestamps', () => {
  const body = payload([...rows('2300', { TMP: '5' }, '20261130'), ...rows('0000', { TMP: '4' }, '20261201')]);
  const actual = parse(body, { now: new Date('2026-11-30T23:45:00+09:00') });
  assert.equal(actual.current.time, '2026-12-01T00:00');
  assert.equal(actual.current.temperature_2m, 4);
});

test('required weather categories from different hours are never mixed', () => {
  const body = payload([
    ...rows('1000', { REH: undefined }),
    ...rows('1100', { TMP: undefined })
  ]);
  assert.throws(() => parse(body), errorCode('kma_no_data'));
});

test('invalid or missing mandatory fields yield no-data, not a partial current object', () => {
  for (const category of ['TMP', 'REH', 'WSD', 'VEC']) {
    for (const value of [undefined, null, '', '-999', '900']) {
      assert.throws(() => parse(payload(rows('1100', { [category]: value }))), errorCode('kma_no_data'));
    }
  }
});

test('POP is nullable and never borrowed from another forecast hour', () => {
  for (const value of [undefined, null, '', '-999', 101]) {
    const actual = parse(payload([...rows('1100', { POP: value }), ...rows('1200', { POP: '95' })]));
    assert.equal(actual.current.precipitation_probability, null);
  }
});

test('calm wind and dry weather remain numeric zero', () => {
  const current = parse(payload(rows('1100', { TMP: '0', REH: '0', WSD: '0', VEC: '0', POP: '0' }))).current;
  for (const field of ['temperature_2m', 'relative_humidity_2m', 'wind_speed_10m', 'wind_direction_10m', 'precipitation_probability']) assert.equal(current[field], 0);
});

test('far future/stale data, wrong grid, wrong issuance and invalid timestamp are rejected', () => {
  const variants = [rows('1500'), rows('0500'), rows('1100', {}, '20261201', { nx: 61 }), rows('1100', {}, '20261201', { baseTime: '0500' }), rows('1100', {}, '20260230')];
  for (const records of variants) assert.throws(() => parse(payload(records)), errorCode('kma_no_data'));
});

test('duplicate category conflicts are rejected', () => {
  assert.throws(() => parse(payload([...rows(), ...rows('1100', { TMP: '9' }).filter(r => r.category === 'TMP')])), errorCode('kma_no_data'));
});

test('success code zero number/string accepted, unknown/missing headers rejected safely', () => {
  for (const code of [0, '0', '00']) assert.equal(parse(payload(rows(), code)).provider, 'kma');
  for (const body of [null, {}, { response: {} }, { code: SECRET, message: SECRET }, payload(rows(), SECRET)]) {
    assert.throws(() => parse(body), error => { assertNoSecret(error); return errorCode('kma_upstream_error')(error); });
  }
});

test('missing key fails without invoking fetch; default env key is used only server-side', async () => {
  let calls = 0;
  const fetchImpl = async url => { calls += 1; assert.equal(new URL(url).searchParams.get('authKey'), SECRET); return response(payload()); };
  for (const apiKey of [undefined, null, '', ' ']) {
    // Explicit undefined normally uses env; temporarily remove it for deterministic coverage.
    const old = process.env.KMA_API_KEY;
    delete process.env.KMA_API_KEY;
    try { await assert.rejects(fetchKmaWeather(options(fetchImpl, { apiKey })), errorCode('kma_not_configured')); }
    finally { if (old === undefined) delete process.env.KMA_API_KEY; else process.env.KMA_API_KEY = old; }
  }
  assert.equal(calls, 0);
  const old = process.env.KMA_API_KEY;
  process.env.KMA_API_KEY = SECRET;
  try {
    const opts = options(fetchImpl); delete opts.apiKey;
    await fetchKmaWeather(opts);
  } finally { if (old === undefined) delete process.env.KMA_API_KEY; else process.env.KMA_API_KEY = old; }
  assert.equal(calls, 1);
});

test('normal path makes exactly one HTTPS APIhub JSON request and encodes authKey', async () => {
  let calls = 0;
  const actual = await fetchKmaWeather(options(async (url, init) => {
    calls += 1;
    const parsed = new URL(url);
    assert.equal(parsed.origin + parsed.pathname, KMA_ENDPOINT);
    assert.equal(parsed.searchParams.get('authKey'), SECRET);
    assert.equal(parsed.searchParams.has('serviceKey'), false);
    assert.equal(parsed.searchParams.get('dataType'), 'JSON');
    assert.equal(parsed.searchParams.get('pageNo'), '1');
    assert.equal(parsed.searchParams.get('numOfRows'), '1000');
    assert.equal(parsed.searchParams.get('base_date'), '20261201');
    assert.equal(parsed.searchParams.get('base_time'), '0800');
    assert.equal(parsed.searchParams.get('nx'), '60');
    assert.equal(parsed.searchParams.get('ny'), '127');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.cache, 'no-store');
    assert(init.signal instanceof AbortSignal);
    return response(payload());
  }));
  assert.equal(calls, 1);
  assertNoSecret(actual);
});

test('transient HTTP 503 retries the same issuance once', async () => {
  const bases = [];
  const actual = await fetchKmaWeather(options(async url => {
    const base = new URL(url).searchParams.get('base_time'); bases.push(base);
    if (bases.length === 1) return response(`leaked ${SECRET}`, 503);
    return response(payload(rows('1100', {}, '20261201', { baseTime: base })));
  }));
  assert.deepEqual(bases, ['0800', '0800']);
  assert.equal(actual.source.base_time, '0800');
  assertNoSecret(actual);
});

test('no-data service result retries previous-day 23:00 at early KST boundary', async () => {
  const requested = [];
  const now = new Date('2026-12-01T02:21:00+09:00');
  const actual = await fetchKmaWeather(options(async url => {
    const params = new URL(url).searchParams;
    requested.push([params.get('base_date'), params.get('base_time')]);
    if (requested.length === 1) return response(payload([], '03'));
    return response(payload(rows('0300', {}, '20261201', { baseDate: '20261130', baseTime: '2300' })));
  }, { now }));
  assert.deepEqual(requested, [['20261201', '0200'], ['20261130', '2300']]);
  assert.equal(actual.current.time, '2026-12-01T03:00');
});

test('empty and incomplete data trigger only one fallback', async () => {
  for (const body of [payload([]), payload(rows('1100', { WSD: '' }))]) {
    let calls = 0;
    await assert.rejects(fetchKmaWeather(options(async () => { calls += 1; return response(body); })), errorCode('kma_no_data'));
    assert.equal(calls, 2);
  }
});

test('HTTP auth errors do not retry or expose upstream body/URL', async () => {
  for (const status of [401, 403]) {
    let calls = 0;
    await assert.rejects(fetchKmaWeather(options(async () => {
      calls += 1;
      return { ok: false, status, text: () => { throw new Error(SECRET); } };
    })), error => {
      assert.equal(error.upstreamStatus, status); assertNoSecret(error);
      return errorCode('kma_auth_error')(error);
    });
    assert.equal(calls, 1);
  }
});

test('service auth errors, JSON gateway error and quotas do not retry', async () => {
  for (const code of ['20', '30', '31', '32', '22', '23']) {
    let calls = 0;
    await assert.rejects(fetchKmaWeather(options(async () => { calls += 1; const body = payload([], code); body.response.header.resultMsg = SECRET; return response(body); })), error => {
      assertNoSecret(error); assert.equal(error.resultCode, code);
      return errorCode(['22', '23'].includes(code) ? 'kma_upstream_error' : 'kma_auth_error')(error);
    });
    assert.equal(calls, 1);
  }
  await assert.rejects(fetchKmaWeather(options(async () => response({ code: '401', message: SECRET }))), errorCode('kma_auth_error'));
});

test('XML gateway authentication errors are classified without retaining raw text', async () => {
  let calls = 0;
  await assert.rejects(fetchKmaWeather(options(async () => {
    calls += 1; return response(`<OpenAPI_ServiceResponse><returnAuthMsg>${SECRET}</returnAuthMsg><returnReasonCode>30</returnReasonCode></OpenAPI_ServiceResponse>`);
  })), error => { assertNoSecret(error); return errorCode('kma_auth_error')(error); });
  assert.equal(calls, 1);
});

test('network exception and malformed JSON are sanitized and retry at most once', async () => {
  for (const fetchImpl of [async url => { throw new Error(`GET ${url} ${SECRET}`); }, async () => response(`not JSON ${SECRET}`)]) {
    let calls = 0;
    await assert.rejects(fetchKmaWeather(options(async (...args) => { calls += 1; return fetchImpl(...args); })), error => {
      assertNoSecret(error); return errorCode('kma_upstream_error')(error);
    });
    assert.equal(calls, 2);
  }
});

test('redirect responses never follow authKey to another host', async () => {
  let calls = 0;
  await assert.rejects(fetchKmaWeather(options(async (_url, init) => { calls += 1; assert.equal(init.redirect, 'manual'); return response('', 302); })), errorCode('kma_upstream_error'));
  assert.equal(calls, 1);
});

test('fetch + response body and fallback share a bounded total timeout even ignoring AbortSignal', { timeout: 24000 }, async () => {
  assert.equal(TOTAL_TIMEOUT_MS, 22000);
  assert.equal(ATTEMPT_TIMEOUT_MS, 10000);
  let calls = 0;
  const signals = [];
  const started = performance.now();
  await assert.rejects(fetchKmaWeather(options(async (_url, init) => {
    calls += 1; signals.push(init.signal);
    if (calls === 1) return { ok: true, status: 200, text: () => new Promise(() => {}) };
    return new Promise(() => {});
  })), error => { assertNoSecret(error); return errorCode('kma_timeout')(error); });
  const elapsed = performance.now() - started;
  assert.equal(calls, 2);
  assert(signals.every(signal => signal.aborted));
  assert(elapsed >= 19000 && elapsed < 23000, `timeout elapsed ${elapsed}ms`);
});
