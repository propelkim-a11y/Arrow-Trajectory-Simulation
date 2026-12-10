'use strict';

// KMA AWS 매분자료(nph-aws2_min) 전용 서버 모듈.
// 인증키와 상류 응답 원문은 반환하거나 로그에 남기지 않는다.
const fs = require('node:fs');
const path = require('node:path');

const ENDPOINT = 'https://apihub.kma.go.kr/api/typ01/cgi-bin/url/nph-aws2_min';
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const STATION_FILE = path.join(__dirname, '..', '..', 'data', 'kma-aws-stations.json');
const STATIONS = Object.freeze(JSON.parse(fs.readFileSync(STATION_FILE, 'utf8')).stations);
const EARTH_RADIUS_KM = 6371.0088;
const AWS_PUBLICATION_LAG_MS = 2 * 60 * 1000;

class AwsWindError extends Error {
  constructor(code, { status = 502, retryable = false } = {}) {
    super(code);
    this.name = 'AwsWindError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

function finite(value) {
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

function validateCoordinate(value, min, max) {
  const n = finite(value);
  return n !== null && n >= min && n <= max ? n : null;
}

function haversineKm(latitude1, longitude1, latitude2, longitude2) {
  const rad = Math.PI / 180;
  const dLat = (latitude2 - latitude1) * rad;
  const dLon = (longitude2 - longitude1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(latitude1 * rad) * Math.cos(latitude2 * rad) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function selectNearestStations(latitude, longitude, elevation, observations, limit = 3) {
  const usable = new Map((observations || []).map(row => [Number(row.stn), row]));
  return STATIONS.map(station => {
    const observation = usable.get(station.stn);
    const ws = finite(observation?.WS1), wd = finite(observation?.WD1);
    const distanceKm = haversineKm(latitude, longitude, station.latitude, station.longitude);
    const altitudeAllowed = elevation === null || Math.abs(station.elevation - elevation) < 300;
    return { station, observation, distanceKm, altitudeAllowed, validWind: ws !== null && wd !== null && ws >= 0 && wd >= 0 && wd <= 360 };
  }).filter(item => item.altitudeAllowed && item.validWind).sort((a, b) => a.distanceKm - b.distanceKm).slice(0, limit);
}

function interpolateWind(latitude, longitude, elevation, observations) {
  const selected = selectNearestStations(latitude, longitude, elevation, observations);
  if (!selected.length) throw new AwsWindError('aws_no_valid_stations', { status: 502, retryable: true });
  const exact = selected.find(item => item.distanceKm < 0.001);
  if (exact) selected.splice(0, selected.length, exact);
  let sumWeight = 0, sumU = 0, sumV = 0;
  for (const item of selected) {
    const distance = Math.max(item.distanceKm, 0.001);
    const weight = 1 / (distance * distance);
    const wd = item.observation.WD1 * Math.PI / 180;
    const ws = item.observation.WS1;
    // KMA WD는 불어오는 방향: 동서 U, 남북 V는 사용자가 지정한 부호를 따른다.
    sumU += weight * (-ws * Math.sin(wd));
    sumV += weight * (-ws * Math.cos(wd));
    sumWeight += weight;
  }
  const u = sumU / sumWeight, v = sumV / sumWeight;
  const speed = Math.sqrt(u * u + v * v);
  const direction = (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360;
  const first = selected[0].observation;
  const valuesFor = key => selected.map(item => finite(item.observation[key])).filter(value => value !== null && value >= 0);
  const average = key => {
    const values = valuesFor(key);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  const environmentCounts = { TA: valuesFor('TA').length, HM: valuesFor('HM').length, PA: valuesFor('PA').length };
  return {
    time: formatObservationTime(first.TM),
    temperature_2m: average('TA'),
    relative_humidity_2m: average('HM'),
    surface_pressure: average('PA'),
    wind_speed_10m: speed,
    wind_direction_10m: direction,
    wind_u: u,
    wind_v: v,
    environment_counts: environmentCounts,
    stations: selected.map(item => ({ stn: item.station.stn, name: item.station.name, distance_km: Number(item.distanceKm.toFixed(3)), elevation: item.station.elevation, wd1: item.observation.WD1, ws1: item.observation.WS1 }))
  };
}

function formatObservationTime(value) {
  const text = String(value || '').trim();
  if (/^\d{12}$/.test(text)) return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}T${text.slice(8, 10)}:${text.slice(10, 12)}`;
  return text;
}

function parseCsvLine(line) {
  const values = [];
  let value = '', quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') { quoted = !quoted; continue; }
    if (char === ',' && !quoted) { values.push(value.trim()); value = ''; } else value += char;
  }
  values.push(value.trim());
  return values;
}

function parseAwsFields(line) {
  const text = String(line || '').replace(/^#\s*/, '').trim();
  return text.includes(',') ? parseCsvLine(text) : text.split(/\s+/).filter(Boolean);
}

function normalizeField(value) {
  return String(value || '').replace(/^#\s*/, '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
}

function parseAwsRows(text) {
  if (typeof text !== 'string' || !text.trim()) throw new AwsWindError('aws_empty_response', { retryable: true });
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  let headerIndex = -1, headers = [];
  for (let i = 0; i < lines.length; i += 1) {
    const candidate = parseAwsFields(lines[i]).map(normalizeField);
    const hasTime = candidate.includes('TM') || candidate.includes('YYMMDDHHMI');
    if (hasTime && candidate.includes('STN') && candidate.includes('WD1') && candidate.includes('WS1')) { headerIndex = i; headers = candidate; break; }
  }
  if (headerIndex < 0) throw new AwsWindError('aws_invalid_response', { retryable: true });
  const index = (...names) => names.map(name => headers.indexOf(name)).find(position => position >= 0) ?? -1;
  const rows = [];
  for (const line of lines.slice(headerIndex + 1)) {
    if (line.startsWith('#')) continue;
    const values = parseAwsFields(line);
    const stn = finite(values[index('STN')]);
    if (stn === null) continue;
    const row = { stn, TM: values[index('TM', 'YYMMDDHHMI')], WD1: finite(values[index('WD1')]), WS1: finite(values[index('WS1')]), TA: finite(values[index('TA')]), HM: finite(values[index('HM')]), PA: finite(values[index('PA')]) };
    rows.push(row);
  }
  if (!rows.length) throw new AwsWindError('aws_no_observations', { retryable: true });
  return rows;
}

function kstStamp(now) {
  // 현재 분은 아직 AWS에 게시되지 않을 수 있어 최신 확정 분을 요청한다.
  const shifted = new Date(now.getTime() - AWS_PUBLICATION_LAG_MS + KST_OFFSET_MS);
  const iso = shifted.toISOString();
  return iso.slice(0, 16).replace(/[-:T]/g, '');
}

async function fetchAwsWind({ latitude, longitude, elevation = null, apiKey = process.env.KMA_API_KEY, fetchImpl = fetch, now = new Date(), timeoutMs = 12000 } = {}) {
  const lat = validateCoordinate(latitude, -90, 90), lon = validateCoordinate(longitude, -180, 180);
  const alt = elevation === null || elevation === undefined || elevation === '' ? null : validateCoordinate(elevation, -500, 9000);
  if (lat === null || lon === null || (elevation !== null && elevation !== undefined && elevation !== '' && alt === null)) throw new AwsWindError('aws_invalid_request', { status: 400 });
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new AwsWindError('aws_not_configured', { status: 503 });
  if (typeof fetchImpl !== 'function') throw new AwsWindError('aws_upstream_error');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new AwsWindError('aws_invalid_request', { status: 400 });
  const params = new URLSearchParams({ tm2: kstStamp(now), stn: '0', disp: '1', help: '0', authKey: apiKey.trim() });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || 12000));
  try {
    const response = await fetchImpl(`${ENDPOINT}?${params}`, { method: 'GET', cache: 'no-store', redirect: 'manual', headers: { Accept: 'text/plain, application/json' }, signal: controller.signal });
    if (!response || !response.ok) throw new AwsWindError(response?.status === 401 || response?.status === 403 ? 'aws_auth_error' : 'aws_upstream_error', { retryable: response?.status >= 500 });
    const text = await response.text();
    try {
      const errorBody = JSON.parse(text);
      if (errorBody && (Number(errorBody.code) === 401 || Number(errorBody.code) === 403)) throw new AwsWindError('aws_auth_error');
    } catch (error) {
      if (error instanceof AwsWindError) throw error;
    }
    const result = interpolateWind(lat, lon, alt, parseAwsRows(text));
    return { provider: 'kma', current: result, source: { id: 'kma', name: '기상청 API허브 AWS', kind: 'AWS 1분자료 · 최근접 3개소 IDW', attribution: '기상청', wind_is_observation: true, wind_is_aws_idw: true, wind_operation: 'nph-aws2_min', wind_time: result.time, retrieved_at: now.toISOString(), aws_environment_counts: result.environment_counts, gps: { latitude: lat, longitude: lon, ...(alt === null ? {} : { elevation: alt }) }, stations: result.stations, description: 'GPS 위치와 고도 조건으로 유효 AWS 3개소를 선택해 풍향·풍속을 벡터 IDW 보간했습니다.' } };
  } catch (error) {
    if (error instanceof AwsWindError) throw error;
    throw new AwsWindError(error?.name === 'AbortError' ? 'aws_timeout' : 'aws_upstream_error', { retryable: true });
  } finally { clearTimeout(timer); }
}

module.exports = { ENDPOINT, STATIONS, AwsWindError, haversineKm, selectNearestStations, interpolateWind, parseAwsRows, kstStamp, fetchAwsWind };
