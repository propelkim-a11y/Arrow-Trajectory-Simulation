'use strict';

// Run from the app root: node --test verification/kma-observation-unit.cjs
// Synthetic key and injected fetch mocks only; never contact an upstream service.
const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect } = require('node:util');
const {
  fetchKmaWeatherPart, fetchKmaWeatherBundle, ENDPOINTS,
  actualBaseTime, ultraBaseTime, groupsFromItems, mergeHourly
} = require('../server/weather/kma-bundle');
const {
  KmaWeatherError, KMA_ENDPOINT, getKmaBaseTime,
  requestForecast, TOTAL_TIMEOUT_MS, ATTEMPT_TIMEOUT_MS
} = require('../server/weather/kma');

const NOW = new Date('2026-12-01T10:35:00+09:00');
const GRID = { nx: 60, ny: 127 };
const SECRET = 'synthetic-only-key+/=&not-real';
const RAW_MARKER = 'RAW_UPSTREAM_MUST_NOT_ESCAPE';
const ACTUAL = { T1H: '7.5', REH: '65', WSD: '2.3', VEC: '270' };
const FORECAST = { T1H: '8.5', REH: '70', WSD: '19.9', VEC: '15', POP: '40' };
const originalFetch = global.fetch;

test.before(() => {
  global.fetch = () => { throw new Error('Unexpected real-network fetch in an offline test'); };
});
test.after(() => { global.fetch = originalFetch; });

function options(fetchImpl, extra = {}) {
  return { latitude: 37.5665, longitude: 126.9780, apiKey: SECRET, now: NOW, fetchImpl, service: 'actual', ...extra };
}
function requestBase(url) {
  const params = new URL(url).searchParams;
  return { base_date: params.get('base_date'), base_time: params.get('base_time') };
}
function observationRows(base = actualBaseTime(NOW), overrides = {}, meta = {}) {
  return Object.entries({ ...ACTUAL, ...overrides })
    .filter(([, value]) => value !== undefined)
    .map(([category, obsrValue]) => ({
      category, obsrValue, baseDate: base.base_date, baseTime: base.base_time, ...GRID, ...meta
    }));
}
function forecastRows(base, service = 'ultra', time = '1100', overrides = {}, date = '20261201', meta = {}) {
  const values = service === 'village' ? { ...FORECAST, T1H: undefined, TMP: '9.5' } : FORECAST;
  return Object.entries({ ...values, ...overrides })
    .filter(([, value]) => value !== undefined)
    .map(([category, fcstValue]) => ({
      category, fcstValue, fcstDate: date, fcstTime: time,
      baseDate: base.base_date, baseTime: base.base_time, ...GRID, ...meta
    }));
}
function payload(items = [], resultCode = '00') {
  return { response: { header: { resultCode, resultMsg: RAW_MARKER }, body: { items: { item: items } } } };
}
function response(body, status = 200) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}
function actualResponse(url, overrides = {}) {
  return response(payload(observationRows(requestBase(url), overrides)));
}
function serviceFromUrl(url) {
  const operation = new URL(url).pathname.split('/').at(-1);
  return { getUltraSrtNcst: 'actual', getUltraSrtFcst: 'ultra', getVilageFcst: 'village' }[operation];
}
function partResponse(url, overrides = {}) {
  const service = serviceFromUrl(url);
  return service === 'actual' ? actualResponse(url, overrides)
    : response(payload(forecastRows(requestBase(url), service, '1100', overrides)));
}
function assertSafe(value) {
  const text = inspect(value, { depth: 30 }) + JSON.stringify(value) + String(value?.stack);
  for (const forbidden of [SECRET, encodeURIComponent(SECRET), RAW_MARKER, 'authKey=', 'resultMsg', 'returnAuthMsg']) {
    assert.equal(text.includes(forbidden), false, `Sensitive upstream detail escaped: ${forbidden}`);
  }
}
function errorCode(code, extra = {}) {
  return error => {
    assert(error instanceof KmaWeatherError);
    assert.equal(error.code, code);
    assert.equal(error.status, code === 'kma_timeout' ? 504 : ['kma_invalid_request', 'kma_out_of_area'].includes(code) ? 400 : code === 'kma_not_configured' ? 503 : 502);
    for (const [key, value] of Object.entries(extra)) assert.equal(error[key], value);
    assertSafe(error);
    return true;
  };
}
async function rejectedObservation(makeItems) {
  let calls = 0;
  await assert.rejects(fetchKmaWeatherPart(options(async url => {
    calls += 1;
    return response(payload(makeItems(requestBase(url))));
  })), errorCode('kma_no_data'));
  assert.equal(calls, 2, 'Invalid observation permits exactly one no-data fallback');
}
function groupRows(items, extra = {}) {
  return groupsFromItems(items, true, { now: NOW, grid: GRID, ...extra });
}

// Publication policies and the official API-hub endpoint family.
test('01 all three requests use official VilageFcstInfoService_2.0 operations and safe GET options', async () => {
  const root = 'https://apihub.kma.go.kr/api/typ02/openApi/VilageFcstInfoService_2.0/';
  assert.deepEqual(ENDPOINTS, { actual: root + 'getUltraSrtNcst', ultra: root + 'getUltraSrtFcst', village: root + 'getVilageFcst' });
  assert.equal(KMA_ENDPOINT, ENDPOINTS.village);
  for (const service of ['actual', 'ultra', 'village']) {
    let calls = 0;
    const result = await fetchKmaWeatherPart(options(async (url, init) => {
      calls += 1;
      const parsed = new URL(url), params = parsed.searchParams;
      assert.equal(parsed.origin + parsed.pathname, ENDPOINTS[service]);
      assert.equal(params.get('authKey'), SECRET);
      assert.equal(params.has('serviceKey'), false);
      assert.equal(params.get('dataType'), 'JSON');
      assert.equal(params.get('pageNo'), '1');
      assert.equal(params.get('numOfRows'), service === 'village' ? '2000' : '1000');
      assert.equal(params.get('nx'), '60');
      assert.equal(params.get('ny'), '127');
      assert.deepEqual(requestBase(url), service === 'actual' ? actualBaseTime(NOW) : service === 'ultra' ? ultraBaseTime(NOW) : getKmaBaseTime(NOW));
      assert.equal(init.method, 'GET');
      assert.equal(init.redirect, 'manual');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.headers.Accept, 'application/json');
      assert(init.signal instanceof AbortSignal);
      return partResponse(url);
    }, { service }));
    assert.equal(calls, 1);
    assert.equal(result.kmaPart, service);
    assertSafe(result);
  }
});

test('02 actual issuance subtracts ten minutes and floors at every KST ten-minute boundary', () => {
  for (const minute of [10, 20, 30, 40, 50]) {
    const now = new Date(`2026-12-01T10:${minute}:00+09:00`);
    const expected = String(minute - 10).padStart(2, '0');
    assert.deepEqual(actualBaseTime(now), { base_date: '20261201', base_time: '10' + expected });
    const previous = String(minute - 20).padStart(2, '0');
    assert.deepEqual(actualBaseTime(new Date(now.getTime() - 1)), {
      base_date: '20261201', base_time: minute === 10 ? '0950' : '10' + previous
    });
  }
  assert.deepEqual(actualBaseTime(new Date('2026-12-01T11:00:00+09:00')), { base_date: '20261201', base_time: '1050' });
});

test('03 actual KST midnight, year and leap-day rollover retain ten-minute timestamps', () => {
  for (const [time, date, baseTime] of [
    ['2026-12-01T00:09:59.999+09:00', '20261130', '2350'],
    ['2026-12-01T00:10:00+09:00', '20261201', '0000'],
    ['2027-01-01T00:00:00+09:00', '20261231', '2350'],
    ['2024-03-01T00:00:00+09:00', '20240229', '2350']
  ]) assert.deepEqual(actualBaseTime(new Date(time)), { base_date: date, base_time: baseTime });
});

test('04 ultra hh30 publication switches at hh45, not hh30, including KST midnight', () => {
  for (const time of ['10:29:59', '10:30:00', '10:44:59']) {
    assert.deepEqual(ultraBaseTime(new Date(`2026-12-01T${time}+09:00`)), { base_date: '20261201', base_time: '0930' });
  }
  assert.deepEqual(ultraBaseTime(new Date('2026-12-01T10:45:00+09:00')), { base_date: '20261201', base_time: '1030' });
  assert.deepEqual(ultraBaseTime(new Date('2027-01-01T00:44:59+09:00')), { base_date: '20261231', base_time: '2330' });
  assert.deepEqual(ultraBaseTime(new Date('2027-01-01T00:45:00+09:00')), { base_date: '20270101', base_time: '0030' });
});

test('05 invalid service, key, date and coordinates are rejected before fetch', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; throw new Error('Must not fetch'); };
  for (const [extra, code] of [
    [{ service: 'bogus' }, 'kma_invalid_request'], [{ apiKey: '' }, 'kma_not_configured'],
    [{ apiKey: ' ' }, 'kma_not_configured'], [{ apiKey: null }, 'kma_not_configured'],
    [{ now: new Date('invalid') }, 'kma_invalid_request'], [{ now: '2026-12-01' }, 'kma_invalid_request'],
    [{ latitude: NaN }, 'kma_invalid_request'], [{ latitude: '37abc' }, 'kma_invalid_request'],
    [{ latitude: 40.7128, longitude: -74.006 }, 'kma_out_of_area']
  ]) await assert.rejects(fetchKmaWeatherPart(options(fetchImpl, extra)), errorCode(code));
  assert.throws(() => actualBaseTime(new Date('invalid')), errorCode('kma_invalid_request'));
  assert.throws(() => ultraBaseTime(new Date('invalid')), errorCode('kma_invalid_request'));
  assert.equal(calls, 0);
});

// Actual is a complete, coherent observation, never a current-looking forecast.
test('06 actual current and wind provenance refer to the same observation timestamp', async () => {
  const result = await fetchKmaWeatherPart(options(async url => actualResponse(url)));
  assert.equal(result.current.time, '2026-12-01T10:20');
  for (const [key, value] of Object.entries({ temperature_2m: 7.5, relative_humidity_2m: 65, wind_speed_10m: 2.3, wind_direction_10m: 270, surface_pressure: null })) {
    assert.equal(result.current[key], value);
  }
  assert.equal(result.source.operation, 'getUltraSrtNcst');
  assert.equal(result.source.current_operation, 'getUltraSrtNcst');
  assert.equal(result.source.wind_operation, 'getUltraSrtNcst');
  assert.equal(result.source.wind_is_observation, true);
  assert.equal(result.source.is_forecast, false);
  assert.equal(result.source.wind_time, result.current.time);
  assert.equal(result.source.retrieved_at, NOW.toISOString());
  assert.deepEqual(result.source.grid, GRID);
  assert.equal(result.source.timezone, 'Asia/Seoul');
  assert.equal(result.source.pressure_available, false);
  assertSafe(result);
});

test('07 calm wind speed and north wind direction preserve numeric zero', async () => {
  for (const zero of [0, '0']) {
    const result = await fetchKmaWeatherPart(options(async url => actualResponse(url, { T1H: zero, REH: zero, WSD: zero, VEC: zero })));
    for (const field of ['temperature_2m', 'relative_humidity_2m', 'wind_speed_10m', 'wind_direction_10m']) {
      assert.equal(result.current[field], 0);
      assert.equal(typeof result.current[field], 'number');
    }
  }
});

test('08 wind direction cannot be borrowed from another observation time', async () => {
  await rejectedObservation(base => [
    ...observationRows(base, { VEC: undefined }),
    ...observationRows({ ...base, base_time: base.base_time === '1020' ? '1010' : '0950' }, { T1H: undefined, REH: undefined, WSD: undefined })
  ]);
  const groups = groupRows([
    ...observationRows({ base_date: '20261201', base_time: '1020' }, { VEC: undefined }),
    ...observationRows({ base_date: '20261201', base_time: '1010' }, { T1H: undefined, REH: undefined, WSD: undefined })
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups.some(group => ['T1H', 'REH', 'WSD', 'VEC'].every(category => typeof group.values[category] === 'number')), false);
});

test('09 every actual mandatory category is required; forecast TMP cannot replace observed T1H', async () => {
  for (const category of ['T1H', 'REH', 'WSD', 'VEC']) {
    await rejectedObservation(base => observationRows(base, { [category]: undefined }));
  }
  await rejectedObservation(base => observationRows(base, { T1H: undefined, TMP: '12' }));
  await rejectedObservation(base => observationRows(base).map(row => ({ ...row, obsrValue: undefined, fcstValue: row.obsrValue })));
});

test('10 empty, nonnumeric and sentinel observation values are never treated as zero', async () => {
  for (const value of ['', ' ', null, true, false, [], {}, 'NaN', 'Infinity', '-999', '900', '-99', '2m/s']) {
    await rejectedObservation(base => observationRows(base, { WSD: value }));
  }
});

test('11 category ranges reject impossible observations and accept decimal/north limits', async () => {
  for (const [category, value] of [['T1H', -91], ['T1H', 61], ['REH', -1], ['REH', 101], ['WSD', -0.1], ['WSD', 151], ['VEC', -1], ['VEC', 361]]) {
    await rejectedObservation(base => observationRows(base, { [category]: value }));
  }
  const result = await fetchKmaWeatherPart(options(async url => actualResponse(url, { T1H: '-5.2', REH: '100', WSD: ' 2.3 ', VEC: '360' })));
  assert.equal(result.current.temperature_2m, -5.2);
  assert.equal(result.current.relative_humidity_2m, 100);
  assert.equal(result.current.wind_speed_10m, 2.3);
  assert.equal(result.current.wind_direction_10m, 360);
});

test('12 conflicting duplicates remain invalid even after a third duplicate repeats a valid value', async () => {
  for (const category of ['T1H', 'REH', 'WSD', 'VEC']) {
    await rejectedObservation(base => {
      const rows = observationRows(base);
      const original = rows.find(row => row.category === category);
      return [...rows, { ...original, obsrValue: String(Number(original.obsrValue) + 1) }, { ...original }, { ...original }];
    });
  }
});

test('13 identical duplicate observations are accepted without changing current', async () => {
  const result = await fetchKmaWeatherPart(options(async url => {
    const rows = observationRows(requestBase(url));
    return response(payload([...rows, ...rows.map(row => ({ ...row, obsrValue: Number(row.obsrValue) }))]));
  }));
  assert.equal(result.current.wind_speed_10m, 2.3);
  assert.equal(result.current.wind_direction_10m, 270);
});

test('14 wrong grid or issuance metadata cannot complete the requested actual group', async () => {
  for (const meta of [{ nx: 61 }, { ny: 128 }, { baseDate: '20261130' }, { baseTime: '0800' }]) {
    await rejectedObservation(base => observationRows(base).map(row => row.category === 'VEC' ? { ...row, ...meta } : row));
  }
  const result = await fetchKmaWeatherPart(options(async url => response(payload(observationRows(requestBase(url), {}, { nx: '60', ny: '127' })))));
  assert.deepEqual(result.source.grid, GRID);
});

test('15 observations older than 90 minutes, future observations and invalid calendar timestamps are excluded', () => {
  for (const base of [
    { base_date: '20261201', base_time: '0904' },
    { base_date: '20261201', base_time: '1036' },
    { base_date: '20260230', base_time: '1020' },
    { base_date: '20261201', base_time: '2400' },
    { base_date: '20261201', base_time: '1060' }
  ]) assert.equal(groupRows(observationRows(base)).length, 0);
  assert.equal(groupRows(observationRows({ base_date: '20261201', base_time: '0905' })).length, 1);
  assert.equal(groupRows(observationRows({ base_date: '20261201', base_time: '1035' })).length, 1);
});

// Fallback is bounded and its provenance must describe the response actually selected.
test('16 ten-minute no-data retries once at same-day whole hour and reports fallback source time', async () => {
  const bases = [];
  const result = await fetchKmaWeatherPart(options(async url => {
    bases.push(requestBase(url));
    return bases.length === 1 ? response(payload([], '03')) : actualResponse(url);
  }));
  assert.deepEqual(bases, [{ base_date: '20261201', base_time: '1020' }, { base_date: '20261201', base_time: '1000' }]);
  assert.equal(result.current.time, '2026-12-01T10:00');
  assert.equal(result.source.base_time, '1000');
  assert.equal(result.source.wind_time, result.current.time);
  assert.equal(result.source.wind_operation, 'getUltraSrtNcst');
});

test('17 already-whole-hour no-data retries previous whole hour including previous KST date', async () => {
  const bases = [];
  const now = new Date('2027-01-01T00:10:00+09:00');
  const result = await fetchKmaWeatherPart(options(async url => {
    bases.push(requestBase(url));
    return bases.length === 1 ? response(payload([], '03')) : actualResponse(url);
  }, { now }));
  assert.deepEqual(bases, [{ base_date: '20270101', base_time: '0000' }, { base_date: '20261231', base_time: '2300' }]);
  assert.equal(result.source.base_date, '20261231');
  assert.equal(result.source.base_time, '2300');
  assert.equal(result.current.time, '2026-12-31T23:00');
  assert.equal(result.source.wind_time, result.current.time);
});

test('18 empty observations and explicit no-data terminate after exactly two actual requests', async () => {
  for (const body of [payload([]), payload([], '03')]) {
    const services = [], bases = [];
    await assert.rejects(fetchKmaWeatherPart(options(async url => {
      services.push(serviceFromUrl(url)); bases.push(requestBase(url)); return response(body);
    })), errorCode('kma_no_data'));
    assert.deepEqual(services, ['actual', 'actual']);
    assert.deepEqual(bases.map(base => base.base_time), ['1020', '1000']);
  }
});

test('19 transient HTTP 503 retries once without moving the observation issuance', async () => {
  const bases = [];
  const result = await fetchKmaWeatherPart(options(async url => {
    bases.push(requestBase(url));
    return bases.length === 1 ? response(`${RAW_MARKER} ${SECRET}`, 503) : actualResponse(url);
  }));
  assert.deepEqual(bases.map(base => base.base_time), ['1020', '1020']);
  assert.equal(result.source.base_time, '1020');
  assertSafe(result);
});

// Promise.allSettled isolates optional forecasts; observed current remains mandatory.
test('20 bundle succeeds with observed current when both forecasts fail', async () => {
  const calls = [];
  const result = await fetchKmaWeatherBundle(options(async url => {
    const service = serviceFromUrl(url); calls.push(service);
    return service === 'actual' ? actualResponse(url) : response({ result: { status: '403', message: SECRET } });
  }));
  assert.deepEqual(calls.slice().sort(), ['actual', 'ultra', 'village']);
  assert.equal(result.current.wind_speed_10m, 2.3);
  assert.deepEqual(result.hourly, []);
  assert.deepEqual(result.parts.ultra, []);
  assert.deepEqual(result.parts.village, []);
  assert.deepEqual(result.source.warnings, [{ service: 'ultra', error: 'kma_auth_error' }, { service: 'village', error: 'kma_auth_error' }]);
  assert.equal(result.source.short_forecast_operation, null);
  assert.equal(result.source.village_forecast_operation, null);
  assert.equal(result.source.base_times.actual.base_time, '1020');
  assertSafe(result);
});

test('21 bundle retains either healthy forecast when the other optional forecast fails', async () => {
  for (const failing of ['ultra', 'village']) {
    const healthy = failing === 'ultra' ? 'village' : 'ultra';
    const result = await fetchKmaWeatherBundle(options(async url => serviceFromUrl(url) === failing
      ? response(payload([], '22')) : partResponse(url)));
    assert.equal(result.parts[failing].length, 0);
    assert.equal(result.parts[healthy].length, 1);
    assert.equal(result.hourly.length, 1);
    assert.equal(result.source.warnings.length, 1);
    assert.equal(result.source.warnings[0].service, failing);
    assert.equal(result.hourly[0].forecast_operation, healthy === 'ultra' ? 'getUltraSrtFcst' : 'getVilageFcst');
    assert.equal(result.current.wind_direction_10m, 270);
  }
});

test('22 complete forecast winds cannot rescue failed or incomplete actual observations', async () => {
  for (const authFailure of [false, true]) {
    const calls = [];
    await assert.rejects(fetchKmaWeatherBundle(options(async url => {
      const service = serviceFromUrl(url); calls.push(service);
      if (service !== 'actual') return partResponse(url, { WSD: '20', VEC: '90' });
      return authFailure ? response(payload([], '30')) : actualResponse(url, { VEC: undefined });
    })), errorCode(authFailure ? 'kma_auth_error' : 'kma_no_data'));
    assert.equal(calls.filter(service => service === 'actual').length, authFailure ? 1 : 2);
    assert(calls.includes('ultra'));
    assert(calls.includes('village'));
  }
});

test('23 extreme forecast wind differences never overwrite actual current or its wind provenance', async () => {
  const result = await fetchKmaWeatherBundle(options(async url => serviceFromUrl(url) === 'actual'
    ? actualResponse(url, { WSD: '0', VEC: '0' }) : partResponse(url, { WSD: '120', VEC: '180' })));
  assert.equal(result.current.wind_speed_10m, 0);
  assert.equal(result.current.wind_direction_10m, 0);
  assert.equal(result.parts.actual.wind_speed_10m, 0);
  assert.equal(result.hourly[0].wind_speed_10m, 120);
  assert.equal(result.source.wind_is_observation, true);
  assert.equal(result.source.wind_operation, 'getUltraSrtNcst');
  assert.equal(result.source.wind_time, '2026-12-01T10:20');
  assertSafe(result);
});

test('24 mergeHourly prefers actual next +1 through +6 ultra hours, then +7 village, preserving nullable fields', () => {
  const now = new Date('2026-12-01T23:35:00+09:00');
  const times = ['2026-12-01T23:00', ...Array.from({ length: 8 }, (_, i) => `2026-12-02T${String(i).padStart(2, '0')}:00`)];
  const village = times.map(time => ({ time, temperature_2m: 10, wind_speed_10m: 3, precipitation_probability: 40 }));
  const ultra = times.map(time => ({ time, temperature_2m: 20, wind_speed_10m: 5, precipitation_probability: null, relative_humidity_2m: undefined }));
  const villageBefore = JSON.stringify(village), ultraBefore = JSON.stringify(ultra);
  const merged = mergeHourly(ultra.slice().reverse(), village.slice().reverse(), now);
  assert.deepEqual(merged.map(item => item.time), times.slice(1));
  for (const item of merged.slice(0, 6)) {
    assert.equal(item.forecast_operation, 'getUltraSrtFcst');
    assert.equal(item.temperature_2m, 20);
    assert.equal(item.wind_speed_10m, 5);
    assert.equal(item.precipitation_probability, 40, 'null ultra value must not erase valid village value');
  }
  for (const item of merged.slice(6)) {
    assert.equal(item.forecast_operation, 'getVilageFcst');
    assert.equal(item.wind_speed_10m, 3);
    assert.equal(item.temperature_2m, 10);
  }
  assert.equal(JSON.stringify(village), villageBefore);
  assert.equal(JSON.stringify(ultra), ultraBefore);
  assert.equal(mergeHourly([], [], now).length, 0);
});

// All part requests reuse the safe common text reader, including gateway errors.
test('25 HTTP 401/403 are non-retryable and preserve only safe allowed diagnostics', async () => {
  for (const status of [401, 403]) {
    let calls = 0;
    await assert.rejects(fetchKmaWeatherPart(options(async () => {
      calls += 1;
      return response({ result: { status: '22', message: `${RAW_MARKER} ${SECRET}` } }, status);
    })), errorCode('kma_auth_error', { upstreamStatus: status, resultCode: '22', retryable: false }));
    assert.equal(calls, 1);
  }
});

test('26 JSON gateway and XML auth/quota codes are classified safely without retrying', async () => {
  for (const body of [
    { code: '401', message: `${SECRET} ${RAW_MARKER}` },
    { result: { status: '403', message: RAW_MARKER } },
    { result: { code: '29', message: RAW_MARKER } },
    payload([], '30'), payload([], '31'), payload([], '32'), payload([], '20'),
    `<OpenAPI_ServiceResponse><returnAuthMsg>${SECRET} ${RAW_MARKER}</returnAuthMsg><returnReasonCode>30</returnReasonCode></OpenAPI_ServiceResponse>`,
    `<response><resultCode>31</resultCode><resultMsg>${SECRET}</resultMsg></response>`
  ]) {
    let calls = 0;
    await assert.rejects(fetchKmaWeatherPart(options(async () => { calls += 1; return response(body); })), errorCode('kma_auth_error', { retryable: false }));
    assert.equal(calls, 1);
  }
  for (const code of ['22', '23']) {
    await assert.rejects(fetchKmaWeatherPart(options(async () => response(payload([], code)))), errorCode('kma_upstream_error', { resultCode: code, retryable: false }));
  }
});

test('27 redirects use manual mode, never read redirect body, never retry or forward credentials', async () => {
  for (const status of [301, 302, 307, 308]) {
    let calls = 0, bodyReads = 0;
    await assert.rejects(fetchKmaWeatherPart(options(async (_url, init) => {
      calls += 1;
      assert.equal(init.redirect, 'manual');
      return { ok: false, status, headers: new Headers({ Location: 'https://example.invalid/' }), text: async () => { bodyReads += 1; return SECRET; } };
    })), errorCode('kma_upstream_error', { upstreamStatus: status, retryable: false }));
    assert.equal(calls, 1);
    assert.equal(bodyReads, 0);
  }
});

test('28 malformed JSON, network exceptions and unknown upstream codes are sanitized and bounded', async () => {
  for (const [fetchImpl, expectedCalls] of [
    [async url => { throw new Error(`${url} ${SECRET} ${RAW_MARKER}`); }, 2],
    [async () => response(`not JSON ${SECRET} ${RAW_MARKER}`), 2],
    [async () => response({ code: SECRET, message: RAW_MARKER }), 1],
    [async () => response(payload([], '999')), 1],
    [async () => ({ ok: true, status: 200, text: async () => { throw new Error(SECRET); } }), 2]
  ]) {
    let calls = 0;
    await assert.rejects(fetchKmaWeatherPart(options(async (...args) => { calls += 1; return fetchImpl(...args); })), errorCode('kma_upstream_error'));
    assert.equal(calls, expectedCalls);
  }
});

test('29 short part timeout bounds both headers and body even when fetch ignores AbortSignal', { timeout: 2000 }, async () => {
  assert.equal(TOTAL_TIMEOUT_MS, 22000);
  assert.equal(ATTEMPT_TIMEOUT_MS, 10000);
  for (const stage of ['headers', 'body']) {
    const signals = [];
    let calls = 0;
    const started = performance.now();
    await assert.rejects(fetchKmaWeatherPart(options(async (_url, init) => {
      calls += 1; signals.push(init.signal);
      return stage === 'headers' ? new Promise(() => {}) : { ok: true, status: 200, text: () => new Promise(() => {}) };
    }, { timeoutMs: 35 })), errorCode('kma_timeout'));
    const elapsed = performance.now() - started;
    assert(calls >= 1 && calls <= 2);
    assert(signals.every(signal => signal.aborted));
    assert(elapsed >= 20 && elapsed < 500, `${stage} elapsed ${elapsed}ms`);
  }
});

test('30 common request reader times out slow auth bodies without replacing confirmed HTTP auth error', { timeout: 2000 }, async () => {
  for (const status of [401, 403]) {
    let calls = 0;
    let signal;
    const started = performance.now();
    await assert.rejects(requestForecast(ENDPOINTS.actual + '?authKey=' + encodeURIComponent(SECRET), async (_url, init) => {
      calls += 1; signal = init.signal;
      return { ok: false, status, text: () => new Promise(() => {}) };
    }, 25), errorCode('kma_auth_error', { upstreamStatus: status, retryable: false }));
    assert.equal(calls, 1);
    assert.equal(signal.aborted, true);
    assert(performance.now() - started < 500);
  }
});
