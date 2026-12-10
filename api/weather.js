const { fetchKmaWeather } = require('../server/weather/kma');
const { fetchKmaWeatherBundle, fetchKmaWeatherPart, fetchKmaWeatherActualWithAws } = require('../server/weather/kma-bundle');
const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';
const CURRENT_FIELDS = 'temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,surface_pressure';
const MAX_JSON_BYTES = 4096;
const MAX_KMA_KEY_LENGTH = 1024;
const KMA_RESULT_CODES = new Set(['01', '02', '03', '04', '05', '10', '11', '12', '20', '22', '23', '29', '30', '31', '32', '99', '401', '403', '404']);
function numberParam(value, name, min, max) {
  if (value === undefined || value === null || Array.isArray(value) || String(value).trim() === '') throw new Error(`invalid ${name}`);
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) throw new Error(`invalid ${name}`);
  return number;
}
function sendJson(res, statusCode, body) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}
function requestError(code, status = 400) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  return error;
}
function hasSameOrigin(req) {
  const origin = req.headers && req.headers.origin;
  if (origin === undefined) return true;
  const host = req.headers && req.headers.host;
  if (typeof origin !== 'string' || typeof host !== 'string' || !host) return false;
  try {
    const parsed = new URL(origin);
    // Compare URL.host (including port), not a URL string or an untrusted forwarded host.
    return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password &&
      parsed.host.toLowerCase() === host.toLowerCase() && parsed.pathname === '/' && !parsed.search && !parsed.hash;
  } catch (_) { return false; }
}
async function readJsonBody(req) {
  const length = req.headers && req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(String(length)) || Number(length) > MAX_JSON_BYTES)) {
    throw requestError('payload_too_large', 413);
  }
  let raw = req.body;
  if (raw === undefined) {
    if (typeof req.on !== 'function') throw requestError('bad_request');
    raw = await new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      function cleanup() {
        req.removeListener('data', onData);
        req.removeListener('end', onEnd);
        req.removeListener('error', onError);
        req.removeListener('aborted', onError);
      }
      function onError() { cleanup(); reject(requestError('bad_request')); }
      function onData(chunk) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.length;
        if (size > MAX_JSON_BYTES) {
          cleanup();
          chunks.length = 0;
          req.resume(); // Drain without retaining the rest or destroying the HTTP response socket.
          reject(requestError('payload_too_large', 413));
        } else chunks.push(bytes);
      }
      function onEnd() { cleanup(); resolve(Buffer.concat(chunks, size)); }
      req.on('data', onData);
      req.once('end', onEnd);
      req.once('error', onError);
      req.once('aborted', onError);
    });
  }
  if (Buffer.isBuffer(raw) || typeof raw === 'string') {
    if (Buffer.byteLength(raw) > MAX_JSON_BYTES) throw requestError('payload_too_large', 413);
    try { raw = JSON.parse(raw.toString()); }
    catch (_) { throw requestError('invalid_json'); }
  } else if (raw && typeof raw === 'object') {
    let encoded;
    try { encoded = JSON.stringify(raw); }
    catch (_) { throw requestError('bad_request'); }
    if (typeof encoded !== 'string') throw requestError('bad_request');
    if (Buffer.byteLength(encoded) > MAX_JSON_BYTES) throw requestError('payload_too_large', 413);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw requestError('bad_request');
  return raw;
}
module.exports = async function weatherProxy(req, res) {
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }
  let query, apiKey;
  if (req.method === 'POST') {
    if (!hasSameOrigin(req)) return sendJson(res, 403, { error: 'forbidden_origin' });
    const contentType = req.headers && req.headers['content-type'];
    if (typeof contentType !== 'string' || contentType.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      return sendJson(res, 415, { error: 'unsupported_media_type' });
    }
    try { query = await readJsonBody(req); }
    catch (error) {
      if (typeof req.resume === 'function') req.resume();
      const code = ['payload_too_large', 'invalid_json', 'bad_request'].includes(error.code) ? error.code : 'bad_request';
      return sendJson(res, code === 'payload_too_large' ? 413 : 400, { error: code });
    }
    if (query.provider !== 'kma') return sendJson(res, 400, { error: 'invalid_provider' });
    apiKey = query.kmaApiKey;
    if (typeof apiKey !== 'string' || /[\u0000-\u001f\u007f-\u009f]/.test(apiKey)) {
      return sendJson(res, 400, { error: 'kma_invalid_key' });
    }
    apiKey = apiKey.trim();
    if (!apiKey || apiKey.length > MAX_KMA_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(apiKey)) {
      return sendJson(res, 400, { error: 'kma_invalid_key' });
    }
  } else {
    // GET remains environment-key-only; client authKey/kmaApiKey query values are ignored.
    query = req.query || Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
  }
  const provider = query.provider === undefined ? 'open-meteo' : query.provider;
  if (!['open-meteo', 'kma'].includes(provider)) return sendJson(res, 400, { error: 'invalid_provider' });
  let latitude, longitude, elevation = null;
  try {
    latitude = numberParam(query.latitude, 'latitude', -90, 90);
    longitude = numberParam(query.longitude, 'longitude', -180, 180);
  } catch (_) { return sendJson(res, 400, { error: 'invalid_coordinates' }); }
  if (query.elevation !== undefined && query.elevation !== null && String(query.elevation).trim() !== '') {
    try { elevation = numberParam(query.elevation, 'elevation', -500, 9000); }
    catch (_) { return sendJson(res, 400, { error: 'invalid_elevation' }); }
  }
  if (provider === 'kma') {
    try {
      // The personal key is request-local only. Never retry with the public environment key.
      const mode = String(query.kmaMode || '').toLowerCase();
      if (mode && !['actual', 'ultra', 'village', 'bundle'].includes(mode)) return sendJson(res, 400, { error: 'kma_invalid_request' });
      const options = { latitude, longitude, elevation, ...(req.method === 'POST' ? { apiKey } : {}) };
      if (mode === 'actual' && String(query.awsWind || '') === '1') return sendJson(res, 200, await fetchKmaWeatherActualWithAws(options));
      if (mode === 'actual') return sendJson(res, 200, await fetchKmaWeatherPart({ ...options, service: mode }));
      if (['ultra', 'village'].includes(mode)) return sendJson(res, 200, await fetchKmaWeatherPart({ ...options, service: mode }));
      return sendJson(res, 200, await (mode === 'bundle' ? fetchKmaWeatherBundle(options) : fetchKmaWeather(options)));
    } catch (error) {
      const allowed = ['kma_not_configured', 'kma_auth_error', 'kma_no_data', 'kma_upstream_error', 'kma_timeout', 'kma_out_of_area', 'kma_invalid_request'];
      const code = allowed.includes(error.code) ? error.code : 'kma_upstream_error';
      // 외부 응답 본문/요청 URL에는 인증키가 들어 있을 수 있으므로 그대로 기록하지 않는다.
      const status = code === 'kma_not_configured' ? 503 : code === 'kma_timeout' ? 504 : ['kma_out_of_area', 'kma_invalid_request'].includes(code) ? 400 : 502;
      const body = { error: code };
      if (Number.isInteger(error.upstreamStatus) && error.upstreamStatus >= 100 && error.upstreamStatus <= 599) body.upstreamStatus = error.upstreamStatus;
      if (KMA_RESULT_CODES.has(error.resultCode)) body.resultCode = error.resultCode;
      return sendJson(res, status, body);
    }
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const timezone = typeof query.timezone === 'string' && /^[A-Za-z_]+(?:\/[A-Za-z_]+)?$/.test(query.timezone) ? query.timezone : 'auto';
    const params = new URLSearchParams({
      latitude: String(latitude), longitude: String(longitude), current: CURRENT_FIELDS,
      hourly: 'precipitation_probability', temperature_unit: 'celsius', wind_speed_unit: 'ms',
      timezone, _t: String(Date.now())
    });
    const upstream = await fetch(`${OPEN_METEO_URL}?${params}`, { method: 'GET', cache: 'no-store', signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!upstream.ok) return sendJson(res, 502, { error: 'open_meteo_error', upstreamStatus: upstream.status });
    let payload;
    try { payload = await upstream.json(); }
    catch (_) { return sendJson(res, 502, { error: 'invalid_upstream_json' }); }
    if (!payload?.current || payload.error) return sendJson(res, 502, { error: 'invalid_upstream_data' });
    return sendJson(res, 200, { ...payload, provider: 'open-meteo', source: { id: 'open-meteo', name: 'Open-Meteo', kind: '현재 예보', attribution: 'Open-Meteo' } });
  } catch (error) {
    return sendJson(res, 502, { error: error.name === 'AbortError' ? 'weather_timeout' : 'weather_upstream_error' });
  } finally { clearTimeout(timeout); }
};
