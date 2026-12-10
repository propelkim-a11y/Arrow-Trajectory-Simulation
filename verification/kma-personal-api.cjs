'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');
const root = path.resolve(__dirname, '..');
const weather = require(path.join(root, 'api/weather'));
const config = require(path.join(root, 'api/config'));
const nativeFetch = global.fetch;
const savedKma = process.env.KMA_API_KEY;
const publicKey = 'mock-public-key-do-not-expose';
const personalKey = 'mock-personal-key-do-not-expose';
const otherKey = 'mock-second-personal-key-do-not-expose';
const invalidKey = 'mock-invalid-personal-key-do-not-expose';
const secrets = [publicKey, personalKey, otherKey, invalidKey];
let calls = [], upstreamMode = 'ok', base, host;
let handlerFailures = 0;
const checks = [], logs = [], incoming = [], storageWrites = [];
const savedConsole = {};
const savedStorage = [];
function assertNoSecrets(text, message) {
  assert.ok(secrets.every(secret => !String(text).includes(secret)), message);
}
function successPayload(url) {
  const hour = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 13);
  const item = Object.entries({ TMP: '12', REH: '60', WSD: '3', VEC: '270', POP: '30' }).map(([category, fcstValue]) => ({
    category, fcstValue, fcstDate: hour.slice(0, 10).replaceAll('-', ''), fcstTime: hour.slice(11) + '00',
    nx: Number(url.searchParams.get('nx')), ny: Number(url.searchParams.get('ny')),
    baseDate: url.searchParams.get('base_date'), baseTime: url.searchParams.get('base_time')
  }));
  return { response: { header: { resultCode: '00' }, body: { items: { item } } } };
}
global.fetch = async (input, options) => {
  const url = new URL(input);
  calls.push({ url, options });
  assert.equal(options.cache, 'no-store', 'upstream responses must not enter a fetch cache');
  if (url.hostname === 'api.open-meteo.com') {
    assert.equal(url.searchParams.get('wind_speed_unit'), 'ms');
    assert.equal(url.searchParams.get('temperature_unit'), 'celsius');
    assert.ok(url.searchParams.has('_t'));
    if (upstreamMode === 'open-http') return new Response('', { status: 503 });
    if (upstreamMode === 'open-json') return new Response('{');
    if (upstreamMode === 'open-data') return new Response('{}');
    if (upstreamMode === 'open-throw') throw new Error('network unavailable');
    return new Response(JSON.stringify({ current: { temperature_2m: 12, wind_speed_10m: 3 }, hourly: {} }));
  }
  assert.equal(url.hostname, 'apihub.kma.go.kr');
  assert.equal(url.searchParams.get('dataType'), 'JSON');
  assert.equal(options.redirect, 'manual');
  const key = url.searchParams.get('authKey');
  if (key === invalidKey || upstreamMode === 'auth') {
    return new Response(JSON.stringify({ response: { header: { resultCode: '30', resultMsg: 'private upstream message ' + key } } }));
  }
  if (upstreamMode === 'auth-http') return new Response('private ' + key, { status: 401 });
  if (upstreamMode === 'http') return new Response('private ' + key, { status: 500 });
  if (upstreamMode === 'throw') throw new Error('private upstream URL ' + url);
  if (upstreamMode === 'no-data') return new Response(JSON.stringify({ response: { header: { resultCode: '03', resultMsg: key } } }));
  return new Response(JSON.stringify(successPayload(url)));
};
for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
  savedConsole[method] = console[method];
  console[method] = (...args) => logs.push(util.format(...args));
}
// Trap all common server-side filesystem writes, rather than storing any test credentials.
for (const [owner, names] of [[fs, ['writeFileSync', 'appendFileSync', 'writeFile', 'appendFile', 'createWriteStream']], [fs.promises, ['writeFile', 'appendFile']]]) {
  for (const name of names) {
    const original = owner[name];
    savedStorage.push({ owner, name, original });
    owner[name] = () => { storageWrites.push(name); throw new Error('unexpected_persistent_write'); };
  }
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  req.query = Object.fromEntries(url.searchParams);
  incoming.push({ method: req.method, url: req.url });
  async function dispatch() {
    // Emulate common serverless body parsers while keeping the client/server path real HTTP.
    const format = req.headers['x-test-body-format'];
    if (format) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const buffer = Buffer.concat(chunks);
      req.body = format === 'buffer' ? buffer : format === 'string' ? buffer.toString() : JSON.parse(buffer.toString());
      delete req.headers['content-length']; // Exercise the handler's own size checks for pre-parsed bodies.
    }
    await (url.pathname === '/api/config' ? config(req, res) : weather(req, res));
  }
  dispatch().catch(() => { handlerFailures += 1; res.statusCode = 500; res.end('{"error":"internal_test_failure"}'); });
});
function inspectResponse(status, headers, text, strictWeather = true) {
  const serializedHeaders = JSON.stringify(headers);
  assertNoSecrets(text + serializedHeaders, 'credentials must never appear in responses or headers');
  assert.match(headers['cache-control'] || '', /no-store/);
  if (strictWeather) {
    assert.match(headers['cache-control'] || '', /no-cache/);
    assert.equal(headers.pragma, 'no-cache');
    assert.equal(headers.expires, '0');
  }
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.ok(Object.keys(headers).every(name => !name.startsWith('access-control-')), 'do not expose a CORS API');
  return { status, headers, body: JSON.parse(text) };
}
async function request(route = '/api/weather', options = {}) {
  const response = await nativeFetch(base + route, options);
  return inspectResponse(response.status, Object.fromEntries(response.headers), await response.text(), !route.startsWith('/api/config'));
}
function payload(overrides = {}) {
  return { provider: 'kma', latitude: 37.57, longitude: 126.98, kmaApiKey: personalKey, ...overrides };
}
function post(overrides = {}, headers = {}, route = '/api/weather') {
  return request(route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(payload(overrides)) });
}
function expectError(result, status, code, diagnostics = {}) {
  assert.equal(result.status, status);
  assert.deepEqual(result.body, { error: code, ...diagnostics });
}
function expectKeys(expected) {
  assert.equal(calls.length, expected.length);
  calls.forEach((call, index) => {
    assert.ok(call.url.searchParams.get('authKey') === expected[index], 'only the expected key may be used upstream');
  });
}
async function test(name, fn) {
  calls = [];
  upstreamMode = 'ok';
  await fn();
  checks.push(name);
}
function chunked(chunks) {
  return new Promise((resolve, reject) => {
    const req = http.request(base + '/api/weather', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' }
    }, res => {
      const responseChunks = [];
      res.on('data', chunk => responseChunks.push(chunk));
      res.on('end', () => {
        try { resolve(inspectResponse(res.statusCode, res.headers, Buffer.concat(responseChunks).toString())); }
        catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    for (const chunk of chunks) req.write(chunk);
    req.end();
  });
}
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  host = '127.0.0.1:' + server.address().port;
  base = 'http://' + host;
  process.env.KMA_API_KEY = publicKey;
  await test('POST personal key takes precedence over the environment key', async () => {
    const result = await post();
    assert.equal(result.status, 200);
    assert.equal(result.body.provider, 'kma');
    assert.equal(result.body.current.temperature_2m, 12);
    expectKeys([personalKey]);
    assert.ok(process.env.KMA_API_KEY === publicKey, 'personal key must not alter environment configuration');
    assertNoSecrets(JSON.stringify(incoming.filter(item => item.method === 'POST')), 'POST URL must not contain personal credentials');
  });
  await test('different personal keys are request-local, never cached between callers', async () => {
    assert.equal((await post({ kmaApiKey: otherKey })).status, 200);
    assert.equal((await post()).status, 200);
    expectKeys([otherKey, personalKey]);
  });
  await test('personal key succeeds without an environment key', async () => {
    delete process.env.KMA_API_KEY;
    assert.equal((await post()).status, 200);
    expectKeys([personalKey]);
    assert.equal(process.env.KMA_API_KEY, undefined);
  });
  await test('GET still requires the environment key and ignores both query key fields', async () => {
    expectError(await request('/api/weather?provider=kma&latitude=37.57&longitude=126.98&authKey=' + personalKey + '&kmaApiKey=' + otherKey), 503, 'kma_not_configured');
    expectKeys([]);
  });
  process.env.KMA_API_KEY = publicKey;
  await test('invalid personal authentication never falls back to the public key', async () => {
    expectError(await post({ kmaApiKey: invalidKey }), 502, 'kma_auth_error', { upstreamStatus: 200, resultCode: '30' });
    expectKeys([invalidKey]);
  });
  await test('upstream HTTP authentication failure is sanitized without fallback', async () => {
    upstreamMode = 'auth-http';
    expectError(await post(), 502, 'kma_auth_error', { upstreamStatus: 401 });
    expectKeys([personalKey]);
  });
  for (const mode of ['http', 'throw', 'no-data']) {
    await test('upstream ' + mode + ' failure stays sanitized and retains only the personal key on retry', async () => {
      upstreamMode = mode;
      expectError(await post(), 502, mode === 'no-data' ? 'kma_no_data' : 'kma_upstream_error', mode === 'no-data' ? { upstreamStatus: 200, resultCode: '03' } : mode === 'http' ? { upstreamStatus: 500 } : {});
      expectKeys([personalKey, personalKey]);
    });
  }
  await test('GET uses only the environment key after personal requests', async () => {
    const result = await request('/api/weather?provider=kma&latitude=37.57&longitude=126.98&authKey=' + personalKey + '&kmaApiKey=' + otherKey);
    assert.equal(result.status, 200);
    expectKeys([publicKey]);
  });
  await test('GET Open-Meteo defaults and units remain compatible', async () => {
    const result = await request('/api/weather?latitude=37.57&longitude=126.98&timezone=Asia/Seoul');
    assert.equal(result.status, 200);
    assert.equal(result.body.provider, 'open-meteo');
    assert.equal(calls[0].url.searchParams.get('timezone'), 'Asia/Seoul');
  });
  for (const [mode, code] of [['open-http', 'open_meteo_error'], ['open-json', 'invalid_upstream_json'], ['open-data', 'invalid_upstream_data'], ['open-throw', 'weather_upstream_error']]) {
    await test('GET retains safe Open-Meteo error ' + code, async () => {
      upstreamMode = mode;
      const result = await request('/api/weather?latitude=37&longitude=127');
      assert.equal(result.status, 502);
      assert.equal(result.body.error, code);
    });
  }
  await test('GET provider and coordinate validation remain unchanged', async () => {
    expectError(await request('/api/weather?provider=other&latitude=37&longitude=127'), 400, 'invalid_provider');
    for (const query of ['longitude=127', 'latitude=&longitude=127', 'latitude=91&longitude=127']) {
      expectError(await request('/api/weather?' + query), 400, 'invalid_coordinates');
    }
    expectKeys([]);
  });
  await test('POST requires JSON media type, including for an empty body', async () => {
    for (const type of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'application/jsonp', 'application/problem+json']) {
      const headers = type ? { 'Content-Type': type } : {};
      expectError(await request('/api/weather', { method: 'POST', headers }), 415, 'unsupported_media_type');
    }
    expectKeys([]);
  });
  await test('POST accepts case-insensitive application/json with charset', async () => {
    assert.equal((await post({}, { 'Content-Type': 'Application/JSON; charset=utf-8' })).status, 200);
    expectKeys([personalKey]);
  });
  await test('POST invalid JSON has a fixed error code and no echoed body', async () => {
    for (const body of ['', '{', '{"kmaApiKey":"' + personalKey + '"']) {
      expectError(await request('/api/weather', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }), 400, 'invalid_json');
    }
    expectKeys([]);
  });
  await test('POST top-level array, null and primitives are not request objects', async () => {
    for (const value of [[], null, true, 5, personalKey]) {
      expectError(await request('/api/weather', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) }), 400, 'bad_request');
    }
    expectKeys([]);
  });
  await test('POST accepts KMA only and never routes Open-Meteo via a body', async () => {
    for (const provider of [undefined, null, [], 'open-meteo', 'KMA', 'other']) {
      expectError(await post({ provider }), 400, 'invalid_provider');
    }
    expectKeys([]);
  });
  await test('POST refuses missing, empty, non-string, array and overlength keys', async () => {
    for (const key of [undefined, null, '', '   ', [], [personalKey], {}, 42, true, 'a'.repeat(1025)]) {
      expectError(await post({ kmaApiKey: key }), 400, 'kma_invalid_key');
    }
    expectKeys([]);
  });
  await test('POST rejects all ASCII controls, C1 controls, spaces inside keys and non-ASCII', async () => {
    const invalid = ['key value', '한글키', 'key\u2028value'];
    for (let code = 0; code <= 0x1f; code += 1) invalid.push('key' + String.fromCharCode(code) + 'value');
    for (let code = 0x7f; code <= 0x9f; code += 1) invalid.push('key' + String.fromCharCode(code) + 'value');
    invalid.push('\n' + personalKey, personalKey + '\t');
    for (const key of invalid) expectError(await post({ kmaApiKey: key }), 400, 'kma_invalid_key');
    expectKeys([]);
  });
  await test('POST trims surrounding spaces and accepts a 1024-character printable ASCII key', async () => {
    assert.equal((await post({ kmaApiKey: '  ' + personalKey + '  ' })).status, 200);
    assert.equal((await post({ kmaApiKey: 'a'.repeat(1024) })).status, 200);
    expectKeys([personalKey, 'a'.repeat(1024)]);
  });
  await test('POST validates coordinates and KMA grid before fetching', async () => {
    for (const overrides of [{ latitude: undefined }, { latitude: '' }, { latitude: 91 }, { longitude: 181 }, { latitude: [] }]) {
      expectError(await post(overrides), 400, 'invalid_coordinates');
    }
    expectError(await post({ latitude: 0, longitude: 0 }), 400, 'kma_out_of_area');
    expectKeys([]);
  });
  await test('POST query parameters cannot supply or override body fields', async () => {
    expectError(await post({ kmaApiKey: undefined }, {}, '/api/weather?provider=kma&latitude=37&longitude=127&kmaApiKey=ignored'), 400, 'kma_invalid_key');
    assert.equal((await post({}, {}, '/api/weather?provider=open-meteo&latitude=0&longitude=0&authKey=ignored')).status, 200);
    expectKeys([personalKey]);
  });
  await test('POST supports serverless object, string and Buffer req.body over real HTTP', async () => {
    for (const format of ['object', 'string', 'buffer']) {
      assert.equal((await post({}, { 'X-Test-Body-Format': format })).status, 200);
    }
    expectKeys([personalKey, personalKey, personalKey]);
  });
  await test('POST enforces 4096 bytes for raw, object, string and Buffer bodies', async () => {
    for (const format of [undefined, 'object', 'string', 'buffer']) {
      expectError(await post({ padding: '가'.repeat(1500) }, format ? { 'X-Test-Body-Format': format } : {}), 413, 'payload_too_large');
    }
    expectKeys([]);
  });
  await test('POST accepts an exactly 4096-byte JSON body', async () => {
    const body = payload({ padding: '' });
    body.padding = 'a'.repeat(4096 - Buffer.byteLength(JSON.stringify(body)));
    const text = JSON.stringify(body);
    assert.equal(Buffer.byteLength(text), 4096);
    assert.equal((await request('/api/weather', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: text })).status, 200);
    expectKeys([personalKey]);
  });
  await test('POST reads chunked raw HTTP streams and limits them without Content-Length', async () => {
    const text = JSON.stringify(payload());
    assert.equal((await chunked([text.slice(0, 20), text.slice(20)])).status, 200);
    expectError(await chunked(['{"padding":"', 'a'.repeat(4096), '"}']), 413, 'payload_too_large');
    expectKeys([personalKey]);
  });
  await test('POST accepts absent Origin and HTTPS/HTTP same-host Origin including port', async () => {
    assert.equal((await post()).status, 200);
    assert.equal((await post({}, { Origin: 'https://' + host })).status, 200);
    assert.equal((await post({}, { Origin: base })).status, 200);
    expectKeys([personalKey, personalKey, personalKey]);
  });
  await test('POST rejects cross-origin, different-port, malformed and opaque Origin', async () => {
    for (const origin of ['https://evil.example', 'https://127.0.0.1', 'https://' + host + '.evil.example', 'null', 'not a URL', 'ftp://' + host, 'https://user:pass@' + host, 'https://' + host + '/path', 'https://' + host + '?query=yes']) {
      expectError(await post({}, { Origin: origin, 'X-Forwarded-Host': 'evil.example' }), 403, 'forbidden_origin');
    }
    expectKeys([]);
  });
  await test('unsupported methods do not enable CORS and advertise GET, POST', async () => {
    for (const method of ['OPTIONS', 'PUT', 'DELETE']) {
      const result = await request('/api/weather', { method, headers: { Origin: 'https://evil.example' } });
      expectError(result, 405, 'method_not_allowed');
      assert.equal(result.headers.allow, 'GET, POST');
    }
    expectKeys([]);
  });
  await test('public config never exposes personal or environment KMA keys', async () => {
    const result = await request('/api/config');
    assert.equal(result.status, 200);
    assert.equal(result.body.kmaConfigured, true);
    assert.ok(!Object.keys(result.body).some(key => /auth|secret|kmaApiKey/i.test(key)));
    expectKeys([]);
  });
  await test('no credentials in logs, no server persistence, no handler crashes', async () => {
    assertNoSecrets(logs.join('\n'), 'logs must not contain personal or public credentials');
    assert.equal(logs.length, 0, 'handler should not log request bodies or raw errors');
    assert.deepEqual(storageWrites, [], 'API must not persist personal keys');
    assert.equal(handlerFailures, 0, 'all HTTP errors must be handled safely');
    assert.ok(process.env.KMA_API_KEY === publicKey, 'environment key must remain unchanged');
  });
})().catch(error => {
  // Do not print assertion values that may contain a synthetic private key.
  process.exitCode = 1;
  savedConsole.error('kma-personal-api failed after ' + checks.length + ' checks: ' + String(error.message).replace(/mock-[a-z-]+key[a-z-]*/g, '[redacted]'));
}).finally(async () => {
  global.fetch = nativeFetch;
  if (savedKma === undefined) delete process.env.KMA_API_KEY;
  else process.env.KMA_API_KEY = savedKma;
  for (const { owner, name, original } of savedStorage) owner[name] = original;
  for (const [name, original] of Object.entries(savedConsole)) console[name] = original;
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  if (!process.exitCode) console.log(JSON.stringify({
    version: '5.56', pass: true, count: checks.length, tests: checks,
    liveKmaAuthentication: false, externalResponses: 'mocked; actual HTTP including raw chunked streams',
    keyValidation: 'trimmed printable ASCII, max 1024 characters; raw control characters rejected',
    bodyLimitBytes: 4096
  }, null, 2));
});
