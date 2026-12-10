// 개인 기상청 키는 HTTPS POST 본문과 전용 로컬 저장소에서만 사용한다.
(function (global) {
  'use strict';
  const PROVIDER_KEY = 'arrow_sim_weather_provider';
  const PERSONAL_KMA_KEY = 'arrow_sim_kma_api_key';
  const PROVIDERS = { 'open-meteo': { name: 'Open-Meteo', kind: '현재 예보' }, kma: { name: '기상청 API허브', kind: '4.1 초단기실황' } };
  let provider = 'open-meteo';
  try { const saved = localStorage.getItem(PROVIDER_KEY); if (Object.hasOwn(PROVIDERS, saved)) provider = saved; } catch (_) { /* 저장 차단 */ }
  let config = { googleMapsApiKey: '', kmaConfigured: null }, configPromise = null;
  let personalKmaKey = '', credentialRevision = 0;
  function normalizePersonalKey(value) {
    if (typeof value !== 'string') throw new Error('인증키 문자열을 입력해 주세요.');
    const key = value.trim();
    if (key.length > 1024 || /[^\x21-\x7e]/.test(key)) throw new Error('인증키에 공백·줄바꿈이 없는지 확인해 주세요.');
    return key;
  }
  try { personalKmaKey = normalizePersonalKey(localStorage.getItem(PERSONAL_KMA_KEY) || ''); } catch (_) { /* 저장 차단 */ }
  function setPersonalKmaKey(value) {
    const key = normalizePersonalKey(value);
    let persisted = true;
    try { if (key) localStorage.setItem(PERSONAL_KMA_KEY, key); else localStorage.removeItem(PERSONAL_KMA_KEY); } catch (_) { persisted = false; }
    personalKmaKey = key;
    credentialRevision += 1;
    return { persisted };
  }
  function buildWeatherRequest(url) {
    const parts = String(url).split('?'), params = new URLSearchParams(parts[1] || '');
    if (parts[0] === '/api/weather' && params.get('provider') === 'kma' && personalKmaKey) {
      const location = global.location;
      if (location && location.protocol !== 'https:' && !(location.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname))) {
        const error = new Error('weather_insecure_context');
        error.code = 'weather_insecure_context'; error.retryable = false; throw error;
      }
      const body = { provider: 'kma', latitude: params.get('latitude'), longitude: params.get('longitude'), elevation: params.get('elevation'), kmaApiKey: personalKmaKey };
      // 플래그 없는 구형 요청의 계약은 유지한다. 새 UI는 actual을 명시한다.
      if (params.has('kmaMode')) body.kmaMode = params.get('kmaMode');
      if (params.has('awsWind')) body.awsWind = params.get('awsWind');
      return { url: '/api/weather', options: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } };
    }
    return { url, options: { method: 'GET' } };
  }
  function numberOrNull(value) {
    if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  function weatherTimeMs(value) {
    if (typeof value !== 'string' || !value) return NaN;
    // 기상청의 offset 없는 시각은 기기 시간대에 관계없이 KST다.
    return Date.parse(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value) ? value + '+09:00' : value);
  }
  function formatKstTime(value) {
    const ms = weatherTimeMs(value);
    if (!Number.isFinite(ms)) return '-';
    const stamp = new Date(ms + 9 * 60 * 60 * 1000).toISOString();
    return `${stamp.slice(0, 10).replace(/-/g, '.')} ${stamp.slice(11, 16)} (한국시간)`;
  }
  function setProvider(value) {
    provider = Object.hasOwn(PROVIDERS, value) ? value : 'open-meteo';
    try { localStorage.setItem(PROVIDER_KEY, provider); } catch (_) { /* 세션 유지 */ }
    return provider;
  }
  function cacheKey(range, selected = provider) { return `arrow_sim_weather_${selected}_${range.id}`; }
  function readCache(range, selected = provider) {
    try {
      let raw = localStorage.getItem(cacheKey(range, selected));
      if (!raw && selected === 'open-meteo') raw = localStorage.getItem(`arrow_sim_weather_${range.id}`);
      const cached = raw ? JSON.parse(raw) : null;
      return cached?.current && (!cached.provider || cached.provider === selected) ? cached : null;
    } catch (_) { return null; }
  }
  function writeCache(range, current, source, selected = provider, hourly = null, parts = null) {
    try { localStorage.setItem(cacheKey(range, selected), JSON.stringify({ current, source, hourly: Array.isArray(hourly) ? hourly : undefined, parts: parts && typeof parts === 'object' ? parts : undefined, provider: selected, savedAt: Date.now() })); } catch (_) { /* 표시 유지 */ }
  }
  function precipitationProbability(data) {
    const direct = numberOrNull(data?.current?.precipitation_probability);
    if (direct !== null) return Math.max(0, Math.min(100, direct));
    const targetMs = weatherTimeMs(data?.current?.time);
    if (!Number.isFinite(targetMs)) return null;
    if (Array.isArray(data?.hourly)) {
      // 강수확률만 보조예보에서 가져온다. 바람은 이 함수에서 가져오지 않는다.
      const match = data.hourly.find(item => Math.abs(weatherTimeMs(item.time) - targetMs) < 60 * 60 * 1000 && numberOrNull(item.precipitation_probability) !== null);
      return match ? Math.max(0, Math.min(100, numberOrNull(match.precipitation_probability))) : null;
    }
    const times = data?.hourly?.time, values = data?.hourly?.precipitation_probability;
    if (!Array.isArray(times) || !times.length || !Array.isArray(values)) return null;
    const index = times.reduce((best, time, i) => Math.abs(weatherTimeMs(time) - targetMs) < Math.abs(weatherTimeMs(times[best]) - targetMs) ? i : best, 0);
    const probability = numberOrNull(values[index]);
    return probability === null ? null : Math.max(0, Math.min(100, probability));
  }
  function normalize(data, selected = provider) {
    if (!data?.current || (data.provider && data.provider !== selected)) throw new Error('날씨 출처 응답이 올바르지 않습니다.');
    const current = { ...data.current, precipitation_probability: precipitationProbability(data) };
    for (const key of ['temperature_2m', 'relative_humidity_2m', 'wind_speed_10m', 'wind_direction_10m']) {
      current[key] = numberOrNull(current[key]);
      if (current[key] === null) throw new Error('날씨 자료의 필수 항목이 비어 있습니다.');
    }
    if (current.temperature_2m < -90 || current.temperature_2m > 60 || current.wind_speed_10m < 0 || current.wind_speed_10m > 150 || current.relative_humidity_2m < 0 || current.relative_humidity_2m > 100 || current.wind_direction_10m < 0 || current.wind_direction_10m > 360) throw new Error('날씨 자료의 범위를 확인할 수 없습니다.');
    current.surface_pressure = numberOrNull(current.surface_pressure);
    if (current.surface_pressure !== null && current.surface_pressure <= 0) current.surface_pressure = null;
    if (!Number.isFinite(weatherTimeMs(current.time))) throw new Error('날씨 자료 시각이 올바르지 않습니다.');
    return { current, hourly: Array.isArray(data.hourly) ? data.hourly : Array.isArray(data.forecast) ? data.forecast : [], parts: data.parts && typeof data.parts === 'object' ? data.parts : null,
      source: { ...(data.source || {}), id: selected, name: PROVIDERS[selected].name, kind: data.source?.kind || PROVIDERS[selected].kind } };
  }
  function mergeKmaData(data, previous = null, nowMs = Date.now()) {
    const old = previous?.parts || {}, mode = data.kmaPart;
    const parts = { actual: old.actual || previous?.current || null, ultra: old.ultra || [], village: old.village || [], actualSource: old.actualSource || previous?.source || null, ultraSource: old.ultraSource || null, villageSource: old.villageSource || null };
    if (data.parts) {
      parts.actual = data.current;
      parts.ultra = data.parts.ultra || [];
      parts.village = data.parts.village || [];
      parts.actualSource = data.source;
    } else if (mode === 'ultra' || mode === 'village') {
      if (!Array.isArray(data.hourly) || !data.hourly.length) throw new Error('예보 자료가 비어 있습니다.');
      parts[mode] = data.hourly;
      parts[mode + 'Source'] = data.source;
    } else {
      parts.actual = data.current;
      parts.actualSource = data.source;
    }
    // 예보 갱신에 의해 관측 바람·관측시각·관측 출처가 교체되지 않는다.
    const source = { ...(parts.actualSource || {}), forecast_sources: { ultra: parts.ultraSource, village: parts.villageSource } };
    const start = Math.floor(nowMs / 3600000) * 3600000;
    const endUltra = start + 6 * 3600000;
    const rows = new Map();
    for (const row of parts.village) if (weatherTimeMs(row.time) >= start) rows.set(row.time, { ...row, forecast_operation: 'getVilageFcst' });
    for (const row of parts.ultra) {
      const ms = weatherTimeMs(row.time);
      if (ms >= start && ms <= endUltra) rows.set(row.time, { ...(rows.get(row.time) || {}), ...Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined)), forecast_operation: 'getUltraSrtFcst' });
    }
    const hourly = [...rows.values()].sort((a, b) => weatherTimeMs(a.time) - weatherTimeMs(b.time));
    // 검증 완료 전에는 원래 state를 수정하지 않는다.
    return normalize({ provider: 'kma', current: parts.actual, source, hourly, parts }, 'kma');
  }
  function sourceText(selected = provider, source = null, current = null) {
    const definition = PROVIDERS[selected] || PROVIDERS['open-meteo'];
    const hasTemperature = current && numberOrNull(current.temperature_2m) !== null;
    const hasHumidity = current && numberOrNull(current.relative_humidity_2m) !== null;
    const hasPressure = current && numberOrNull(current.surface_pressure) !== null;
    const missingPressure = Boolean(current) && !hasPressure;
    const windObservation = selected === 'kma' && source?.wind_is_aws_idw ? ' · 풍향·풍속: AWS 1분자료 · 최근접 3개소 IDW · 불어오는 방향' : selected === 'kma' && source?.wind_is_observation ? ' · 풍향·풍속: 4.1 실황 · 불어오는 방향 · 5km 대표 AWS' : '';
    const awsErrorLabels = { aws_not_configured: '서버 키 없음', aws_auth_error: '인증·권한 오류', aws_timeout: '응답 시간초과', aws_invalid_response: '응답 형식 오류', aws_no_observations: '관측자료 없음', aws_no_valid_stations: '유효 관측소 없음', aws_upstream_error: '상류 서버 오류' };
    const awsErrorLabel = awsErrorLabels[source?.aws_error] || '원인 확인 필요';
    const awsPressureCount = Number(source?.aws_environment_counts?.PA);
    const awsStatus = source?.wind_is_aws_idw
      ? source?.kma_environment_fallback
        ? ' · AWS 환경값 결측 → KMA 4.1로 보완'
        : hasTemperature && hasHumidity && hasPressure
        ? ' · 공기밀도: AWS TA·HM·PA 실시간 계산'
        : Number.isFinite(awsPressureCount)
          ? ` · AWS PA 기압 결측 (${awsPressureCount}개 관측소 수신)`
          : ' · AWS PA 기압 미수신'
      : source?.aws_fallback
        ? ` · AWS 조회 실패 (${awsErrorLabel}) → KMA 4.1 실황 fallback`
        : '';
    const densityText = awsStatus || (missingPressure ? ' · 기압 미제공: 공기밀도 입력값 유지' : '');
    const stationText = source?.wind_is_aws_idw && Array.isArray(source.stations) && source.stations.length
      ? ` · 사용 AWS: ${source.stations.map(station => `${station.name || `지점 ${station.stn}`}(${station.stn}) ${Number(station.distance_km).toFixed(1)}km`).join(' · ')}`
      : '';
    return `출처: ${definition.name} · ${source?.kind || definition.kind}${windObservation}${densityText}${stationText}`;
  }
  function createKmaScheduler({ run, isActive = () => true, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, random = Math.random }) {
    let generation = 0, context = null, timer = null, busy = false, due = {};
    const intervals = () => ({ actual: 600000, ultra: (10 + Math.floor(random() * 6)) * 60000, village: 10800000 });
    function clear() { if (timer !== null) clearTimer(timer); timer = null; }
    function arm() {
      clear();
      if (!context || busy || !isActive(context)) return;
      const wait = Math.max(0, Math.min(...Object.values(due)) - now());
      timer = setTimer(tick, wait);
      if (typeof timer?.unref === 'function') timer.unref();
    }
    async function tick() {
      clear();
      if (!context || busy || !isActive(context)) return;
      const mode = ['actual', 'ultra', 'village'].find(key => due[key] <= now());
      if (!mode) return arm();
      const currentGeneration = generation, currentContext = context;
      due[mode] = now() + intervals()[mode];
      busy = true;
      try { await run(mode, currentContext); } catch (_) { /* 실패해도 다음 주기 유지. 상세 안내는 UI에서 처리 */ }
      finally {
        busy = false;
        // 재설정 후 이전 콜백은 새 세대의 조회 기한을 변경하지 않는다.
        if (generation === currentGeneration && context === currentContext) arm();
        else if (context) arm();
      }
    }
    return {
      start(id) { clear(); generation += 1; context = id; due = { actual: now() + 600000, ultra: now() + 1000, village: now() + 2000 }; arm(); },
      stop() { clear(); generation += 1; context = null; due = {}; },
      resume() { arm(); },
      deferActual() { if (context) due.actual = now() + 600000; },
      state: () => ({ context, generation, busy, due: { ...due } })
    };
  }
  async function loadConfig() {
    if (configPromise) return configPromise;
    configPromise = (async () => {
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 4000);
      try {
        const response = await fetch('/api/config', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) { configPromise = null; return config; }
        const data = await response.json();
        config = { googleMapsApiKey: typeof data.googleMapsApiKey === 'string' ? data.googleMapsApiKey.trim() : '', kmaConfigured: data.kmaConfigured === true };
      } catch (_) { configPromise = null; } finally { clearTimeout(timer); }
      return config;
    })();
    return configPromise;
  }
  global.WeatherServices = {
    getProvider: () => provider, setProvider, providers: PROVIDERS,
    getPersonalKmaKey: () => personalKmaKey, setPersonalKmaKey, getCredentialRevision: () => credentialRevision, buildWeatherRequest,
    numberOrNull, weatherTimeMs, formatKstTime, readCache, writeCache, precipitationProbability, normalize, mergeKmaData, sourceText, createKmaScheduler,
    loadConfig, getConfig: () => config
  };
})(window);
