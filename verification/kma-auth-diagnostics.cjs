'use strict';
// v5.56 contract diagnostics: Node standard libraries only. No real credentials or external API calls.
// Run: node verification/kma-auth-diagnostics.cjs
// Always writes a complete report, continues after individual contract failures, exits 1 on failure.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const util = require('node:util');
const root = path.resolve(__dirname, '..');
const reportPath = path.join(__dirname, 'kma-auth-diagnostics-report.json');
const kma = require(path.join(root, 'server/weather/kma.js'));
const weatherHandler = require(path.join(root, 'api/weather.js'));
const apiSource = fs.readFileSync(path.join(root, 'api/weather.js'), 'utf8');
const uiSource = fs.readFileSync(path.join(root, 'ui.js'), 'utf8');
const servicesSource = fs.readFileSync(path.join(root, 'weather-services.js'), 'utf8');
const RESULT_CODES = ['00', '01', '02', '03', '04', '05', '10', '11', '12', '20', '22', '23', '29', '30', '31', '32', '99', '401', '403', '404'];
const ERROR_CODES = RESULT_CODES.filter(code => code !== '00');
const personalKey = 'fake-diag-personal+/=key-never-public';
const publicKey = 'fake-diag-server+/=key-never-public';
const queryKey = 'fake-diag-query+/=key-never-public';
const rawMessage = 'raw-diagnostic-message-must-never-escape';
const leakedUrl = 'https://leak.invalid/upstream?authKey=' + encodeURIComponent(personalKey);
const forbidden = [personalKey, publicKey, queryKey, rawMessage, leakedUrl, 'leak.invalid', ...[personalKey, publicKey, queryKey].flatMap(value => [encodeURIComponent(value), new URLSearchParams({ authKey: value }).toString().slice(8)])];
const nativeFetch = global.fetch;
const savedKma = process.env.KMA_API_KEY;
const tests = [];
const capturedLogs = [];
const originalConsole = {};
let server;
let base;
let apiReply;
let apiCalls = [];
let injectedFailure;
let handlerFailures = 0;
class ContractFailure extends Error {
  constructor(reason) { super('diagnostic_contract_failed'); this.reason = reason; }
}
function check(condition, reason) { if (!condition) throw new ContractFailure(reason); }
function equal(actual, expected, reason) { check(util.isDeepStrictEqual(actual, expected), reason); }
function noLeak(value) {
  const text = typeof value === 'string' ? value : util.inspect(value, { showHidden: true, depth: 12, getters: false });
  check(forbidden.every(token => !text.includes(token)), 'credentials_or_upstream_text_must_not_escape');
}
function safeError(error) {
  noLeak(error);
  for (const key of ['url', 'body', 'resultMsg', 'cause', 'payload', 'originalError']) {
    check(!Object.prototype.hasOwnProperty.call(error, key), 'unsafe_error_properties_must_not_be_retained');
  }
}
async function test(name, action) {
  try { await action(); tests.push({ name, pass: true }); }
  catch (error) {
    // Never serialize assertion actual/expected, error.message/stack, credentials, or upstream responses.
    tests.push({ name, pass: false, failure: error instanceof ContractFailure ? error.reason : 'unexpected_test_error' });
  }
}
async function rejected(action) {
  let error;
  try { await action(); } catch (caught) { error = caught; }
  check(Boolean(error), 'operation_must_reject');
  safeError(error);
  return error;
}
function header(code) { return { response: { header: { resultCode: code, resultMsg: rawMessage, url: leakedUrl } } }; }
function nested(code) { return { result: { status: code, message: rawMessage, url: leakedUrl } }; }
function mockResponse(status, payload, options = {}) {
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: () => options.html ? 'text/html' : 'application/json' },
    async text() {
      if (options.throwBody) throw new Error(rawMessage + leakedUrl);
      return typeof payload === 'string' ? payload : JSON.stringify(payload);
    }
  };
}
async function moduleFailure(status, payload, options = {}) {
  const calls = [];
  const error = await rejected(() => kma.fetchKmaWeather({
    latitude: 37.57, longitude: 126.98, apiKey: personalKey, now: new Date('2026-12-01T03:00:00Z'),
    fetchImpl: async (url, request) => {
      calls.push({ url, request });
      return mockResponse(status, payload, options);
    }
  }));
  return { error, calls };
}
function authError(error, status, resultCode) {
  equal(error.code, 'kma_auth_error', 'authentication_error_code_must_remain_compatible');
  if (status !== undefined) equal(error.upstreamStatus, status, 'error_must_retain_safe_upstream_status');
  if (resultCode !== undefined) equal(error.resultCode, resultCode, 'error_must_retain_safe_result_code');
}
function exactApi(body, expected) {
  noLeak(body);
  equal(body, expected, 'api_must_return_only_expected_safe_error_metadata');
}
function makeInjectedHandler() {
  const context = { module: { exports: {} }, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
    require(name) {
      check(['../server/weather/kma', '../server/weather/kma-bundle'].includes(name), 'api_vm_must_only_mock_kma_module');
      const fail = async () => { throw injectedFailure; };
      return name === '../server/weather/kma' ? { fetchKmaWeather: fail } : { fetchKmaWeatherBundle: fail, fetchKmaWeatherPart: fail };
    }
  };
  vm.runInNewContext(apiSource, context, { filename: 'api/weather.js', timeout: 2000 });
  return context.module.exports;
}
async function setupHttp() {
  const injected = makeInjectedHandler();
  global.fetch = async (input, options) => {
    const url = new URL(input);
    check(url.hostname === 'apihub.kma.go.kr', 'test_must_never_access_real_upstream');
    apiCalls.push({ key: url.searchParams.get('authKey'), request: options });
    return typeof apiReply === 'function' ? apiReply() : apiReply;
  };
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    req.query = Object.fromEntries(url.searchParams);
    const handler = url.pathname === '/api/injected' ? injected : weatherHandler;
    Promise.resolve(handler(req, res)).catch(() => {
      handlerFailures += 1;
      res.statusCode = 500;
      res.end('{"error":"internal_test_failure"}');
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  base = 'http://127.0.0.1:' + server.address().port;
}
async function request(route = '/api/weather', options = {}) {
  // Captured native fetch is used only for loopback. Production fetch is fully mocked above.
  check(route.startsWith('/api/'), 'http_test_routes_must_be_local');
  const response = await nativeFetch(base + route, { ...options, redirect: 'manual' });
  const text = await response.text();
  noLeak(text + JSON.stringify(Object.fromEntries(response.headers)));
  check((response.headers.get('cache-control') || '').includes('no-store'), 'api_errors_must_not_be_cached');
  return { status: response.status, body: JSON.parse(text) };
}
const query = '?provider=kma&latitude=37.57&longitude=126.98';
function post(route = '/api/weather') {
  return request(route, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'kma', latitude: 37.57, longitude: 126.98, kmaApiKey: personalKey }) });
}
function createClient(personal = false) {
  let fetchHandler;
  const calls = [];
  const storage = new Map();
  const context = {
    URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    location: { protocol: 'https:', hostname: 'diagnostics.example' },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) },
    fetch: async (url, options) => { calls.push({ url, options }); return fetchHandler(url, options); }
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(servicesSource, context, { filename: 'weather-services.js', timeout: 2000 });
  context.WeatherServices.setProvider('kma');
  if (personal) context.WeatherServices.setPersonalKmaKey(personalKey);
  const start = uiSource.indexOf('function weatherErrorMessage(');
  const end = uiSource.indexOf('function updateWeatherProviderHelp(', start);
  check(start >= 0 && end > start, 'ui_error_helpers_must_be_extractable_as_documented');
  vm.runInContext(uiSource.slice(start, end), context, { filename: 'ui-error-functions.js', timeout: 2000 });
  return {
    context, calls,
    setReply(body, status = 502) { fetchHandler = async () => ({ ok: false, status, json: async () => body }); },
    async failure(body, status = 502) {
      this.setReply(body, status);
      return rejected(() => context.fetchWeatherWithRetry('/api/weather' + query));
    },
    message(error) { const message = context.weatherErrorMessage(error); noLeak(message); return message; }
  };
}
function diagnostic(message, httpStatus, resultCode, keyKind) {
  check(message.includes('(') && message.includes(')'), 'ui_diagnostics_must_use_parenthetical_context');
  check(new RegExp('HTTP\\s*' + httpStatus).test(message), 'ui_diagnostics_must_include_safe_http_status');
  if (resultCode) check(new RegExp('KMA\\s*' + resultCode).test(message), 'ui_diagnostics_must_include_safe_kma_code');
  check(keyKind === 'personal' ? /개인\s*키/.test(message) : /공용\s*키/.test(message), 'ui_diagnostics_must_identify_key_source');
}
async function run() {
  // Preserve server logs for leak checking without ever printing raw messages.
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
    originalConsole[method] = console[method];
    console[method] = (...args) => capturedLogs.push(util.format(...args));
  }
  await test('01 module: header authentication codes retain compatible error.code and safe codes', async () => {
    for (const code of ['20', '29', '30', '31', '32', '401', '403']) {
      const error = await rejected(() => kma.parseKmaWeather(header(code)));
      authError(error, undefined, code);
    }
  });
  await test('02 module: top-level code and nested result.status JSON are recognized', async () => {
    for (const payload of [{ code: 30, message: rawMessage }, nested(401)]) {
      const error = await rejected(() => kma.parseKmaWeather(payload));
      authError(error, undefined, payload.code ? '30' : '401');
    }
  });
  await test('03 module: HTTP 403 plus KMA 32 is authenticated once with numeric diagnostics', async () => {
    const { error, calls } = await moduleFailure(403, header('32'));
    authError(error, 403, '32'); equal(calls.length, 1, 'authentication_errors_must_not_retry');
  });
  await test('04 module: HTTP 401/403 bodies preserve safe diagnostic codes 20/30/31/32/22', async () => {
    for (const [status, code] of [[401, '20'], [403, '30'], [401, '31'], [403, '32'], [403, '22']]) {
      const payload = code === '31' ? { code, message: rawMessage } : header(code);
      const { error, calls } = await moduleFailure(status, payload);
      authError(error, status, code); equal(calls.length, 1, 'authentication_errors_must_not_retry');
    }
  });
  await test('05 module: HTTP 200 nested status 401 is a single authentication failure', async () => {
    const { error, calls } = await moduleFailure(200, nested(401));
    authError(error, 200, '401'); equal(calls.length, 1, 'nested_authentication_errors_must_not_retry');
  });
  await test('06 module: HTTP 200 XML numeric code 32 retains safe status and code', async () => {
    const { error, calls } = await moduleFailure(200, '<error><returnReasonCode>32</returnReasonCode><returnAuthMsg>' + rawMessage + personalKey + '</returnAuthMsg></error>');
    authError(error, 200, '32'); equal(calls.length, 1, 'xml_authentication_errors_must_not_retry');
  });
  await test('07 module: service code 22 remains kma_upstream_error and retains HTTP 200', async () => {
    const { error, calls } = await moduleFailure(200, header('22'));
    equal(error.code, 'kma_upstream_error', 'quota_error_code_must_remain_compatible');
    equal(error.resultCode, '22', 'quota_error_must_retain_safe_code');
    equal(error.upstreamStatus, 200, 'service_errors_must_retain_http_200');
    equal(calls.length, 1, 'quota_errors_must_not_retry');
  });
  await test('08 module: HTML HTTP 403 remains authentication error without raw body', async () => {
    const { error, calls } = await moduleFailure(403, '<html>' + rawMessage + personalKey + '</html>', { html: true });
    authError(error, 403); check(error.resultCode === undefined, 'html_must_not_fabricate_result_code');
    equal(calls.length, 1, 'html_authentication_errors_must_not_retry');
  });
  await test('09 module: body-read exceptions preserve original HTTP authentication failure', async () => {
    for (const status of [401, 403]) {
      const { error, calls } = await moduleFailure(status, null, { throwBody: true });
      authError(error, status); equal(calls.length, 1, 'body_read_failures_must_not_retry_authentication');
    }
  });
  await test('10 module: non-JSON and unknown or normal codes cannot replace HTTP auth errors', async () => {
    for (const payload of ['not-json ' + rawMessage, header('777'), { code: personalKey }, header('00'), nested('999')]) {
      const { error, calls } = await moduleFailure(403, payload);
      authError(error, 403); check(error.resultCode === undefined, 'unknown_or_success_codes_must_not_be_error_metadata');
      equal(calls.length, 1, 'invalid_authentication_bodies_must_not_retry');
    }
  });
  await test('11 module: HTTP 302 is requested with manual redirect and is not followed', async () => {
    const { error, calls } = await moduleFailure(302, rawMessage + leakedUrl);
    equal(error.code, 'kma_upstream_error', 'redirect_must_be_an_upstream_error');
    equal(error.upstreamStatus, 302, 'redirect_status_must_be_retained');
    equal(calls.length, 1, 'redirect_must_not_be_followed_or_retried');
    equal(calls[0].request.redirect, 'manual', 'fetch_must_disable_automatic_redirects');
  });
  await test('12 module: thrown network URL/message/cause are sanitized on both attempts', async () => {
    let calls = 0;
    const error = await rejected(() => kma.fetchKmaWeather({ latitude: 37.57, longitude: 126.98, apiKey: personalKey,
      fetchImpl: async () => { calls++; throw new Error(rawMessage + leakedUrl, { cause: personalKey }); } }));
    equal(error.code, 'kma_upstream_error', 'network_errors_must_be_safely_classified');
    equal(calls, 2, 'network_retry_budget_must_remain_two_attempts');
  });
  await setupHttp();
  process.env.KMA_API_KEY = publicKey;
  await test('13 HTTP API: GET ignores query credentials and returns only auth/status/code', async () => {
    apiCalls = []; apiReply = mockResponse(403, header('32'));
    const response = await request('/api/weather' + query + '&authKey=' + encodeURIComponent(queryKey) + '&kmaApiKey=' + encodeURIComponent(queryKey));
    equal(response.status, 502, 'upstream_authentication_must_use_compatible_api_http_status');
    exactApi(response.body, { error: 'kma_auth_error', upstreamStatus: 403, resultCode: '32' });
    equal(apiCalls.map(call => call.key), [publicKey], 'get_must_use_server_key_once_and_ignore_query_keys');
  });
  await test('14 HTTP API: HTTP 200 header service error exports upstreamStatus 200', async () => {
    apiCalls = []; apiReply = mockResponse(200, header('30'));
    const response = await request('/api/weather' + query);
    exactApi(response.body, { error: 'kma_auth_error', upstreamStatus: 200, resultCode: '30' });
    equal(apiCalls.length, 1, 'api_service_authentication_errors_must_not_retry');
  });
  await test('15 HTTP API: HTTP 200 nested result.status 401 is safely diagnosed', async () => {
    apiCalls = []; apiReply = mockResponse(200, nested(401));
    const response = await request('/api/weather' + query);
    exactApi(response.body, { error: 'kma_auth_error', upstreamStatus: 200, resultCode: '401' });
    equal(apiCalls.length, 1, 'api_nested_authentication_errors_must_not_retry');
  });
  await test('16 HTTP API: HTML 403 exports safe status without raw body or invented code', async () => {
    apiCalls = []; apiReply = mockResponse(403, '<html>' + rawMessage + personalKey + '</html>', { html: true });
    const response = await request('/api/weather' + query);
    exactApi(response.body, { error: 'kma_auth_error', upstreamStatus: 403 });
    equal(apiCalls.length, 1, 'api_html_authentication_errors_must_not_retry');
  });
  await test('17 HTTP API: personal POST wins over query/public key and never auto-falls-back', async () => {
    apiCalls = []; apiReply = mockResponse(403, header('32'));
    const response = await post('/api/weather' + query + '&kmaApiKey=' + encodeURIComponent(queryKey));
    exactApi(response.body, { error: 'kma_auth_error', upstreamStatus: 403, resultCode: '32' });
    equal(apiCalls.map(call => call.key), [personalKey], 'personal_key_must_be_used_once_without_public_fallback');
  });
  await test('18 HTTP API: query-only key cannot substitute a missing public environment key', async () => {
    delete process.env.KMA_API_KEY; apiCalls = [];
    try {
      const response = await request('/api/weather' + query + '&authKey=' + encodeURIComponent(queryKey) + '&kmaApiKey=' + encodeURIComponent(queryKey));
      equal(response.status, 503, 'missing_server_key_must_be_503');
      exactApi(response.body, { error: 'kma_not_configured' });
      equal(apiCalls.length, 0, 'query_only_keys_must_not_trigger_upstream_calls');
    } finally { process.env.KMA_API_KEY = publicKey; }
  });
  await test('19 HTTP API: complete safe result-code allowlist and integer status bounds pass through', async () => {
    for (const [index, code] of ERROR_CODES.entries()) {
      const upstreamStatus = [100, 200, 599][index % 3];
      injectedFailure = Object.assign(new Error(rawMessage), { code: 'kma_auth_error', upstreamStatus, resultCode: code, resultMsg: rawMessage, body: personalKey, url: leakedUrl, cause: personalKey });
      const response = await request('/api/injected' + query);
      exactApi(response.body, { error: 'kma_auth_error', upstreamStatus, resultCode: code });
    }
  });
  await test('20 HTTP API: arbitrary metadata and success 00 are filtered instead of exposed', async () => {
    for (const [upstreamStatus, resultCode] of [[99, '32'], [600, '32'], [403.5, '32'], ['403', '32'], [403, 32], [403, '777'], [403, '00'], [403, personalKey], [403, { toString: () => '32' }]]) {
      injectedFailure = { code: 'kma_auth_error', upstreamStatus, resultCode, message: rawMessage, resultMsg: rawMessage, body: personalKey, url: leakedUrl, cause: personalKey };
      const expected = { error: 'kma_auth_error' };
      if (Number.isInteger(upstreamStatus) && upstreamStatus >= 100 && upstreamStatus <= 599) expected.upstreamStatus = upstreamStatus;
      if (typeof resultCode === 'string' && ERROR_CODES.includes(resultCode)) expected.resultCode = resultCode;
      exactApi((await request('/api/injected' + query)).body, expected);
    }
    injectedFailure = { code: personalKey, upstreamStatus: '403', resultCode: rawMessage, message: leakedUrl };
    exactApi((await request('/api/injected' + query)).body, { error: 'kma_upstream_error' });
    equal(handlerFailures, 0, 'local_api_handlers_must_not_crash');
  });
  await test('21 VM client: POST sets personal source, whitelists 403/32 and does not retry', async () => {
    const client = createClient(true);
    const error = await client.failure({ error: 'kma_auth_error', upstreamStatus: 403, resultCode: '32', keySource: 'server', message: rawMessage, resultMsg: rawMessage, url: leakedUrl, body: personalKey, cause: personalKey });
    authError(error, 403, '32'); equal(error.keySource, 'personal', 'post_errors_must_identify_personal_key');
    equal(client.calls.length, 1, 'client_must_not_retry_kma_authentication');
    equal(client.calls[0].options.method, 'POST', 'personal_client_must_use_post');
    check(!client.calls[0].url.includes(personalKey), 'client_request_url_must_not_contain_personal_key');
  });
  await test('22 VM client: KMA GET sets server source and preserves safe 401/31', async () => {
    const client = createClient();
    const error = await client.failure({ error: 'kma_auth_error', upstreamStatus: 401, resultCode: '31', keySource: 'personal' });
    authError(error, 401, '31'); equal(error.keySource, 'server', 'get_kma_errors_must_identify_server_key');
    equal(client.calls.length, 1, 'server_key_authentication_must_not_retry_in_client');
    equal(client.calls[0].options.method, 'GET', 'server_key_client_must_use_get');
  });
  await test('23 VM client: metadata allowlist rejects arbitrary strings/numbers and success 00', async () => {
    const client = createClient();
    for (const resultCode of ERROR_CODES) {
      const error = await client.failure({ error: 'kma_auth_error', upstreamStatus: 403, resultCode });
      equal(error.resultCode, resultCode, 'client_must_accept_whitelisted_string_result_codes');
    }
    for (const [upstreamStatus, resultCode] of [[99, '777'], [600, personalKey], ['403', 32], [403.5, '00'], [null, null]]) {
      const error = await client.failure({ error: 'kma_auth_error', upstreamStatus, resultCode });
      check(error.upstreamStatus === undefined, 'client_must_drop_invalid_upstream_status');
      check(error.resultCode === undefined, 'client_must_drop_invalid_or_success_result_code');
    }
  });
  await test('24 VM UI: codes 20/30/31 distinguish access denied, unregistered, expired key', async () => {
    const client = createClient(true);
    const meanings = { '20': /접근.*(거부|권한)|이용.*(거부|권한)/, '30': /미등록|등록되지|등록되지 않은|등록.*않/, '31': /기간.*(만료|지났)|만료/ };
    const messages = [];
    for (const code of ['20', '30', '31']) {
      const message = client.message({ code: 'kma_auth_error', upstreamStatus: 403, resultCode: code, keySource: 'personal' });
      check(meanings[code].test(message), 'ui_must_distinguish_specific_authentication_reason');
      diagnostic(message, 403, code, 'personal'); messages.push(message);
    }
    equal(new Set(messages).size, 3, 'authentication_reasons_must_have_distinct_guidance');
  });
  await test('25 VM UI: code 32 explains unregistered Vercel server IP rather than mobile IP', async () => {
    const client = createClient(true);
    const message = client.message({ code: 'kma_auth_error', upstreamStatus: 403, resultCode: '32', keySource: 'personal' });
    check(/IP/i.test(message) && /서버/.test(message) && /Vercel/i.test(message), 'ip_code_must_identify_vercel_server_ip');
    check(/미등록|등록되지|등록.*않/.test(message), 'ip_code_must_explain_unregistered_ip');
    check(/휴대|휴대폰|휴대전화|스마트폰|모바일/.test(message) && /아닌|아니라|아닙|아니|말고/.test(message), 'ip_guidance_must_not_tell_users_to_register_mobile_ip');
    diagnostic(message, 403, '32', 'personal');
  });
  await test('26 VM UI: code 22 clearly explains call quota and public-key diagnostics', async () => {
    const client = createClient();
    const message = client.message({ code: 'kma_upstream_error', upstreamStatus: 200, resultCode: '22', keySource: 'server' });
    check(/호출|요청/.test(message) && /한도|제한|초과/.test(message), 'quota_code_must_explain_call_limit');
    diagnostic(message, 200, '22', 'server');
  });
  await test('27 VM UI: 401/403 without code stays uncertain and old-server errors remain useful', async () => {
    const client = createClient();
    for (const status of [401, 403]) {
      const message = client.message({ code: 'kma_auth_error', upstreamStatus: status, keySource: 'server' });
      check(/인증|접근|권한/.test(message), 'unknown_http_authentication_must_have_generic_access_guidance');
      check(/확정|단정|구분|알 수|확인.*필요|원인.*확인|판단|판별|상태.*만으로/.test(message), 'http_status_alone_must_not_claim_a_specific_root_cause');
      check(!/기간.*만료|미등록 키|서버 IP 미등록/.test(message), 'unknown_http_authentication_must_not_claim_specific_key_failure');
      diagnostic(message, status, null, 'server');
    }
    const legacyError = await client.failure({ error: 'kma_auth_error' });
    const legacy = client.message(legacyError);
    check(/인증키|인증.*키/.test(legacy) && /이용.*권한|권한/.test(legacy), 'legacy_error_must_keep_generic_key_and_permission_guidance');
  });
  await test('28 VM UI: direct hostile metadata is not printed and all captured logs are safe', async () => {
    const client = createClient();
    for (const metadata of [
      { upstreamStatus: 987, resultCode: '777', keySource: personalKey },
      { upstreamStatus: personalKey, resultCode: rawMessage, keySource: leakedUrl },
      { upstreamStatus: '403', resultCode: 32, keySource: 'untrusted-key-source' },
      { upstreamStatus: 403.5, resultCode: '00', keySource: 'untrusted-key-source' }
    ]) {
      const message = client.message({ code: 'kma_auth_error', ...metadata, message: rawMessage, resultMsg: rawMessage, body: personalKey, url: leakedUrl });
      check(!/987|777|untrusted-key-source|HTTP\s*403\.5|KMA\s*00/.test(message), 'ui_must_not_echo_untrusted_metadata');
      if (typeof metadata.upstreamStatus !== 'number') check(!/HTTP\s*403/.test(message), 'ui_formatter_must_not_coerce_string_status');
      if (typeof metadata.resultCode !== 'string') check(!/KMA\s*32/.test(message), 'ui_formatter_must_not_coerce_numeric_result_code');
    }
    noLeak(capturedLogs.join('\n'));
  });
}
async function finish() {
  global.fetch = nativeFetch;
  if (savedKma === undefined) delete process.env.KMA_API_KEY; else process.env.KMA_API_KEY = savedKma;
  if (server && server.listening) await new Promise(resolve => { server.close(resolve); if (typeof server.closeAllConnections === 'function') server.closeAllConnections(); });
  for (const [method, fn] of Object.entries(originalConsole)) console[method] = fn;
  const pass = tests.length === 28 && tests.every(item => item.pass);
  const report = {
    version: '5.56', pass, count: tests.length, passed: tests.filter(item => item.pass).length,
    mode: 'Node standard libraries; mocked upstream fetch + real loopback HTTP + extracted VM client',
    liveKmaAuthentication: false, tests,
    limitations: [
      '실제 기상청 인증 미확인: 모든 키는 가짜이며 외부 기상청 API를 호출하지 않았습니다.',
      '로컬 HTTP 라우팅은 실제 수행하지만 상류 응답과 예외는 mock입니다.',
      'UI 오류 함수와 WeatherServices를 VM에서 실행했으며 브라우저 DOM·실기기·실제 Vercel IP 등록 상태는 검사하지 않았습니다.',
      '인증·메타데이터 계약 검사이며 실제 네트워크 지연과 총 타임아웃 길이는 측정하지 않았습니다.',
      '보고서는 이 스크립트의 최신 실행 결과이며 실제 계정의 인증 거부 원인이나 해결 여부를 확인한 결과가 아닙니다.'
    ]
  };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ version: report.version, pass, count: report.count, passed: report.passed, tests }, null, 2));
  process.exitCode = pass ? 0 : 1;
}
run().catch(error => {
  tests.push({ name: 'diagnostic harness setup', pass: false, failure: error instanceof ContractFailure ? error.reason : 'unexpected_harness_error' });
}).then(finish).catch(() => {
  // Do not print raw exceptions, even when report writing or cleanup itself fails.
  process.stderr.write('KMA diagnostic harness could not safely finish.\n');
  process.exitCode = 1;
});
