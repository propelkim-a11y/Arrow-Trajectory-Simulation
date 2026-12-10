'use strict';

// Server only. Never bundle this module into the browser or log its request URL.
// Official contract and source links: ../../VERCEL-API-설정안내.md (app root).
const KMA_ENDPOINT = 'https://apihub.kma.go.kr/api/typ02/openApi/VilageFcstInfoService_2.0/getVilageFcst';
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const PUBLICATION_DELAY_MS = 20 * 60 * 1000;
// KMA는 인증 응답만 수 초 걸릴 수 있다. 본문까지 충분히 기다리되 함수 30초 상한보다 짧게 끝낸다.
const TOTAL_TIMEOUT_MS = 22000;
const ATTEMPT_TIMEOUT_MS = 10000;
const MAX_FORECAST_DISTANCE_MS = 3 * 60 * 60 * 1000;
const KNOWN_RESULT_CODES = new Set(['00', '01', '02', '03', '04', '05', '10', '11', '12', '20', '22', '23', '29', '30', '31', '32', '99', '401', '403', '404']);
const AUTH_CODES = new Set(['20', '29', '30', '31', '32', '401', '403']);
const RETRY_CODES = new Set(['01', '02', '03', '04', '05', '99']);
const FIELDS = Object.freeze({
  TMP: ['temperature_2m', -90, 60],
  REH: ['relative_humidity_2m', 0, 100],
  WSD: ['wind_speed_10m', 0, 150],
  VEC: ['wind_direction_10m', 0, 360],
  POP: ['precipitation_probability', 0, 100]
});
const MESSAGES = Object.freeze({
  kma_not_configured: '기상청 API 인증키가 서버에 설정되지 않았습니다.',
  kma_auth_error: '기상청 API 인증 또는 이용 권한을 확인해 주세요.',
  kma_no_data: '현재에 가까운 기상청 예보 자료가 없습니다.',
  kma_upstream_error: '기상청 API에서 유효한 응답을 받지 못했습니다.',
  kma_timeout: '기상청 API 응답 시간이 초과되었습니다.',
  kma_out_of_area: '기상청 단기예보 격자 범위를 벗어났습니다.',
  kma_invalid_request: '위경도 또는 조회 시각이 올바르지 않습니다.'
});

class KmaWeatherError extends Error {
  constructor(code, status, { upstreamStatus, resultCode, retryable = false } = {}) {
    super(MESSAGES[code] || MESSAGES.kma_upstream_error);
    this.name = 'KmaWeatherError';
    this.code = MESSAGES[code] ? code : 'kma_upstream_error';
    this.status = Number.isInteger(status) ? status : 502;
    this.retryable = retryable === true;
    // Never retain upstream text, URL, exception, resultMsg, or cause.
    if (Number.isInteger(upstreamStatus) && upstreamStatus >= 100 && upstreamStatus <= 599) {
      this.upstreamStatus = upstreamStatus;
    }
    if (KNOWN_RESULT_CODES.has(resultCode)) this.resultCode = resultCode;
  }
}

function finiteNumber(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function checkedDate(now) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new KmaWeatherError('kma_invalid_request', 400);
  }
  return now;
}

/** WGS84 latitude/longitude -> nearest 1-based DFS Lambert grid (5km). */
function latLonToGrid(latitude, longitude) {
  const lat = finiteNumber(latitude);
  const lon = finiteNumber(longitude);
  if (lat === null || lon === null || lat <= -90 || lat >= 90 || lon < -180 || lon > 180) {
    throw new KmaWeatherError('kma_invalid_request', 400);
  }
  const rad = Math.PI / 180;
  const slat1 = 30 * rad;
  const slat2 = 60 * rad;
  const re = 6371.00877 / 5;
  const sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) /
    Math.log(Math.tan(Math.PI / 4 + slat2 / 2) / Math.tan(Math.PI / 4 + slat1 / 2));
  const sf = Math.pow(Math.tan(Math.PI / 4 + slat1 / 2), sn) * Math.cos(slat1) / sn;
  const ro = re * sf / Math.pow(Math.tan(Math.PI / 4 + 38 * rad / 2), sn);
  const ra = re * sf / Math.pow(Math.tan(Math.PI / 4 + lat * rad / 2), sn);
  let theta = (lon - 126) * rad;
  if (theta > Math.PI) theta -= 2 * Math.PI;
  if (theta < -Math.PI) theta += 2 * Math.PI;
  theta *= sn;
  const nx = Math.floor(ra * Math.sin(theta) + 43 + 0.5);
  const ny = Math.floor(ro - ra * Math.cos(theta) + 136 + 0.5);
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < 1 || nx > 149 || ny < 1 || ny > 253) {
    throw new KmaWeatherError('kma_out_of_area', 400);
  }
  return { nx, ny };
}

function baseFromShiftedTime(shiftedMs) {
  const iso = new Date(shiftedMs).toISOString();
  return { base_date: iso.slice(0, 10).replace(/-/g, ''), base_time: iso.slice(11, 13) + '00' };
}

/** Latest 02/05/08/11/14/17/20/23 KST issuance with a 20-minute grace. */
function getKmaBaseTime(now = new Date()) {
  const shifted = new Date(checkedDate(now).getTime() + KST_OFFSET_MS - PUBLICATION_DELAY_MS);
  const hour = shifted.getUTCHours();
  const baseHour = Math.floor((hour - 2) / 3) * 3 + 2;
  shifted.setUTCHours(baseHour, 0, 0, 0); // negative hour automatically rolls into previous day
  return baseFromShiftedTime(shifted.getTime());
}

function parseForecastTime(fcstDate, fcstTime) {
  if (typeof fcstDate !== 'string' || typeof fcstTime !== 'string' ||
      !/^\d{8}$/.test(fcstDate) || !/^\d{4}$/.test(fcstTime)) return null;
  const stamp = `${fcstDate.slice(0, 4)}-${fcstDate.slice(4, 6)}-${fcstDate.slice(6, 8)}T${fcstTime.slice(0, 2)}:${fcstTime.slice(2, 4)}`;
  // Round-trip rejects invalid dates, 24:00, and minute/hour overflow.
  const timestamp = Date.parse(stamp + '+09:00');
  if (!Number.isFinite(timestamp)) return null;
  if (new Date(timestamp + KST_OFFSET_MS).toISOString().slice(0, 16) !== stamp) return null;
  return { time: stamp, timestamp };
}

function previousKmaBaseTime(base) {
  const parsed = base && parseForecastTime(base.base_date, base.base_time);
  if (!parsed) throw new KmaWeatherError('kma_invalid_request', 400);
  return baseFromShiftedTime(parsed.timestamp + KST_OFFSET_MS - 3 * 60 * 60 * 1000);
}

function parseKmaNumber(value, category) {
  const field = FIELDS[category];
  const number = finiteNumber(value);
  if (!field || number === null || Math.abs(number) >= 900 || number === -99 ||
      number < field[1] || number > field[2]) return null;
  return number;
}

function normalizeResultCode(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (!/^\d{1,3}$/.test(text)) return null;
  const normalized = text.length < 2 ? text.padStart(2, '0') : text;
  return KNOWN_RESULT_CODES.has(normalized) ? normalized : null;
}

function serviceError(rawCode, upstreamStatus) {
  const resultCode = normalizeResultCode(rawCode);
  if (AUTH_CODES.has(resultCode)) return new KmaWeatherError('kma_auth_error', 502, { resultCode, upstreamStatus });
  if (resultCode === '03') return new KmaWeatherError('kma_no_data', 502, { resultCode, upstreamStatus, retryable: true });
  return new KmaWeatherError('kma_upstream_error', 502, { resultCode, upstreamStatus, retryable: RETRY_CODES.has(resultCode) });
}

function payloadResultCode(payload) {
  // API허브 게이트웨이는 response.header 대신 result.status를 쓰기도 한다.
  return normalizeResultCode(payload?.response?.header?.resultCode ?? payload?.code ?? payload?.result?.status ?? payload?.result?.code);
}

/** Select a complete, same-time forecast group; POP alone may be null. */
function parseKmaWeather(payload, { now = new Date(), grid, base } = {}) {
  checkedDate(now);
  const response = payload && payload.response;
  const header = response && response.header;
  if (!header || normalizeResultCode(header.resultCode) !== '00') {
    throw serviceError(payloadResultCode(payload));
  }
  const body = response.body;
  const rawItems = body && body.items && body.items.item;
  const items = Array.isArray(rawItems) ? rawItems : (rawItems && typeof rawItems === 'object' ? [rawItems] : []);
  const groups = new Map();
  for (const item of items) {
    if (!item || !Object.prototype.hasOwnProperty.call(FIELDS, item.category)) continue;
    // Optional upstream metadata must agree if supplied. Never mix other grids/issuances.
    if (grid && ((item.nx !== undefined && finiteNumber(item.nx) !== grid.nx) ||
        (item.ny !== undefined && finiteNumber(item.ny) !== grid.ny))) continue;
    if (base && ((item.baseDate !== undefined && String(item.baseDate) !== base.base_date) ||
        (item.baseTime !== undefined && String(item.baseTime) !== base.base_time))) continue;
    const parsed = parseForecastTime(item.fcstDate, item.fcstTime);
    if (!parsed || Math.abs(parsed.timestamp - now.getTime()) > MAX_FORECAST_DISTANCE_MS) continue;
    let group = groups.get(parsed.time);
    if (!group) {
      group = { ...parsed, values: Object.create(null) };
      groups.set(parsed.time, group);
    }
    const value = parseKmaNumber(item.fcstValue, item.category);
    const old = group.values[item.category];
    // Conflicting duplicate records invalidate that category, rather than silently winning.
    group.values[item.category] = old === undefined || old === value ? value : null;
  }
  const complete = [...groups.values()].filter(({ values }) =>
    ['TMP', 'REH', 'WSD', 'VEC'].every(category => typeof values[category] === 'number'));
  complete.sort((a, b) => Math.abs(a.timestamp - now.getTime()) - Math.abs(b.timestamp - now.getTime()) || b.timestamp - a.timestamp);
  const selected = complete[0];
  if (!selected) throw new KmaWeatherError('kma_no_data', 502, { retryable: true });
  return {
    current: {
      time: selected.time,
      temperature_2m: selected.values.TMP,
      relative_humidity_2m: selected.values.REH,
      wind_speed_10m: selected.values.WSD,
      wind_direction_10m: selected.values.VEC,
      surface_pressure: null,
      precipitation_probability: selected.values.POP ?? null
    },
    current_units: {
      time: 'iso8601', temperature_2m: '°C', relative_humidity_2m: '%',
      wind_speed_10m: 'm/s', wind_direction_10m: '°', surface_pressure: 'hPa', precipitation_probability: '%'
    },
    timezone: 'Asia/Seoul',
    utc_offset_seconds: 32400,
    provider: 'kma',
    source: {
      id: 'kma', name: '기상청 API허브', kind: '단기예보', attribution: '기상청',
      is_forecast: true,
      description: '현재 관측이 아닌 현재에 가까운 시각의 단기 모델예보입니다. 기압은 제공하지 않습니다.',
      ...(grid ? { grid: { nx: grid.nx, ny: grid.ny } } : {}),
      ...(base ? { base_date: base.base_date, base_time: base.base_time } : {}),
      forecast_time: selected.time,
      timezone: 'Asia/Seoul',
      pressure_available: false
    }
  };
}

async function requestForecast(url, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  let timer;
  let terminalHttpError = null;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      // 오류 헤더를 받았다면 본문 지연으로 이미 확인한 HTTP 오류/재시도 정책을 바꾸지 않는다.
      reject(terminalHttpError || new KmaWeatherError('kma_timeout', 504, { retryable: true }));
      controller.abort();
    }, timeoutMs);
  });
  const operation = (async () => {
    const upstream = await fetchImpl(url, {
      method: 'GET', cache: 'no-store', redirect: 'manual',
      headers: { Accept: 'application/json' }, signal: controller.signal
    });
    const status = upstream && upstream.status;
    if (!upstream) throw new KmaWeatherError('kma_upstream_error', 502);
    let httpError = null;
    if (!upstream.ok) {
      const isAuth = status === 401 || status === 403;
      httpError = new KmaWeatherError(isAuth ? 'kma_auth_error' : 'kma_upstream_error', 502, {
        upstreamStatus: status, retryable: status === 408 || (status >= 500 && status <= 599)
      });
      terminalHttpError = httpError;
      // 인증키가 붙은 리다이렉트는 따라가지도, 응답 본문을 읽지도 않는다.
      if (status >= 300 && status < 400) throw httpError;
    }
    let text;
    try { text = await upstream.text(); }
    catch (_) {
      if (httpError) throw httpError;
      throw new KmaWeatherError('kma_upstream_error', 502, { upstreamStatus: status, retryable: true });
    }
    let payload;
    let resultCode = null;
    let isJson = false;
    try {
      payload = JSON.parse(text);
      isJson = true;
      resultCode = payloadResultCode(payload);
    } catch {
      // 오류 원문/메시지는 보관하지 않고 허용된 숫자 코드만 추출한다.
      const xmlCode = typeof text === 'string' && text.match(/<(resultCode|returnReasonCode)>\s*(\d{1,3})\s*<\/\1>/);
      if (xmlCode) resultCode = normalizeResultCode(xmlCode[2]);
    }
    if (httpError) {
      if (resultCode && resultCode !== '00') {
        // HTTP 인증 거부는 비재시도로 유지하되, 한도 등 다른 허용 숫자 코드도 진단에 보존한다.
        if (httpError.code === 'kma_auth_error') throw new KmaWeatherError('kma_auth_error', 502, { upstreamStatus: status, resultCode });
        throw serviceError(resultCode, status);
      }
      throw httpError;
    }
    if (!isJson) {
      if (resultCode && resultCode !== '00') throw serviceError(resultCode, status);
      throw new KmaWeatherError('kma_upstream_error', 502, { upstreamStatus: status, retryable: true });
    }
    return { payload, upstreamStatus: status };
  })();
  try {
    // Includes both headers and body, and still times out if a mock/faulty fetch ignores AbortSignal.
    return await Promise.race([operation, timeout]);
  } catch (error) {
    if (error instanceof KmaWeatherError) throw error;
    if (controller.signal.aborted || (error && error.name === 'AbortError')) {
      throw new KmaWeatherError('kma_timeout', 504, { retryable: true });
    }
    throw new KmaWeatherError('kma_upstream_error', 502, { retryable: true });
  } finally {
    clearTimeout(timer);
  }
}

/** Server-only Open-Meteo-compatible Celsius / m/s current forecast. Node 18+. */
async function fetchKmaWeather({ latitude, longitude, fetchImpl = fetch, now = new Date(), apiKey = process.env.KMA_API_KEY } = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new KmaWeatherError('kma_not_configured', 503);
  if (typeof fetchImpl !== 'function') throw new KmaWeatherError('kma_upstream_error', 502);
  const grid = latLonToGrid(latitude, longitude);
  let base = getKmaBaseTime(now);
  const deadline = Date.now() + TOTAL_TIMEOUT_MS;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new KmaWeatherError('kma_timeout', 504);
    const params = new URLSearchParams({
      pageNo: '1', numOfRows: '1000', dataType: 'JSON',
      base_date: base.base_date, base_time: base.base_time,
      nx: String(grid.nx), ny: String(grid.ny), authKey: apiKey.trim()
    });
    let upstreamStatus;
    try {
      const result = await requestForecast(`${KMA_ENDPOINT}?${params}`, fetchImpl, Math.min(ATTEMPT_TIMEOUT_MS, remaining));
      upstreamStatus = result.upstreamStatus;
      return parseKmaWeather(result.payload, { now, grid, base });
    } catch (error) {
      const safe = error instanceof KmaWeatherError ? error : new KmaWeatherError('kma_upstream_error', 502);
      if (Number.isInteger(upstreamStatus) && upstreamStatus >= 100 && upstreamStatus <= 599) safe.upstreamStatus = upstreamStatus;
      if (attempt === 1 || !safe.retryable) throw safe;
      // 자료가 없을 때만 이전 발표로 이동한다. 통신 지연 자체는 발표시각을 바꿔도 해결되지 않는다.
      if (safe.code === 'kma_no_data') base = previousKmaBaseTime(base);
    }
  }
  throw new KmaWeatherError('kma_upstream_error', 502);
}

module.exports = {
  fetchKmaWeather, latLonToGrid, getKmaBaseTime, previousKmaBaseTime,
  parseForecastTime, parseKmaNumber, parseKmaWeather, KmaWeatherError,
  KMA_ENDPOINT, TOTAL_TIMEOUT_MS, ATTEMPT_TIMEOUT_MS, requestForecast
};
