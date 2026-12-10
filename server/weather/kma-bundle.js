'use strict';

// 서버 전용. 키·요청 URL·상류 원문은 반환/로그/캐시에 넣지 않는다.
const {
  latLonToGrid, getKmaBaseTime, previousKmaBaseTime, parseForecastTime,
  KmaWeatherError, requestForecast, TOTAL_TIMEOUT_MS, ATTEMPT_TIMEOUT_MS
} = require('./kma');
const { fetchAwsWind } = require('./aws-wind');
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const ENDPOINTS = Object.freeze({
  actual: 'https://apihub.kma.go.kr/api/typ02/openApi/VilageFcstInfoService_2.0/getUltraSrtNcst',
  ultra: 'https://apihub.kma.go.kr/api/typ02/openApi/VilageFcstInfoService_2.0/getUltraSrtFcst',
  village: 'https://apihub.kma.go.kr/api/typ02/openApi/VilageFcstInfoService_2.0/getVilageFcst'
});
const OPERATIONS = Object.freeze({ actual: 'getUltraSrtNcst', ultra: 'getUltraSrtFcst', village: 'getVilageFcst' });
const RESULT_CODES = new Set(['00', '01', '02', '03', '04', '05', '10', '11', '12', '20', '22', '23', '29', '30', '31', '32', '99', '401', '403', '404']);
const AUTH_CODES = new Set(['20', '29', '30', '31', '32', '401', '403']);
const FIELDS = Object.freeze({
  T1H: ['temperature_2m', -90, 60], TMP: ['temperature_2m', -90, 60],
  REH: ['relative_humidity_2m', 0, 100], WSD: ['wind_speed_10m', 0, 150],
  VEC: ['wind_direction_10m', 0, 360], POP: ['precipitation_probability', 0, 100],
  RN1: ['precipitation', 0, 899], PCP: ['precipitation', 0, 899],
  PTY: ['precipitation_type', 0, 7], SKY: ['sky_code', 1, 4],
  TMN: ['temperature_min', -90, 60], TMX: ['temperature_max', -90, 60],
  UUU: ['wind_u', -150, 150], VVV: ['wind_v', -150, 150]
});
const REQUIRED = ['temperature_2m', 'relative_humidity_2m', 'wind_speed_10m', 'wind_direction_10m'];
const ACTUAL_CATEGORIES = new Set(['T1H', 'REH', 'WSD', 'VEC', 'RN1', 'PTY', 'UUU', 'VVV']);

function checkedDate(now) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new KmaWeatherError('kma_invalid_request', 400);
  return now;
}
function baseFromMs(timestamp) {
  const iso = new Date(timestamp + KST_OFFSET_MS).toISOString();
  return { base_date: iso.slice(0, 10).replace(/-/g, ''), base_time: iso.slice(11, 16).replace(':', '') };
}
function actualBaseTime(now = new Date()) {
  // 현재 API허브 4.1 화면의 10분 단위 안내 적용. 10분 여유는 앱의 조회 정책이다.
  return baseFromMs(Math.floor((checkedDate(now).getTime() - 10 * MINUTE_MS) / (10 * MINUTE_MS)) * 10 * MINUTE_MS);
}
function ultraBaseTime(now = new Date()) {
  // 매시30분 발표, 매시45분 이후 제공. 현재 시각에서 15분 여유.
  const shifted = new Date(checkedDate(now).getTime() + KST_OFFSET_MS - 15 * MINUTE_MS);
  if (shifted.getUTCMinutes() < 30) shifted.setUTCHours(shifted.getUTCHours() - 1);
  shifted.setUTCMinutes(30, 0, 0);
  return baseFromMs(shifted.getTime() - KST_OFFSET_MS);
}
function resultCode(payload) {
  const raw = payload?.response?.header?.resultCode ?? payload?.resultCode ?? payload?.code ?? payload?.result?.status ?? payload?.result?.code;
  if (!['number', 'string'].includes(typeof raw) || !/^\d{1,3}$/.test(String(raw).trim())) return null;
  const code = String(raw).trim().padStart(2, '0');
  return RESULT_CODES.has(code) ? code : null;
}
function number(value, category) {
  if (!['string', 'number'].includes(typeof value) || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(String(value).trim())) return null;
  const n = Number(value), field = FIELDS[category];
  if (!field || !Number.isFinite(n) || Math.abs(n) >= 900 || n === -99 || n < field[1] || n > field[2]) return null;
  if (['PTY', 'SKY'].includes(category) && !Number.isInteger(n)) return null;
  return n;
}
function groupsFromItems(items, actual = false, { grid, base, now } = {}) {
  const groups = new Map();
  for (const item of items) {
    if (!item || !Object.hasOwn(FIELDS, item.category)) continue;
    if (actual && !ACTUAL_CATEGORIES.has(item.category)) continue;
    if (grid && ((item.nx !== undefined && Number(item.nx) !== grid.nx) || (item.ny !== undefined && Number(item.ny) !== grid.ny))) continue;
    if (base && ((item.baseDate !== undefined && String(item.baseDate) !== base.base_date) || (item.baseTime !== undefined && String(item.baseTime) !== base.base_time))) continue;
    const parsed = actual ? parseForecastTime(String(item.baseDate || ''), String(item.baseTime || '')) : parseForecastTime(String(item.fcstDate || ''), String(item.fcstTime || ''));
    if (!parsed) continue;
    if (now && (actual ? parsed.timestamp > now.getTime() || now.getTime() - parsed.timestamp > 90 * MINUTE_MS : parsed.timestamp < now.getTime() - 60 * MINUTE_MS || parsed.timestamp > now.getTime() + 5 * 24 * 60 * MINUTE_MS)) continue;
    let group = groups.get(parsed.time);
    if (!group) { group = { ...parsed, values: Object.create(null), conflicts: new Set() }; groups.set(parsed.time, group); }
    const category = item.category, value = number(actual ? item.obsrValue : item.fcstValue, category);
    if (group.conflicts.has(category)) continue;
    if (Object.hasOwn(group.values, category) && group.values[category] !== value) {
      group.values[category] = null;
      group.conflicts.add(category); // 추가 중복 행이 와도 무효화된 값을 복원하지 않는다.
    } else group.values[category] = value;
  }
  return [...groups.values()].sort((a, b) => a.timestamp - b.timestamp);
}
function mapGroup(group) {
  const mapped = { time: group.time };
  for (const key of new Set(Object.values(FIELDS).map(field => field[0]))) mapped[key] = null;
  for (const [category, field] of Object.entries(FIELDS)) if (group.values[category] !== undefined) mapped[field[0]] = group.values[category];
  mapped.surface_pressure = null;
  return mapped;
}
function parseBody(payload, service, { now, base, grid }) {
  const code = resultCode(payload);
  if (code !== '00') throw new KmaWeatherError(AUTH_CODES.has(code) ? 'kma_auth_error' : code === '03' ? 'kma_no_data' : 'kma_upstream_error', 502, { resultCode: code, upstreamStatus: 200, retryable: ['01', '02', '03', '04', '05', '99'].includes(code) });
  const raw = payload?.response?.body?.items?.item;
  const groups = groupsFromItems(Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [], service === 'actual', { now, base, grid }).map(mapGroup);
  if (!groups.length) throw new KmaWeatherError('kma_no_data', 502, { retryable: true });
  if (service === 'actual') {
    // 풍향·풍속은 반드시 같은 발표본의 실제 관측값. 예보/다른 시간대 혼합 금지.
    const current = groups.find(group => REQUIRED.every(key => group[key] !== null));
    if (!current) throw new KmaWeatherError('kma_no_data', 502, { retryable: true });
    return { current, groups };
  }
  return { groups };
}
function previousBase(base, service) {
  const parsed = parseForecastTime(base.base_date, base.base_time);
  if (service === 'village') return previousKmaBaseTime(base);
  if (service === 'ultra') return baseFromMs(parsed.timestamp - 60 * MINUTE_MS);
  // 공식 가이드의 정시 제공 설명과 병행 지원. 정시 요청도 자료가 없으면 이전 정시 한 번만.
  const hour = Math.floor(parsed.timestamp / (60 * MINUTE_MS)) * 60 * MINUTE_MS;
  return baseFromMs(hour === parsed.timestamp ? hour - 60 * MINUTE_MS : hour);
}
async function fetchKmaWeatherPart({ service, latitude, longitude, fetchImpl = fetch, now = new Date(), apiKey = process.env.KMA_API_KEY, timeoutMs = TOTAL_TIMEOUT_MS } = {}) {
  if (!Object.hasOwn(ENDPOINTS, service)) throw new KmaWeatherError('kma_invalid_request', 400);
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new KmaWeatherError('kma_not_configured', 503);
  if (typeof fetchImpl !== 'function') throw new KmaWeatherError('kma_upstream_error', 502);
  checkedDate(now);
  const grid = latLonToGrid(latitude, longitude);
  let base = service === 'actual' ? actualBaseTime(now) : service === 'ultra' ? ultraBaseTime(now) : getKmaBaseTime(now);
  const deadline = Date.now() + Math.max(1, Math.min(TOTAL_TIMEOUT_MS, Number(timeoutMs) || TOTAL_TIMEOUT_MS));
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new KmaWeatherError('kma_timeout', 504);
    const params = new URLSearchParams({ pageNo: '1', numOfRows: service === 'village' ? '2000' : '1000', dataType: 'JSON', ...base, nx: String(grid.nx), ny: String(grid.ny), authKey: apiKey.trim() });
    try {
      const { payload } = await requestForecast(`${ENDPOINTS[service]}?${params}`, fetchImpl, Math.min(ATTEMPT_TIMEOUT_MS, remaining));
      const parsed = parseBody(payload, service, { now, base, grid });
      const source = {
        id: 'kma', name: '기상청 API허브', kind: service === 'actual' ? '4.1 초단기실황' : service === 'ultra' ? '4.2 초단기예보' : '4.3 단기예보',
        attribution: '기상청', operation: OPERATIONS[service], base_date: base.base_date, base_time: base.base_time,
        grid, timezone: 'Asia/Seoul', pressure_available: false, is_forecast: service !== 'actual'
      };
      if (service === 'actual') Object.assign(source, {
        current_operation: OPERATIONS.actual, wind_operation: OPERATIONS.actual, wind_is_observation: true,
        wind_time: parsed.current.time, retrieved_at: checkedDate(now).toISOString(),
        description: '5km 격자 대표 AWS 관측 · 풍향은 불어오는 방향 · 활터 현장 순간풍과 차이가 날 수 있습니다.'
      });
      return service === 'actual' ? { provider: 'kma', kmaPart: service, current: parsed.current, source } : { provider: 'kma', kmaPart: service, hourly: parsed.groups, source };
    } catch (error) {
      const safe = error instanceof KmaWeatherError ? error : new KmaWeatherError('kma_upstream_error', 502);
      if (attempt === 1 || !safe.retryable || Date.now() >= deadline) throw safe;
      if (safe.code === 'kma_no_data') base = previousBase(base, service);
    }
  }
  throw new KmaWeatherError('kma_upstream_error', 502);
}
async function fetchKmaWeatherActualWithAws(options = {}) {
  let aws = null;
  try {
    // 새로고침·실황 갱신에서는 AWS 1분자료를 먼저 적용한다.
    aws = await fetchAwsWind(options);
  } catch (awsError) {
    const actual = await fetchKmaWeatherPart({ ...options, service: 'actual' });
    return { ...actual, source: { ...actual.source, aws_fallback: true, aws_error: awsError?.code || 'aws_upstream_error' } };
  }

  // AWS가 풍향·풍속과 TA·HM·PA를 모두 갖고 있으면 KMA 4.1을 기다리지 않고 즉시 반환한다.
  // 실시간 바람과 공기밀도 표시가 KMA 보완 조회 지연에 막히지 않게 한다.
  if (aws.current.temperature_2m !== null && aws.current.relative_humidity_2m !== null && aws.current.surface_pressure !== null) {
    return aws;
  }

  try {
    // AWS의 풍향·풍속·관측시각은 항상 우선한다. KMA는 AWS 결측 환경값만 보완한다.
    const actual = await fetchKmaWeatherPart({ ...options, service: 'actual' });
    const current = {
      ...actual.current,
      ...aws.current,
      temperature_2m: aws.current.temperature_2m ?? actual.current.temperature_2m,
      relative_humidity_2m: aws.current.relative_humidity_2m ?? actual.current.relative_humidity_2m,
      surface_pressure: aws.current.surface_pressure ?? actual.current.surface_pressure
    };
    const kmaEnvironmentFallback = aws.current.temperature_2m === null || aws.current.relative_humidity_2m === null || aws.current.surface_pressure === null;
    return { ...actual, current, source: { ...aws.source, ...(kmaEnvironmentFallback ? { kma_environment_fallback: true } : {}) } };
  } catch (kmaError) {
    // AWS가 필수 환경값까지 갖고 있으면 KMA 지연·실패와 관계없이 AWS 자료를 표시한다.
    if (aws.current.temperature_2m !== null && aws.current.relative_humidity_2m !== null) {
      return { ...aws, source: { ...aws.source, kma_fallback: true, kma_error: kmaError?.code || 'kma_upstream_error' } };
    }
    throw kmaError;
  }
}
function mergeHourly(ultra, village, now = new Date()) {
  const nextHour = Math.floor(now.getTime() / (60 * MINUTE_MS)) * 60 * MINUTE_MS + 60 * MINUTE_MS;
  const endUltra = nextHour + 5 * 60 * MINUTE_MS;
  const merged = new Map();
  for (const item of village) {
    const stamp = Date.parse(item.time + '+09:00');
    if (stamp >= nextHour) merged.set(item.time, { ...item, forecast_operation: OPERATIONS.village });
  }
  for (const item of ultra) {
    const stamp = Date.parse(item.time + '+09:00');
    if (stamp >= nextHour && stamp <= endUltra) {
      const base = merged.get(item.time) || {};
      const valid = Object.fromEntries(Object.entries(item).filter(([, value]) => value !== null && value !== undefined));
      merged.set(item.time, { ...base, ...valid, forecast_operation: OPERATIONS.ultra });
    }
  }
  return [...merged.values()].sort((a, b) => a.time.localeCompare(b.time));
}
async function fetchKmaWeatherBundle(options = {}) {
  // 호환 번들 요청에서도 예보 하나의 실패가 정상 실황을 버리지 않도록 격리한다.
  const now = options.now || new Date();
  const results = await Promise.allSettled(['actual', 'ultra', 'village'].map(service => fetchKmaWeatherPart({ ...options, now, service })));
  if (results[0].status !== 'fulfilled') throw results[0].reason;
  const actual = results[0].value;
  const ultra = results[1].status === 'fulfilled' ? results[1].value : null;
  const village = results[2].status === 'fulfilled' ? results[2].value : null;
  const warnings = results.slice(1).flatMap((result, i) => result.status === 'rejected' ? [{ service: ['ultra', 'village'][i], error: result.reason instanceof KmaWeatherError ? result.reason.code : 'kma_upstream_error' }] : []);
  return {
    provider: 'kma', timezone: 'Asia/Seoul', utc_offset_seconds: 32400,
    current: actual.current, hourly: mergeHourly(ultra?.hourly || [], village?.hourly || [], now),
    parts: { actual: actual.current, ultra: ultra?.hourly || [], village: village?.hourly || [] },
    source: { ...actual.source, short_forecast_operation: ultra ? OPERATIONS.ultra : null, village_forecast_operation: village ? OPERATIONS.village : null, warnings,
      base_times: { actual: { base_date: actual.source.base_date, base_time: actual.source.base_time }, ultra: ultra ? { base_date: ultra.source.base_date, base_time: ultra.source.base_time } : null, village: village ? { base_date: village.source.base_date, base_time: village.source.base_time } : null } }
  };
}
module.exports = { fetchKmaWeatherBundle, fetchKmaWeatherPart, fetchKmaWeatherActualWithAws, ENDPOINTS, actualBaseTime, ultraBaseTime, groupsFromItems, mergeHourly };
