// 추천 탄속은 사용자가 직접 고각을 입력할 때 요청하고, 적용한 뒤에는 숨긴다.
// 환경/프로필 복원과 추천 고각 적용의 synthetic input은 새 요청이 아니다.
const VELOCITY_RECOMMENDATION_FLOW_KEY = 'arrow_sim_velocity_recommendation_flow';
function setVelocityRecommendationFlow(status, persist = true) {
  window.velocityRecommendationRequested = status === 'requested';
  window.velocityRecommendationAcknowledged = status === 'applied';
  if (persist) {
    try { localStorage.setItem(VELOCITY_RECOMMENDATION_FLOW_KEY, status); }
    catch (error) { /* 저장 차단 시에도 현재 세션의 동작은 유지한다. */ }
  }
}
try {
  const savedFlow = localStorage.getItem(VELOCITY_RECOMMENDATION_FLOW_KEY);
  setVelocityRecommendationFlow(['requested', 'applied'].includes(savedFlow) ? savedFlow : 'waiting', false);
} catch (error) { setVelocityRecommendationFlow('waiting', false); }

// 개인 기준 표는 현재 날씨/활터 프로필/자동 계산 결과와 분리한다.
var personalAimReferenceStore = (() => {
  if (typeof AimReference === 'undefined') return null;
  let storage = null;
  try { storage = localStorage; } catch (_) { /* 현재 세션만 사용 */ }
  return AimReference.createStore(storage);
})();
function getPersonalAimReference() { return personalAimReferenceStore?.get() || null; }
function setAimStatus(id, text) {
  const element = document.getElementById(id);
  if (element && element.textContent !== text) element.textContent = text;
}
function updateAimReferenceStatus(point = null) {
  const reference = getPersonalAimReference();
  setAimStatus('aimReferenceStatus', reference
    ? `기준: ${reference.rangeName} · 무풍 · 발시고각 ${reference.launchPitch.toFixed(2)}° / 좌우각 ${reference.launchYaw.toFixed(2)}° · 탄속 ${reference.velocity.toFixed(3)}m/s · 표 Y ${reference.aimY.toFixed(3)}m / Z ${reference.aimZ.toFixed(3)}m${personalAimReferenceStore.isPersistent() ? '' : ' · 저장 불가: 이번 실행에서만 유지'}`
    : '소속정에서 발시고각과 기준 표의 Y·Z를 정한 뒤 무풍 기준 탄속·표를 저장하세요.');
  const auto = document.getElementById('autoLos')?.checked === true;
  const y = document.getElementById('losTargetY'), z = document.getElementById('losTargetZ');
  if (y) y.readOnly = auto && Boolean(reference);
  if (z) z.readOnly = auto && Boolean(reference);
  if (!auto) { setAimStatus('aimCorrectionStatus', '수동 표보기 · 입력한 Y·Z를 표시합니다. 기준 표를 새로 정하려면 수동에서 조정한 뒤 저장하세요.'); return; }
  if (!reference) { setAimStatus('aimCorrectionStatus', '기준 표 미설정 · 자동 오조준점은 아직 표시하지 않습니다.'); return; }
  if (!point) {
    const velocity = Number.parseFloat(document.getElementById('velocity')?.value);
    setAimStatus('aimCorrectionStatus', Math.abs(velocity - reference.velocity) > 0.005
      ? `현재 탄속이 기준과 다릅니다. 초기속도를 ${reference.velocity.toFixed(3)}m/s로 되돌리거나 소속정에서 기준을 다시 저장하세요.`
      : '현재 조건에서 관중 오조준점을 계산할 수 없습니다. 거리·고도차·바람·화살 설정을 확인하세요. 이전 점을 새 결과로 표시하지 않습니다.');
    return;
  }
  const direction = point.z < -0.005 ? `왼쪽 ${Math.abs(point.z).toFixed(2)}m` : point.z > 0.005 ? `오른쪽 ${point.z.toFixed(2)}m` : '좌우 중앙';
  const outside = point.y < 0 || point.y > 2.667 || Math.abs(point.z) > 1;
  setAimStatus('aimCorrectionStatus', `실제 오조준: 과녁 바닥 기준 높이 ${point.y.toFixed(2)}m · ${direction}${outside ? ' · 과녁 밖을 겨냥' : ''} · 기준 대비 시선 고각 ${point.deltaPitch >= 0 ? '+' : ''}${point.deltaPitch.toFixed(2)}° / 편각 ${point.deltaYaw >= 0 ? '+' : ''}${point.deltaYaw.toFixed(2)}° · 발시고각·좌우각은 자동 변경하지 않습니다.`);
}
function savePersonalAimReference() {
  if (!personalAimReferenceStore || typeof getAimEnvironment !== 'function') return false;
  const previous = getPersonalAimReference();
  const auto = document.getElementById('autoLos')?.checked === true;
  // 자동 결과를 새 개인 표로 저장하지 않는다. 수동 표 또는 기존 개인 표를 사용한다.
  const y = auto && previous ? previous.aimY : Number.parseFloat(document.getElementById('losTargetY')?.value);
  const z = auto && previous ? previous.aimZ : Number.parseFloat(document.getElementById('losTargetZ')?.value);
  const angle = Number.parseFloat(document.getElementById('angle')?.value);
  const range = getSelectedArcheryRange();
  const reference = AimReference.calibrate(getAimEnvironment(), angle, y, z, { rangeId: range?.id, rangeName: range?.name });
  if (!reference || !AimReference.validReference(reference)) {
    setAimStatus('aimCorrectionStatus', '무풍 기준을 만들 수 없습니다. 발시고각·화살 설정과 기준 표 Y·Z를 확인하세요. 기존 기준과 탄속은 유지합니다.');
    return false;
  }
  personalAimReferenceStore.set(reference);
  const velocity = document.getElementById('velocity');
  if (velocity) velocity.value = reference.velocity.toFixed(3);
  setVelocityRecommendationFlow('applied');
  saveSettings();
  updateAimReferenceStatus();
  if (typeof drawScene === 'function') drawScene();
  if (typeof updateRecommendationUI === 'function') updateRecommendationUI();
  return true;
}
function clearPersonalAimReference() {
  if (!personalAimReferenceStore?.clear()) {
    setAimStatus('aimCorrectionStatus', '기준 표 삭제에 실패했습니다. 저장소 접근을 확인하세요. 기존 기준은 유지합니다.');
    return false;
  }
  updateAimReferenceStatus();
  if (typeof drawScene === 'function') drawScene();
  return true;
}

// 시작 시 화면 snapshot을 별도 보관한다. 프로필 초기화 setter가 최신 snapshot을 덮어쓰지 않는다.
let screenRestorationPending = true;
const bootScreenSnapshot = (() => { try { return localStorage.getItem('arrow_sim_screen_settings'); } catch (error) { return null; } })();

const INPUT_IDS = [
  'weight', 'diameter', 'dragCoeff', 'liftCoeff',
  'angle', 'velocity', 'yawAngle', 'launchHeight', 'sightHeight', 'launchZ',
  'windX', 'windY', 'targetDistance', 'targetHeight', 'airDensity',
  'losTargetY', 'losTargetZ' // 💡 LOS 수동 입력 ID 추가 (useLos는 체크박스이므로 별도 처리하거나 제외)
];

const FOLLOW_ARROW_VIEWS = Object.freeze(['target', 'side', 'top', 'front']);
const FOLLOW_ARROW_VIEW_STORAGE_PREFIX = 'arrow_sim_followArrow_';
const FOLLOW_ARROW_DEFAULTS = Object.freeze({ target: false, side: true, top: true, front: true });

function followArrowElement(view) {
  return document.getElementById(`followArrow${view[0].toUpperCase()}${view.slice(1)}`);
}

function getFollowArrowViewValue(view) {
  const element = followArrowElement(view);
  return element ? element.checked : Boolean(FOLLOW_ARROW_DEFAULTS[view]);
}

function setFollowArrowViewValue(view, checked) {
  const element = followArrowElement(view);
  if (element) element.checked = Boolean(checked);
}

function loadFollowArrowViewSettings() {
  let legacyValue = null;
  try { legacyValue = localStorage.getItem('arrow_sim_followArrow'); } catch (e) { /* 저장 불가 환경 */ }
  FOLLOW_ARROW_VIEWS.forEach(view => {
    let savedValue = null;
    try { savedValue = localStorage.getItem(FOLLOW_ARROW_VIEW_STORAGE_PREFIX + view); } catch (e) { /* 저장 불가 환경 */ }
    if (savedValue !== null) {
      setFollowArrowViewValue(view, savedValue === 'true');
    } else if (legacyValue !== null) {
      // 이전 버전은 과녁도에서 추적하지 않았으므로 그 동작을 보존하며 이전한다.
      setFollowArrowViewValue(view, view === 'target' ? false : legacyValue === 'true');
    } else {
      setFollowArrowViewValue(view, FOLLOW_ARROW_DEFAULTS[view]);
    }
  });
}

// 사용자가 제공할 활터 GPS 자료를 이 목록에 추가합니다.
// 형식: { id: 'unique-id', name: '활터명', latitude: 0, longitude: 0, elevation: 0 }
const ARCHERY_RANGES = [
  { id: '서울-공항정', name: '서울 공항정', latitude: 37.552797, longitude: 126.843864 },
  { id: '서울-난지국궁장', name: '난지 국궁장', latitude: 37.57414, longitude: 126.86361 },
  { id: '서울-관악정', name: '서울 관악정', latitude: 37.4585, longitude: 126.933775 },
  { id: '서울-살곶이정', name: '서울 살곶이정', latitude: 37.558547, longitude: 127.070153 },
  { id: '서울-석호정', name: '서울 석호정', latitude: 37.554789, longitude: 126.999933 },
  { id: '서울-수락정', name: '서울 수락정', latitude: 37.679725, longitude: 127.089903 },
  { id: '서울-영학정', name: '서울 영학정', latitude: 37.526819, longitude: 126.879711 },
  { id: '서울-황학정', name: '서울 황학정', latitude: 37.577536, longitude: 126.964114 },
  { id: '부산-구덕정', name: '부산 구덕정', latitude: 35.122511, longitude: 129.014242 },
  { id: '부산-낙동정', name: '부산 낙동정', latitude: 35.176375, longitude: 128.972739 },
  { id: '부산-사직정', name: '부산 사직정', latitude: 35.191347, longitude: 129.056517 },
  { id: '부산-수영정', name: '부산 수영정', latitude: 35.155228, longitude: 129.107122 },
  { id: 'daejeon-damdeokjeong', name: '대전 담덕정', latitude: 36.41787, longitude: 127.35729 },
  { id: 'daejeon-daedeokjeong', name: '대전 대덕정', latitude: 36.337739, longitude: 127.362572 },
  { id: 'daejeon-daedongjeong', name: '대전 대동정', latitude: 36.340553, longitude: 127.495767 },
  { id: 'daejeon-mudeokjeong', name: '대전 무덕정', latitude: 36.352844, longitude: 127.307219 },
  { id: 'daejeon-bomunjeong', name: '대전 보문정', latitude: 36.283675, longitude: 127.384794 },
  { id: 'daejeon-jumongjeong', name: '대전 주몽정', latitude: 36.4335, longitude: 127.31192 },
  { id: 'daejeon-hoedeokjeong', name: '대전 회덕정', latitude: 36.425686, longitude: 127.415375 },
  { id: '대구-관덕정', name: '대구 관덕정', latitude: 35.828039, longitude: 128.563075 },
  { id: '대구-팔공정', name: '대구 팔공정', latitude: 35.848347, longitude: 128.6292 },
  { id: '인천-강화정', name: '인천 강화정', latitude: 37.744558, longitude: 126.522872 },
  { id: '인천-구월정', name: '인천 구월정', latitude: 37.428775, longitude: 126.707367 },
  { id: '인천-남수정', name: '인천 남수정', latitude: 37.456039, longitude: 126.773922 },
  { id: '인천-남호정', name: '인천 남호정', latitude: 37.414125, longitude: 126.724167 },
  { id: '인천-무덕정', name: '인천 무덕정', latitude: 37.459644, longitude: 126.661931 },
  { id: '인천-서무정', name: '인천 서무정', latitude: 37.560197, longitude: 126.679728 },
  { id: '인천-승기정', name: '인천 승기정', latitude: 37.394461, longitude: 126.66595 },
  { id: '인천-연무정', name: '인천 연무정', latitude: 37.541361, longitude: 126.715525 },
  { id: '인천-연수정', name: '인천 연수정', latitude: 37.408494, longitude: 126.685689 },
  { id: '인천-청룡정', name: '인천 청룡정', latitude: 37.56503, longitude: 126.72029 },
  { id: '인천-현무정', name: '인천 현무정', latitude: 37.607628, longitude: 126.660594 },
  { id: '광주-관덕정', name: '광주 관덕정', latitude: 35.143014, longitude: 126.910236 },
  { id: '광주-무등정', name: '광주 무등정', latitude: 35.184458, longitude: 126.881989 },
  { id: '광주-송무정', name: '광주 송무정', latitude: 35.150311, longitude: 126.801558 },
  { id: '광주-용진정', name: '광주 용진정', latitude: 35.197761, longitude: 126.730569 },
  { id: '울산-고헌정', name: '울산 고헌정', latitude: 35.543436, longitude: 129.185758 },
  { id: '울산-공원정', name: '울산 공원정', latitude: 35.521603, longitude: 129.3009 },
  { id: '울산-무룡정', name: '울산 무룡정', latitude: 35.607225, longitude: 129.361064 },
  { id: '울산-원학정', name: '울산 원학정', latitude: 35.578739, longitude: 129.303314 },
  { id: '울산-청학정', name: '울산 청학정', latitude: 35.49105, longitude: 129.41575 },
  { id: '세종-고려정', name: '세종 고려정', latitude: 36.723336, longitude: 127.150581 },
  { id: '세종-관운정', name: '세종 관운정', latitude: 36.697569, longitude: 127.201911 },
  { id: '세종-금덕정', name: '세종 금덕정', latitude: 36.4591, longitude: 127.276114 },
  { id: '세종-동운정', name: '세종 동운정', latitude: 36.663342, longitude: 127.240044 },
  { id: '가평-보납정', name: '가평 보납정', latitude: 37.824978, longitude: 127.502944 },
  { id: '고양-덕양정', name: '고양 덕양정', latitude: 37.615794, longitude: 126.826153 },
  { id: '고양-비호정', name: '고양 비호정', latitude: 37.663375, longitude: 126.832708 },
  { id: '고양-송학정', name: '고양 송학정', latitude: 37.724719, longitude: 126.834919 },
  { id: '고양-송호정', name: '고양 송호정', latitude: 37.693217, longitude: 126.749503 },
  { id: '과천-율목정', name: '과천 율목정', latitude: 37.451219, longitude: 127.004119 },
  { id: '광명-운학정', name: '광명 운학정', latitude: 37.461044, longitude: 126.861419 },
  { id: '구리-온달정', name: '구리 온달정', latitude: 37.585086, longitude: 127.126972 },
  { id: '군포-수리정', name: '군포 수리정', latitude: 37.344664, longitude: 126.904258 },
  { id: '김포-금능정', name: '김포 금능정', latitude: 37.637503, longitude: 126.705814 },
  { id: '김포-대호정', name: '김포 대호정', latitude: 37.638486, longitude: 126.595236 },
  { id: '김포-태산정', name: '김포 태산정', latitude: 37.724044, longitude: 126.630642 },
  { id: '남양주-무림정', name: '남양주 무림정', latitude: 37.698769, longitude: 127.165469 },
  { id: '남양주-천마정', name: '남양주 천마정', latitude: 37.647811, longitude: 127.129578 },
  { id: '동두천-동호정', name: '동두천 동호정', latitude: 37.936842, longitude: 127.058086 },
  { id: '부천-부천정', name: '부천 부천정', latitude: 37.500831, longitude: 126.797886 },
  { id: '부천-성무정', name: '부천 성무정', latitude: 37.478814, longitude: 126.78505 },
  { id: '성남-분당정', name: '성남 분당정', latitude: 37.383647, longitude: 127.154694 },
  { id: '수원-연무정', name: '수원 연무정', latitude: 37.288356, longitude: 127.024003 },
  { id: '시흥-소래정', name: '시흥 소래정', latitude: 37.421942, longitude: 126.767717 },
  { id: '시흥-시흥정', name: '시흥 시흥정', latitude: 37.352467, longitude: 126.709789 },
  { id: '시흥-중앙정', name: '시흥 중앙정', latitude: 37.375742, longitude: 126.801931 },
  { id: '시흥-양지정', name: '시흥 양지정', latitude: 37.434958, longitude: 126.817375 },
  { id: '안산-광덕정', name: '안산 광덕정', latitude: 37.318883, longitude: 126.806175 },
  { id: '안산-반월정', name: '안산 반월정', latitude: 37.290494, longitude: 126.873367 },
  { id: '안성-금광정', name: '안성 금광정', latitude: 36.999725, longitude: 127.306206 },
  { id: '안성-마춤정', name: '안성 마춤정', latitude: 37.095506, longitude: 127.201392 },
  { id: '안성-비봉정', name: '안성 비봉정', latitude: 37.095567, longitude: 127.201364 },
  { id: '안양-안양정', name: '안양 안양정', latitude: 37.378636, longitude: 126.964475 },
  { id: '양주-무호정', name: '양주 무호정', latitude: 37.879497, longitude: 126.975486 },
  { id: '양평-양강정', name: '양평 양강정', latitude: 37.485078, longitude: 127.487506 },
  { id: '양평-양평정', name: '양평 양평정', latitude: 37.433739, longitude: 127.533167 },
  { id: '여주-가야정', name: '여주 가야정', latitude: 37.273378, longitude: 127.705131 },
  { id: '여주-금당정', name: '여주 금당정', latitude: 37.337475, longitude: 127.677589 },
  { id: '여주-대룡정', name: '여주 대룡정', latitude: 37.374558, longitude: 127.580342 },
  { id: '여주-대명정', name: '여주 대명정', latitude: 37.202708, longitude: 127.534728 },
  { id: '여주-오갑정', name: '여주 오갑정', latitude: 37.199461, longitude: 127.690956 },
  { id: '여주-천양정', name: '여주 천양정', latitude: 37.388908, longitude: 127.532675 },
  { id: '여주-청심정', name: '여주 청심정', latitude: 37.293144, longitude: 127.625653 },
  { id: '여주-흥인정', name: '여주 흥인정', latitude: 37.355672, longitude: 127.540689 },
  { id: '연천-고대정', name: '연천 고대정', latitude: 38.185853, longitude: 127.103431 },
  { id: '연천-학소정', name: '연천 학소정', latitude: 38.022178, longitude: 127.061608 },
  { id: '오산-세마정', name: '오산 세마정', latitude: 37.165136, longitude: 127.041169 },
  { id: '용인-수양정', name: '용인 수양정', latitude: 37.171319, longitude: 127.374781 },
  { id: '용인-용무정', name: '용인 용무정', latitude: 37.248822, longitude: 127.204075 },
  { id: '의왕-의왕정', name: '의왕 의왕정', latitude: 37.343022, longitude: 126.992958 },
  { id: '의정부-용현정', name: '의정부 용현정', latitude: 37.734514, longitude: 127.073894 },
  { id: '이천-설봉정', name: '이천 설봉정', latitude: 37.280036, longitude: 127.427708 },
  { id: '파주-감악정', name: '파주 감악정', latitude: 37.948842, longitude: 126.932225 },
  { id: '파주-광무정', name: '파주 광무정', latitude: 37.754753, longitude: 126.859556 },
  { id: '파주-교하정', name: '파주 교하정', latitude: 37.7619, longitude: 126.742881 },
  { id: '파주-금호정', name: '파주 금호정', latitude: 37.756828, longitude: 126.7881 },
  { id: '파주-선무정', name: '파주 선무정', latitude: 37.713072, longitude: 126.697928 },
  { id: '파주-임월정', name: '파주 임월정', latitude: 37.878936, longitude: 126.784828 },
  { id: '파주-탄현정', name: '파주 탄현정', latitude: 37.803653, longitude: 126.698178 },
  { id: '파주-화석정', name: '파주 화석정', latitude: 37.934056, longitude: 126.837494 },
  { id: '평택-송무정', name: '평택 송무정', latitude: 37.073511, longitude: 127.062672 },
  { id: '평택-평택정', name: '평택 평택정', latitude: 36.992178, longitude: 126.918372 },
  { id: '평택-화궁정', name: '평택 화궁정', latitude: 36.994481, longitude: 127.06435 },
  { id: '포천-대군정', name: '포천 대군정', latitude: 37.961164, longitude: 127.126308 },
  { id: '포천-동부정', name: '포천 동부정', latitude: 37.93925, longitude: 127.262422 },
  { id: '포천-용호정', name: '포천 용호정', latitude: 37.957158, longitude: 127.168583 },
  { id: '포천-포천정', name: '포천 포천정', latitude: 37.943575, longitude: 127.177881 },
  { id: '화성-남양정', name: '화성 남양정', latitude: 37.194703, longitude: 126.79765 },
  { id: '화성-동탄정', name: '화성 동탄정', latitude: 37.172056, longitude: 127.095067 },
  { id: '화성-마도정', name: '화성 마도정', latitude: 37.170894, longitude: 126.785725 },
  { id: '화성-비봉정', name: '화성 비봉정', latitude: 37.259272, longitude: 126.849472 },
  { id: '화성-송산정', name: '화성 송산정', latitude: 37.242858, longitude: 126.670633 },
  { id: '화성-쌍봉정', name: '화성 쌍봉정', latitude: 37.090192, longitude: 126.81615 },
  { id: '화성-정남정', name: '화성 정남정', latitude: 37.167556, longitude: 126.9942 },
  { id: '화성-팔탄정', name: '화성 팔탄정', latitude: 37.152486, longitude: 126.90335 },
  { id: '화성-화산정', name: '화성 화산정', latitude: 37.220311, longitude: 127.02175 },
  { id: '화성-화성정', name: '화성 화성정', latitude: 37.139103, longitude: 126.929044 },
  { id: '강릉-경포정', name: '강릉 경포정', latitude: 37.802456, longitude: 128.860467 },
  { id: '강릉-율곡정', name: '강릉 율곡정', latitude: 37.873844, longitude: 128.837 },
  { id: '고성-수성정', name: '고성 수성정', latitude: 38.374614, longitude: 128.461878 },
  { id: '동해-동덕정', name: '동해 동덕정', latitude: 37.517478, longitude: 129.101864 },
  { id: '동해-두타정', name: '동해 두타정', latitude: 37.479594, longitude: 129.061019 },
  { id: '동해-초록정', name: '동해 초록정', latitude: 37.48375, longitude: 129.116686 },
  { id: '삼척-죽서정', name: '삼척 죽서정', latitude: 37.412464, longitude: 129.167942 },
  { id: '삼척-해망정', name: '삼척 해망정', latitude: 37.172608, longitude: 129.335722 },
  { id: '속초-설악정', name: '속초 설악정', latitude: 38.194303, longitude: 128.536736 },
  { id: '양구-양록정', name: '양구 양록정', latitude: 38.113694, longitude: 127.981694 },
  { id: '양구-해안정', name: '양구 해안정', latitude: 38.286492, longitude: 128.149289 },
  { id: '양양-현산정', name: '양양 현산정', latitude: 38.077008, longitude: 128.614378 },
  { id: '영월-금호정', name: '영월 금호정', latitude: 37.199917, longitude: 128.473322 },
  { id: '원주-학봉정', name: '원주 학봉정', latitude: 37.337122, longitude: 127.945917 },
  { id: '인제-하늘내린정', name: '인제 하늘내린정', latitude: 38.122478, longitude: 128.194825 },
  { id: '정선-미석정', name: '정선 미석정', latitude: 37.224756, longitude: 128.672111 },
  { id: '정선-백운정', name: '정선 백운정', latitude: 37.217794, longitude: 128.835553 },
  { id: '정선-아라리정', name: '정선 아라리정', latitude: 37.374303, longitude: 128.676806 },
  { id: '정선-장찬정', name: '정선 장찬정', latitude: 37.491192, longitude: 128.863786 },
  { id: '철원-금학정', name: '철원 금학정', latitude: 38.201917, longitude: 127.209236 },
  { id: '춘천-호반정', name: '춘천 호반정', latitude: 37.854881, longitude: 127.694292 },
  { id: '태백-연무정', name: '태백 연무정', latitude: 37.152506, longitude: 128.9918 },
  { id: '평창-대관정', name: '평창 대관정', latitude: 37.687983, longitude: 128.700089 },
  { id: '평창-무겸정', name: '평창 무겸정', latitude: 37.619989, longitude: 128.387217 },
  { id: '평창-방림정', name: '평창 방림정', latitude: 37.425939, longitude: 128.413247 },
  { id: '평창-오대정', name: '평창 오대정', latitude: 37.643372, longitude: 128.544092 },
  { id: '평창-용평정', name: '평창 용평정', latitude: 37.606131, longitude: 128.426433 },
  { id: '평창-청옥정', name: '평창 청옥정', latitude: 37.344136, longitude: 128.493322 },
  { id: '평창-평창정', name: '평창 평창정', latitude: 37.371653, longitude: 128.399339 },
  { id: '평창-태화정', name: '평창 태화정', latitude: 37.502028, longitude: 128.459883 },
  { id: '홍천-석화정', name: '홍천 석화정', latitude: 37.714039, longitude: 127.905217 },
  { id: '화천-화림정', name: '화천 화림정', latitude: 38.094136, longitude: 127.699483 },
  { id: '황성-청태정', name: '황성 청태정', latitude: 37.522864, longitude: 128.210083 },
  { id: '황성-태풍정', name: '황성 태풍정', latitude: 37.500558, longitude: 127.962414 },
  { id: '괴산-사호정', name: '괴산 사호정', latitude: 36.812172, longitude: 127.78465 },
  { id: '단양-대성정', name: '단양 대성정', latitude: 36.980969, longitude: 128.355097 },
  { id: '보은-동학정', name: '보은 동학정', latitude: 36.516089, longitude: 127.7595 },
  { id: '영동-영무정', name: '영동 영무정', latitude: 36.1664, longitude: 127.782081 },
  { id: '옥천-관성정', name: '옥천 관성정', latitude: 36.3008, longitude: 127.545003 },
  { id: '옥천-청산정', name: '옥천 청산정', latitude: 36.337053, longitude: 127.767042 },
  { id: '음성-가섭정', name: '음성 가섭정', latitude: 36.966028, longitude: 127.678269 },
  { id: '제천-옥순정', name: '제천 옥순정', latitude: 36.933006, longitude: 128.204925 },
  { id: '제천-의림정', name: '제천 의림정', latitude: 37.179503, longitude: 128.205089 },
  { id: '제천-청풍명월정', name: '제천 청풍명월정', latitude: 36.976203, longitude: 128.120214 },
  { id: '증평-삼보정', name: '증평 삼보정', latitude: 36.782217, longitude: 127.567156 },
  { id: '진천-법화정', name: '진천 법화정', latitude: 36.895089, longitude: 127.541697 },
  { id: '진천-화랑정', name: '진천 화랑정', latitude: 36.841261, longitude: 127.377422 },
  { id: '청주-약수정', name: '청주 약수정', latitude: 36.695511, longitude: 127.558497 },
  { id: '청주-우암정', name: '청주 우암정', latitude: 36.644092, longitude: 127.496089 },
  { id: '청주-직지정', name: '청주 직지정', latitude: 36.576728, longitude: 127.519231 },
  { id: '청주-충현정', name: '청주 충현정', latitude: 36.585281, longitude: 127.577536 },
  { id: '충주-탄금정', name: '충주 탄금정', latitude: 36.988231, longitude: 127.897775 },
  { id: '고창-모양정', name: '고창 모양정', latitude: 35.433253, longitude: 126.725839 },
  { id: '고창-선운정', name: '고창 선운정', latitude: 35.462297, longitude: 126.722481 },
  { id: '고창-장사정', name: '고창 장사정', latitude: 35.441078, longitude: 126.482567 },
  { id: '고창-초파정', name: '고창 초파정', latitude: 35.464617, longitude: 126.545469 },
  { id: '군산-진남정', name: '군산 진남정', latitude: 35.968544, longitude: 126.794711 },
  { id: '김제-금만정', name: '김제 금만정', latitude: 35.815861, longitude: 126.901839 },
  { id: '김제-홍심정', name: '김제 홍심정', latitude: 35.802414, longitude: 126.87805 },
  { id: '남원-관덕정', name: '남원 관덕정', latitude: 35.405847, longitude: 127.390783 },
  { id: '남원-황산정', name: '남원 황산정', latitude: 35.457958, longitude: 127.572572 },
  { id: '부안-심고정', name: '부안 심고정', latitude: 35.699469, longitude: 126.718575 },
  { id: '순창-육일정', name: '순창 육일정', latitude: 35.375358, longitude: 127.151233 },
  { id: '익산-건덕정', name: '익산 건덕정', latitude: 35.987883, longitude: 126.955794 },
  { id: '익산-송백정', name: '익산 송백정', latitude: 35.962142, longitude: 126.942103 },
  { id: '임실-군자정', name: '임실 군자정', latitude: 35.606661, longitude: 127.281281 },
  { id: '임실-오수득가정', name: '임실 오수득가정', latitude: 35.533342, longitude: 127.329439 },
  { id: '장수-벽계정', name: '장수 벽계정', latitude: 35.652644, longitude: 127.522711 },
  { id: '전주-천양정', name: '전주 천양정', latitude: 35.815225, longitude: 127.137661 },
  { id: '정읍-필야정', name: '정읍 필야정', latitude: 35.559364, longitude: 126.834803 },
  { id: '정읍-함벽정', name: '정읍 함벽정', latitude: 35.650397, longitude: 126.936203 },
  { id: '진안-마이정', name: '진안 마이정', latitude: 35.787639, longitude: 127.428817 },
  { id: '강진-관덕정', name: '강진 관덕정', latitude: 34.720622, longitude: 126.81705 },
  { id: '강진-양무정', name: '강진 양무정', latitude: 34.646383, longitude: 126.76735 },
  { id: '고흥-경호정', name: '고흥 경호정', latitude: 34.524786, longitude: 127.137242 },
  { id: '고흥-문무정', name: '고흥 문무정', latitude: 34.644125, longitude: 127.274089 },
  { id: '고흥-봉황정', name: '고흥 봉황정', latitude: 34.606489, longitude: 127.287364 },
  { id: '고흥-영주정', name: '고흥 영주정', latitude: 34.676722, longitude: 127.362389 },
  { id: '고흥-흥무정', name: '고흥 흥무정', latitude: 34.572333, longitude: 127.237881 },
  { id: '곡성-반구정', name: '곡성 반구정', latitude: 35.29005, longitude: 127.289006 },
  { id: '광양-마로정', name: '광양 마로정', latitude: 34.9539, longitude: 127.702433 },
  { id: '광양-백운정', name: '광양 백운정', latitude: 34.965294, longitude: 127.704869 },
  { id: '광양-유림정', name: '광양 유림정', latitude: 35.085119, longitude: 127.584153 },
  { id: '구례-봉덕정', name: '구례 봉덕정', latitude: 35.206428, longitude: 127.461814 },
  { id: '구례-지산정', name: '구례 지산정', latitude: 35.313989, longitude: 127.4486 },
  { id: '나주-인덕정', name: '나주 인덕정', latitude: 35.081464, longitude: 126.722747 },
  { id: '나주-창랑정', name: '나주 창랑정', latitude: 35.080628, longitude: 126.718742 },
  { id: '담양-무위정', name: '담양 무위정', latitude: 35.312508, longitude: 126.955492 },
  { id: '담양-총무정', name: '담양 총무정', latitude: 35.3234, longitude: 126.990056 },
  { id: '목포-연무정', name: '목포 연무정', latitude: 34.824561, longitude: 126.409436 },
  { id: '무안-숭덕정', name: '무안 숭덕정', latitude: 35.085272, longitude: 126.477775 },
  { id: '무안-청마정', name: '무안 청마정', latitude: 35.0811, longitude: 126.450053 },
  { id: '보성-관덕정', name: '보성 관덕정', latitude: 34.841894, longitude: 127.34815 },
  { id: '보성-청학정', name: '보성 청학정', latitude: 34.774539, longitude: 127.081194 },
  { id: '순천-인향정', name: '순천 인향정', latitude: 35.081461, longitude: 127.476992 },
  { id: '순천-환선정', name: '순천 환선정', latitude: 34.941236, longitude: 127.518039 },
  { id: '신안-용항정', name: '신안 용항정', latitude: 34.706625, longitude: 125.949206 },
  { id: '여수-군자정', name: '여수 군자정', latitude: 34.763308, longitude: 127.7269 },
  { id: '여수-무선정', name: '여수 무선정', latitude: 34.759744, longitude: 127.678719 },
  { id: '여수-충무정', name: '여수 충무정', latitude: 34.738917, longitude: 127.748408 },
  { id: '영광-봉대정', name: '영광 봉대정', latitude: 35.427658, longitude: 126.423161 },
  { id: '영광-육일정', name: '영광 육일정', latitude: 35.291872, longitude: 126.496989 },
  { id: '영암-열무정', name: '영암 열무정', latitude: 34.806547, longitude: 126.701178 },
  { id: '완도-청해정', name: '완도 청해정', latitude: 34.3363, longitude: 126.732003 },
  { id: '장성-백학정', name: '장성 백학정', latitude: 35.320544, longitude: 126.724733 },
  { id: '장흥-흥덕정', name: '장흥 흥덕정', latitude: 34.673311, longitude: 126.897325 },
  { id: '진도-창덕정', name: '진도 창덕정', latitude: 34.475828, longitude: 126.278922 },
  { id: '함평-관덕정', name: '함평 관덕정', latitude: 35.083403, longitude: 126.542964 },
  { id: '해남-만수정', name: '해남 만수정', latitude: 34.568714, longitude: 126.617556 },
  { id: '화순-군자정', name: '화순 군자정', latitude: 35.084175, longitude: 127.123581 },
  { id: '화순-모후정', name: '화순 모후정', latitude: 35.082617, longitude: 127.110853 },
  { id: '화순-서양정', name: '화순 서양정', latitude: 35.088242, longitude: 126.985447 },
  { id: '화순-영덕정', name: '화순 영덕정', latitude: 35.080542, longitude: 126.966267 },
  { id: '경산-삼성현정', name: '경산 삼성현정', latitude: 35.80365, longitude: 128.795289 },
  { id: '경산-장산정', name: '경산 장산정', latitude: 35.888869, longitude: 128.78995 },
  { id: '경주-탈해정', name: '경주 탈해정', latitude: 35.708036, longitude: 129.467342 },
  { id: '경주-호림정', name: '경주 호림정', latitude: 35.858172, longitude: 129.215597 },
  { id: '고령-송암정', name: '고령 송암정', latitude: 35.709828, longitude: 128.261844 },
  { id: '구미-금오정', name: '구미 금오정', latitude: 36.102836, longitude: 128.401189 },
  { id: '김천-김산정', name: '김천 김산정', latitude: 36.142553, longitude: 128.084775 },
  { id: '문경-문경새재정', name: '문경 문경새재정', latitude: 36.642831, longitude: 128.128747 },
  { id: '봉화-청량정', name: '봉화 청량정', latitude: 36.913514, longitude: 128.835475 },
  { id: '상주-상무정', name: '상주 상무정', latitude: 36.407175, longitude: 128.154417 },
  { id: '상주-용운정', name: '상주 용운정', latitude: 36.292925, longitude: 128.095608 },
  { id: '상주-충의정', name: '상주 충의정', latitude: 36.411411, longitude: 128.263753 },
  { id: '성주-가야정', name: '성주 가야정', latitude: 35.913939, longitude: 128.255525 },
  { id: '안동-영락정', name: '안동 영락정', latitude: 36.586494, longitude: 128.749194 },
  { id: '영덕-화림정', name: '영덕 화림정', latitude: 36.425481, longitude: 129.358142 },
  { id: '영양-별빛정', name: '영양 별빛정', latitude: 36.727933, longitude: 129.088789 },
  { id: '영주-충무정', name: '영주 충무정', latitude: 36.817342, longitude: 128.648544 },
  { id: '영천-금무정', name: '영천 금무정', latitude: 35.929244, longitude: 128.876528 },
  { id: '영천-영무정', name: '영천 영무정', latitude: 35.971475, longitude: 128.924092 },
  { id: '예천-무학정', name: '예천 무학정', latitude: 36.635283, longitude: 128.470608 },
  { id: '울릉-무릉정', name: '울릉 무릉정', latitude: 37.498036, longitude: 130.890936 },
  { id: '울릉-성무정', name: '울릉 성무정', latitude: 37.468189, longitude: 130.840892 },
  { id: '울진-칠보정', name: '울진 칠보정', latitude: 37.096319, longitude: 129.356844 },
  { id: '의성-의무정', name: '의성 의무정', latitude: 36.347964, longitude: 128.703894 },
  { id: '청도-대무정', name: '청도 대무정', latitude: 35.653608, longitude: 128.680225 },
  { id: '청송-청호정', name: '청송 청호정', latitude: 36.394536, longitude: 129.009039 },
  { id: '칠곡-호국정', name: '칠곡 호국정', latitude: 35.954514, longitude: 128.411644 },
  { id: '포항-권무정', name: '포항 권무정', latitude: 36.118125, longitude: 129.337311 },
  { id: '포항-송학정', name: '포항 송학정', latitude: 36.006928, longitude: 129.363108 },
  { id: '포항-송호정', name: '포항 송호정', latitude: 36.054967, longitude: 129.367914 },
  { id: '포항-일출정', name: '포항 일출정', latitude: 35.988556, longitude: 129.546575 },
  { id: '계룡-신도정', name: '계룡 신도정', latitude: 36.299144, longitude: 127.234761 },
  { id: '공주-관풍정', name: '공주 관풍정', latitude: 36.465136, longitude: 127.110006 },
  { id: '금산-연무일송정', name: '금산 연무일송정', latitude: 36.17264, longitude: 127.35223 },
  { id: '금산-흥관정', name: '금산 흥관정', latitude: 36.097211, longitude: 127.492419 },
  { id: '논산-덕유정', name: '논산 덕유정', latitude: 36.164322, longitude: 127.018769 },
  { id: '논산-연무정', name: '논산 연무정', latitude: 36.126892, longitude: 127.093922 },
  { id: '당진-망객정', name: '당진 망객정', latitude: 36.883839, longitude: 126.780494 },
  { id: '당진-학유정', name: '당진 학유정', latitude: 36.894514, longitude: 126.635194 },
  { id: '당진국수정', name: '당진국수정', latitude: 36.907325, longitude: 126.6859 },
  { id: '보령-보령정', name: '보령 보령정', latitude: 36.312992, longitude: 126.605169 },
  { id: '부여-육일정', name: '부여 육일정', latitude: 36.311911, longitude: 126.951497 },
  { id: '서산-서령정', name: '서산 서령정', latitude: 36.804953, longitude: 126.438139 },
  { id: '서산-지성정', name: '서산 지성정', latitude: 36.701333, longitude: 126.563289 },
  { id: '서천-서천정', name: '서천 서천정', latitude: 36.059764, longitude: 126.665994 },
  { id: '아산-배방정', name: '아산 배방정', latitude: 36.758358, longitude: 127.094556 },
  { id: '아산-아산정', name: '아산 아산정', latitude: 36.890011, longitude: 126.978358 },
  { id: '아산-충무정', name: '아산 충무정', latitude: 36.781175, longitude: 126.995158 },
  { id: '예산-예덕정', name: '예산 예덕정', latitude: 36.675311, longitude: 126.859242 },
  { id: '천안-거봉정', name: '천안 거봉정', latitude: 36.870761, longitude: 127.206814 },
  { id: '천안-천궁정', name: '천안 천궁정', latitude: 36.831842, longitude: 127.106781 },
  { id: '천안-천안정', name: '천안 천안정', latitude: 36.774417, longitude: 127.231297 },
  { id: '청양-청무정', name: '청양 청무정', latitude: 36.464308, longitude: 126.791447 },
  { id: '태안-소성정', name: '태안 소성정', latitude: 36.752706, longitude: 126.313883 },
  { id: '홍성-광무정', name: '홍성 광무정', latitude: 36.507233, longitude: 126.636667 },
  { id: '홍성-홍무정', name: '홍성 홍무정', latitude: 36.608322, longitude: 126.642303 },
  { id: '거제-계룡정', name: '거제 계룡정', latitude: 34.885186, longitude: 128.614747 },
  { id: '거제-금무정', name: '거제 금무정', latitude: 35.08975, longitude: 128.676247 },
  { id: '거제-벽파정', name: '거제 벽파정', latitude: 34.871753, longitude: 128.733236 },
  { id: '거제-연무정', name: '거제 연무정', latitude: 34.852778, longitude: 128.591794 },
  { id: '거창-아림정', name: '거창 아림정', latitude: 35.693039, longitude: 127.931847 },
  { id: '고성-철성정', name: '고성 철성정', latitude: 35.081706, longitude: 128.311467 },
  { id: '김해-금병정', name: '김해 금병정', latitude: 35.300058, longitude: 128.729242 },
  { id: '김해-봉화정', name: '김해 봉화정', latitude: 35.316678, longitude: 128.801697 },
  { id: '김해-생림정', name: '김해 생림정', latitude: 35.326797, longitude: 128.851117 },
  { id: '남해-금해정', name: '남해 금해정', latitude: 34.841958, longitude: 127.901564 },
  { id: '마산-용마정', name: '마산 용마정', latitude: 35.221925, longitude: 128.578497 },
  { id: '밀양-관락정', name: '밀양 관락정', latitude: 35.370864, longitude: 128.716297 },
  { id: '밀양-영남정', name: '밀양 영남정', latitude: 35.490472, longitude: 128.7842 },
  { id: '사천-관덕정', name: '사천 관덕정', latitude: 35.088975, longitude: 128.101206 },
  { id: '사천-낙홍정', name: '사천 낙홍정', latitude: 35.086964, longitude: 127.958853 },
  { id: '사천-대덕정', name: '사천 대덕정', latitude: 34.956056, longitude: 128.088711 },
  { id: '사천-수양정', name: '사천 수양정', latitude: 35.084342, longitude: 128.102822 },
  { id: '산청-몽학정', name: '산청 몽학정', latitude: 35.294281, longitude: 127.957811 },
  { id: '산청-산청정', name: '산청 산청정', latitude: 35.313781, longitude: 127.974386 },
  { id: '산청-청호정', name: '산청 청호정', latitude: 35.426556, longitude: 127.853989 },
  { id: '양산-춘추정', name: '양산 춘추정', latitude: 35.350619, longitude: 129.024864 },
  { id: '양산-회야정', name: '양산 회야정', latitude: 35.374114, longitude: 129.143208 },
  { id: '의령-정심정', name: '의령 정심정', latitude: 35.467906, longitude: 128.321969 },
  { id: '의령-홍의정', name: '의령 홍의정', latitude: 35.32245, longitude: 128.240147 },
  { id: '진주-남강정', name: '진주 남강정', latitude: 35.1576, longitude: 128.161386 },
  { id: '진주-덕수정', name: '진주 덕수정', latitude: 35.19805, longitude: 127.932956 },
  { id: '진주-람덕정', name: '진주 람덕정', latitude: 35.190872, longitude: 128.094208 },
  { id: '진주-영봉정', name: '진주 영봉정', latitude: 35.16855, longitude: 128.323717 },
  { id: '진주-지수정', name: '진주 지수정', latitude: 35.230786, longitude: 128.270839 },
  { id: '진주-창림정', name: '진주 창림정', latitude: 35.168444, longitude: 128.27935 },
  { id: '창녕-강남정', name: '창녕 강남정', latitude: 35.402506, longitude: 128.481308 },
  { id: '창녕-부곡정', name: '창녕 부곡정', latitude: 35.433669, longitude: 128.593386 },
  { id: '창녕-용산정', name: '창녕 용산정', latitude: 35.458942, longitude: 128.542689 },
  { id: '창녕-창녕정', name: '창녕 창녕정', latitude: 35.522286, longitude: 128.505619 },
  { id: '창원-강무정', name: '창원 강무정', latitude: 35.231522, longitude: 128.661786 },
  { id: '창원-벽해정', name: '창원 벽해정', latitude: 35.170086, longitude: 128.658919 },
  { id: '창원-진해정', name: '창원 진해정', latitude: 35.123203, longitude: 128.71195 },
  { id: '통영-열무정', name: '통영 열무정', latitude: 34.839956, longitude: 128.429517 },
  { id: '통영-장군정', name: '통영 장군정', latitude: 34.799747, longitude: 128.400489 },
  { id: '하동-고현정', name: '하동 고현정', latitude: 35.08985, longitude: 127.815675 },
  { id: '하동-금성정', name: '하동 금성정', latitude: 34.942572, longitude: 127.7948 },
  { id: '하동-금오정', name: '하동 금오정', latitude: 34.948983, longitude: 127.853058 },
  { id: '하동-옥산정', name: '하동 옥산정', latitude: 35.163928, longitude: 127.878322 },
  { id: '하동-용산정', name: '하동 용산정', latitude: 35.157103, longitude: 127.713442 },
  { id: '하동-이명정', name: '하동 이명정', latitude: 35.081903, longitude: 127.916867 },
  { id: '하동-청학정', name: '하동 청학정', latitude: 35.238075, longitude: 127.721689 },
  { id: '하동-하상정', name: '하동 하상정', latitude: 35.087225, longitude: 127.779869 },
  { id: '하동-화개정', name: '하동 화개정', latitude: 35.183803, longitude: 127.627122 },
  { id: '하동-횡강정', name: '하동 횡강정', latitude: 35.109219, longitude: 127.80825 },
  { id: '함안-가야정', name: '함안 가야정', latitude: 35.282811, longitude: 128.396431 },
  { id: '함안-마륜정', name: '함안 마륜정', latitude: 35.312692, longitude: 128.346694 },
  { id: '함안-백이정', name: '함안 백이정', latitude: 35.274331, longitude: 128.351361 },
  { id: '함안-산인정', name: '함안 산인정', latitude: 35.256075, longitude: 128.445358 },
  { id: '함안-성심정', name: '함안 성심정', latitude: 35.309322, longitude: 128.513747 },
  { id: '함안-와룡정', name: '함안 와룡정', latitude: 35.301614, longitude: 128.299767 },
  { id: '함양-관덕정', name: '함양 관덕정', latitude: 35.620719, longitude: 127.811944 },
  { id: '함양-지덕정', name: '함양 지덕정', latitude: 35.397417, longitude: 127.672614 },
  { id: '함양-호연정', name: '함양 호연정', latitude: 35.519283, longitude: 127.718075 },
  { id: '합천-의룡정', name: '합천 의룡정', latitude: 35.543072, longitude: 128.092142 },
  { id: '합천-죽죽정', name: '합천 죽죽정', latitude: 35.560953, longitude: 128.167156 },
  { id: '합천-초팔정', name: '합천 초팔정', latitude: 35.543133, longitude: 128.261833 },
  { id: '서귀포-백록정', name: '서귀포 백록정', latitude: 33.243519, longitude: 126.589033 },
  { id: '서귀포-산방정', name: '서귀포 산방정', latitude: 33.251783, longitude: 126.323747 },
  { id: '서귀포-삼다정', name: '서귀포 삼다정', latitude: 33.299903, longitude: 126.683881 },
  { id: '서귀포-천지정', name: '서귀포 천지정', latitude: 33.258917, longitude: 126.498183 },
  { id: '제주-미리내정', name: '제주 미리내정', latitude: 33.458894, longitude: 126.477908 },
  { id: '제주-한라정', name: '제주 한라정', latitude: 33.517694, longitude: 126.550003 },
  { id: '제승당-한산정', name: '제승당 한산정', latitude: 34.7941, longitude: 128.47156 }
];
const SELECTED_RANGE_STORAGE_KEY = 'arrow_sim_archery_range';
const LAST_PANEL_STORAGE_KEY = 'arrow_sim_last_panel';
const LAST_VIEW_STORAGE_KEY = 'arrow_sim_last_view';
const LAST_RANGE_SEARCH_STORAGE_KEY = 'arrow_sim_last_range_search';
const DIAGRAM_AREA_HEIGHT_STORAGE_KEY = 'arrow_sim_diagram_area_height';
const DIAGRAM_AREA_SIZES_STORAGE_KEY = 'arrow_sim_diagram_area_sizes_v1';
const DIAGRAM_AREA_VIEWS = ['target', 'side', 'top', 'front'];
const DIAGRAM_AREA_DEFAULTS = { target: 60, side: 60, top: 60, front: 60 };
let diagramAreaSizes = { ...DIAGRAM_AREA_DEFAULTS };
let diagramAreaLocks = { target: false, side: false, top: false, front: false };
// 외부 날씨 API에 직접 연결하지 않고 출처별 동일 출처 서버 프록시를 사용한다.
const WEATHER_API_URL = '/api/weather';
let weatherRequestSequence = 0;
let currentLocationWeatherSequence = 0;
let currentWeatherData = null;
let lastAppliedWeatherProvider = null;

function getTargetBearing() {
    const input = Number.parseFloat(document.getElementById('targetBearing')?.value);
  if (!Number.isFinite(input)) return 0;
  return ((input % 360) + 360) % 360;
}

function updateBallisticWindInputs(inputSnapshot = null) {
  const hasWeatherWind = currentWeatherData && Number.isFinite(currentWeatherData.windSpeed) && Number.isFinite(currentWeatherData.windDirection);
  // 출처 조회가 실패해도 현재 계산에 남는 입력값은 숨기지 않는다.
  setBallisticWindVisibility(Boolean(getSelectedArcheryRange()));
  if (!hasWeatherWind) return;
  const bearing = getTargetBearing();
  const differenceRad = (currentWeatherData.windDirection - bearing) * Math.PI / 180;
  // 기상 풍향은 '바람이 불어오는 방향'이다.
  // 종풍: 과녁에서 사대로 불어오면 음수, 횡풍: 과녁 오른쪽에서 왼쪽이면 음수.
  const longitudinalWind = -currentWeatherData.windSpeed * Math.cos(differenceRad);
  const crosswind = -currentWeatherData.windSpeed * Math.sin(differenceRad);
  const windX = document.getElementById('windX');
  const windY = document.getElementById('windY');
  if (windX && (!inputSnapshot || windX.value === inputSnapshot.windX)) windX.value = longitudinalWind.toFixed(2);
  if (windY && (!inputSnapshot || windY.value === inputSnapshot.windY)) windY.value = crosswind.toFixed(2);
  saveSettings();
  if (typeof drawScene === 'function') drawScene();
  updateSelectedWeatherSummary();
}

function updateSelectedWeatherSummary() {
  const value = id => document.getElementById(id)?.value;
  const display = (id, text) => setWeatherValue(id, text || '-');
  display('weatherWindX', value('windX') ? `${value('windX')}m/s` : '-');
  display('weatherWindY', value('windY') ? `${value('windY')}m/s` : '-');
  display('weatherBallisticAirDensity', value('airDensity') ? `${value('airDensity')}kg/m³` : '-');
  display('weatherTargetDistance', value('targetDistance') ? `${value('targetDistance')}m` : '-');
  display('weatherTargetHeight', value('targetHeight') ? `${value('targetHeight')}m` : '-');
}

function getSelectedArcheryRange() {
  const select = document.getElementById('archeryRangeSelect');
  return ARCHERY_RANGES.find(range => range.id === select?.value) || null;
}

// 북쪽을 0°, 시계 방향을 양수로 사용하는 목적지점 계산식입니다.
// Google 지도 타일은 저장하거나 캡처하지 않고, 계산된 좌표만 공식 지도 링크에 전달합니다.
function calculateDestinationCoordinate(latitude, longitude, bearing, distanceMeters) {
  const lat = Number(latitude);
  const lon = Number(longitude);
  const heading = Number(bearing);
  const distance = Number(distanceMeters);
  if (![lat, lon, heading, distance].every(Number.isFinite)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180 || distance < 0 || distance > 1000000) return null;
  const earthRadius = 6371000;
  const angularDistance = distance / earthRadius;
  const bearingRad = ((heading % 360) + 360) % 360 * Math.PI / 180;
  const latitudeRad = lat * Math.PI / 180;
  const longitudeRad = lon * Math.PI / 180;
  const targetLatitudeRad = Math.asin(
    Math.sin(latitudeRad) * Math.cos(angularDistance) +
    Math.cos(latitudeRad) * Math.sin(angularDistance) * Math.cos(bearingRad)
  );
  const targetLongitudeRad = longitudeRad + Math.atan2(
    Math.sin(bearingRad) * Math.sin(angularDistance) * Math.cos(latitudeRad),
    Math.cos(angularDistance) - Math.sin(latitudeRad) * Math.sin(targetLatitudeRad)
  );
  return {
    latitude: targetLatitudeRad * 180 / Math.PI,
    longitude: ((targetLongitudeRad * 180 / Math.PI + 540) % 360) - 180
  };
}

function formatCoordinate(coordinate) {
  return coordinate ? `${coordinate.latitude.toFixed(6)}, ${coordinate.longitude.toFixed(6)}` : '-';
}

function updateSatelliteMapPreview(options = {}) {
  const range = getSelectedArcheryRange();
  const archerText = document.getElementById('satelliteArcherCoordinate');
  const targetText = document.getElementById('satelliteTargetCoordinate');
  const vectorText = document.getElementById('satelliteTargetVector');
  const status = document.getElementById('satelliteMapStatus');
  const preview = document.getElementById('satelliteMapPreview');
  const mapElement = document.getElementById('googleSatelliteMap');
  const openButton = document.getElementById('openSatelliteMapBtn');
  if (!range) {
    if (archerText) archerText.textContent = '-';
    if (targetText) targetText.textContent = '-';
    if (vectorText) vectorText.textContent = '-';
    if (status) status.textContent = '활터를 선택하면 좌표를 계산합니다.';
    if (mapElement) mapElement.hidden = true;
    if (openButton) openButton.disabled = true;
    return null;
  }
  const bearing = Number(document.getElementById('targetBearing')?.value);
  const distance = Number(document.getElementById('targetDistance')?.value);
  const baseArcher = { lat: range.latitude, lng: range.longitude };
  const archer = googleSatelliteMapState.manualPositions?.archer || baseArcher;
  const calculatedTarget = calculateDestinationCoordinate(archer.lat, archer.lng, bearing, distance);
  const storedTarget = googleSatelliteMapState.manualPositions?.target;
  const targetPosition = !options.recalculateTarget && storedTarget
    ? storedTarget
    : calculatedTarget ? { lat: calculatedTarget.latitude, lng: calculatedTarget.longitude } : null;
  const target = targetPosition ? { latitude: targetPosition.lat, longitude: targetPosition.lng } : null;
  const actualBearing = targetPosition ? calculateCoordinateBearing(archer, targetPosition) : bearing;
  const actualDistance = targetPosition ? calculateCoordinateDistanceMeters(archer, targetPosition) : distance;
  if (archerText) archerText.textContent = formatCoordinate({ latitude: archer.lat, longitude: archer.lng });
  if (targetText) targetText.textContent = formatCoordinate(target);
  if (vectorText) vectorText.textContent = Number.isFinite(distance) && Number.isFinite(bearing)
    ? `${actualDistance.toFixed(1)}m · ${actualBearing.toFixed(1)}°`
    : '-';
  if (preview) preview.style.setProperty('--satellite-bearing', `${Number.isFinite(actualBearing) ? actualBearing : 0}deg`);
  if (status) status.textContent = target
    ? (googleSatelliteMapState.map
      ? 'Google 위성지도 연결됨 · 사대·계산된 과녁·사선 표시 중'
      : 'API 키 없이 좌표 계산만 사용 중 · Google 지도는 새 창에서 공식 링크로 엽니다.')
    : '방위각과 과녁 거리를 확인해 주세요.';
  if (!target && mapElement) mapElement.hidden = true;
  if (openButton) openButton.disabled = !target;
  if (target && topSatelliteMapState.map && isTopSatelliteMapEnabled()) {
    renderTopSatelliteMap({ range, archer, target, bearing: actualBearing, distance: actualDistance });
  }
  return target ? { range, archer, target, bearing: actualBearing, distance: actualDistance } : null;
}

function openSatelliteMap() {
  const result = updateSatelliteMapPreview();
  if (!result) return;
  const center = `${result.target.latitude.toFixed(6)},${result.target.longitude.toFixed(6)}`;
  const url = `https://www.google.com/maps/@?api=1&map_action=map&center=${encodeURIComponent(center)}&zoom=18&basemap=satellite`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

const GOOGLE_MAPS_KEY_STORAGE = 'arrow_sim_google_maps_api_key';
let googleMapsLoadPromise = null;
const googleSatelliteMapState = {
  map: null,
  archerMarker: null,
  targetMarker: null,
  line: null,
  key: '',
  manualPositions: null
};

// 위성 원본의 Google 카메라는 편집 때만 바뀐다. 결과 카메라는 CSS 등록 행렬만 바꾼다.
const topSatelliteMapState = {
  map: null, archerMarker: null, targetMarker: null, line: null, key: '',
  editMode: false, markersVisible: false, markerDragging: false,
  rotationOffset: 0, heading: 0, sourceWidth: 0, sourceHeight: 0,
  sourceCamera: null, sourcePoints: null, overlay: null, result: null,
  rangeId: null, generation: 0, rendering: null, renderMatrix: null, cameraRestorePending: false
};

function isTopSatelliteMapEnabled() {
  return Boolean(document.getElementById('topSatelliteMapEnabled')?.checked);
}

function updateTopSatelliteMapVisibility() {
  const element = document.getElementById('topSatelliteMap');
  if (!element) return;
  const visible = currentView === 'top' && isTopSatelliteMapEnabled() && Boolean(topSatelliteMapState.map);
  element.hidden = !visible;
  const image = document.getElementById('topSatelliteImage');
  if (image) image.hidden = true;
  const opacityInput = document.getElementById('topSatelliteMapOpacity');
  const opacity = Math.max(0.2, Math.min(1, Number(opacityInput?.value) || 0.82));
  const source = document.getElementById('topSatelliteSource');
  if (source) source.style.opacity = String(opacity);
  const output = document.getElementById('topSatelliteMapOpacityValue');
  if (output) output.textContent = `${Math.round(opacity * 100)}%`;
  const row = document.getElementById('topSatelliteMapOpacityRow');
  if (row) row.hidden = !isTopSatelliteMapEnabled();
}

function setTopSatelliteMarkersVisible(visible) {
  const state = topSatelliteMapState;
  state.markersVisible = Boolean(visible);
  [state.archerMarker, state.targetMarker].forEach(marker => {
    if (marker) marker.map = visible ? state.map : null;
  });
  if (state.line) state.line.setMap(visible ? state.map : null);
}

function getSatelliteSourceElement() {
  const parent = document.getElementById('topSatelliteMap');
  if (!parent) return null;
  let source = document.getElementById('topSatelliteSource');
  if (!source) {
    source = document.createElement('div');
    source.id = 'topSatelliteSource';
    source.style.cssText = 'position:absolute;left:0;top:0;transform-origin:0 0;';
    parent.append(source);
  }
  return source;
}

function updateSatelliteSourceSize() {
  const state = topSatelliteMapState;
  if (!state.sourceWidth || !state.sourceHeight) {
    const size = Math.min(4096, Math.max(1024, Math.ceil(2 * Math.hypot(dprWidth || 640, dprHeight || 640))));
    state.sourceWidth = size; state.sourceHeight = size;
  }
  const source = getSatelliteSourceElement();
  if (source) { source.style.width = `${state.sourceWidth}px`; source.style.height = `${state.sourceHeight}px`; }
}

// Google의 원래 로고·저작권·약관 링크를 회전된 원본 바깥의 고정 footer에 그대로 유지한다.
// 타일 캡처·다운로드·로고 재작성은 하지 않는다.
function preserveSatelliteAttribution() {
  const parent = document.getElementById('topSatelliteMap');
  const source = document.getElementById('topSatelliteSource');
  if (!parent || !source) return;
  let footer = parent.querySelector('.satellite-attribution');
  if (!footer) {
    footer = document.createElement('div'); footer.className = 'satellite-attribution';
    parent.append(footer);
  }
  const nodes = [...source.querySelectorAll('.gm-style-cc')];
  source.querySelectorAll('img[alt="Google"], img[alt="Google Maps"]').forEach(image => {
    const link = image.closest('a'); if (link) nodes.unshift(link);
  });
  nodes.forEach(node => {
    node.style.position = 'relative'; node.style.left = 'auto'; node.style.right = 'auto';
    node.style.top = 'auto'; node.style.bottom = 'auto'; node.style.transform = 'none';
    node.style.display = 'inline-block'; node.style.verticalAlign = 'bottom';
    footer.append(node);
  });
}

function captureSatelliteSourcePoints() {
  const state = topSatelliteMapState;
  const projection = state.overlay?.getProjection?.();
  const result = state.result;
  if (!projection || !result || state.markerDragging) return false;
  const a = projection.fromLatLngToContainerPixel(new google.maps.LatLng(result.archer.lat, result.archer.lng));
  const t = projection.fromLatLngToContainerPixel(new google.maps.LatLng(result.target.latitude, result.target.longitude));
  if (!a || !t || ![a.x, a.y, t.x, t.y].every(Number.isFinite) || Math.hypot(a.x-t.x, a.y-t.y) < 0.001) return false;
  // Google containerPixel의 중심은 CSS bounding rect(회전·확대 포함)를 사용한다.
  // 중심에 대한 GPS 상대 좌표만 취하고, 실제 원본 client 크기의 중심을 더한다.
  // 이렇게 해야 잠금 후 CSS 변환을 다시 읽어도 타일 원점이 변하지 않는다.
  const center = normalizeMapPosition(state.map.getCenter());
  const c = projection.fromLatLngToContainerPixel(new google.maps.LatLng(center.lat, center.lng));
  if (!c) return false;
  state.sourcePoints = [a, t].map(point => ({
    x: state.sourceWidth / 2 + point.x - c.x,
    y: state.sourceHeight / 2 + point.y - c.y
  }));
  state.sourceCamera = { center: normalizeMapPosition(state.map.getCenter()), zoom: Number(state.map.getZoom()),
    width: state.sourceWidth, height: state.sourceHeight, heading: 0 };
  preserveSatelliteAttribution();
  syncTopSatelliteMapToPlane();
  return true;
}

function syncTopSatelliteMapToPlane() {
  const state = topSatelliteMapState;
  const source = document.getElementById('topSatelliteSource');
  if (!source || !state.map || currentView !== 'top') return;
  if (state.editMode) {
    // 가운데의 실제 viewport를 편집: 이전 등록 행렬은 해제한다.
    source.style.transform = `translate(${(dprWidth-state.sourceWidth)/2}px, ${(dprHeight-state.sourceHeight)/2}px)`;
    return;
  }
  if (!state.sourcePoints) return;
  const destination = getTopViewAlignmentPoints();
  if (!destination) return;
  const pan = getViewPan('top');
  const first = { x: destination.archer.x + pan.x, y: destination.archer.y + pan.y };
  const second = { x: destination.target.x + pan.x, y: destination.target.y + pan.y };
  const matrix = BackgroundTransform.registerSimilarity(...state.sourcePoints, first, second);
  if (!matrix) return;
  state.renderMatrix = matrix;
  source.style.transform = `matrix(${matrix.join(',')})`;
  preserveSatelliteAttribution();
}

function alignTopSatelliteMapOrigin() { captureSatelliteSourcePoints(); }
function getTopSatelliteEditingHeading() { return (Number(topSatelliteMapState.rotationOffset) + 3600) % 360; }

function setTopSatelliteMapEditMode(enabled) {
  const state = topSatelliteMapState;
  state.editMode = Boolean(enabled);
  const button = document.getElementById('topSatelliteMapEditToggle');
  if (button) {
    button.setAttribute('aria-pressed', String(state.editMode));
    button.textContent = state.editMode ? '위치 조정 완료·잠금' : '잠금 해제·위치 조정';
  }
  document.querySelector('.sim-container')?.classList.toggle('top-satellite-editing', state.editMode);
  const mapEnabled = document.getElementById('topSatelliteMapEnabled');
  if (state.editMode && mapEnabled) mapEnabled.checked = true;
  ['topSatellitePhotoRotation', 'topSatellitePhotoRotationNumber', 'topSatellitePhotoRotationReset'].forEach(id => {
    const control = document.getElementById(id); if (control) control.disabled = !state.editMode;
  });
  state.map?.setOptions({ gestureHandling: state.editMode ? 'greedy' : 'none',
    draggable: state.editMode, scrollwheel: state.editMode, zoomControl: state.editMode,
    disableDoubleClickZoom: !state.editMode, heading: state.editMode ? getTopSatelliteEditingHeading() : 0, tilt: 0 });
  setTopSatelliteMarkersVisible(state.editMode);
  if (!state.editMode) {
    // 기본 GPS도 두 점 모두 저장해 물리 입력이 변해도 지도 기준점은 유지된다.
    if (state.result) googleSatelliteMapState.manualPositions = {
      archer: { ...state.result.archer }, target: { lat: state.result.target.latitude, lng: state.result.target.longitude }
    };
    captureSatelliteSourcePoints();
    scheduleCurrentRangeProfileSave();
  }
  const status = document.getElementById('topSatelliteMapEditStatus');
  if (status) status.textContent = state.editMode
    ? '핀을 이동하고 지도 자체를 확대·이동하세요. 완료하면 두 GPS 점이 도면에 정렬되고 배경 편집이 잠깁니다.'
    : '위성 배경 잠금: 사대·과녁에 정렬했습니다. 화면 확대·이동·발시 추적은 결과와 함께 움직입니다. 활터 프로필 보관은 저장 버튼을 누르세요.';
  syncTopSatelliteMapToPlane(); updateTopSatelliteMapVisibility(); saveSettings();
}

async function renderTopSatelliteMap(result) {
  const state = topSatelliteMapState;
  if (!result || result.range?.id !== getSelectedArcheryRange()?.id || !window.google?.maps?.importLibrary || !isTopSatelliteMapEnabled()) return;
  state.result = result;
  const token = state.generation;
  if (state.rendering) { await state.rendering; if (token !== state.generation) return; }
  const render = async () => {
    try {
      const [{ Map }, { AdvancedMarkerElement }] = await Promise.all([
        google.maps.importLibrary('maps'), google.maps.importLibrary('marker')
      ]);
      if (token !== state.generation || !isTopSatelliteMapEnabled()) return;
      result = state.result;
      const archer = result.archer;
      const target = { lat: result.target.latitude, lng: result.target.longitude };
      const changedRange = state.rangeId !== result.range.id;
      updateSatelliteSourceSize();
      if (!state.map) {
        const camera = state.sourceCamera;
        state.map = new Map(getSatelliteSourceElement(), {
          center: camera?.center || getSatelliteMapCenter(archer, target),
          zoom: Number.isFinite(camera?.zoom) ? camera.zoom : getSatellitePhotoZoomForDistance(result.distance),
          heading: 0, tilt: 0, mapTypeId: 'satellite', mapId: 'DEMO_MAP_ID',
          fullscreenControl: false, streetViewControl: false, mapTypeControl: false,
          gestureHandling: 'none', draggable: false, scrollwheel: false, zoomControl: false,
          disableDoubleClickZoom: true, clickableIcons: false
        });
        state.overlay = new google.maps.OverlayView();
        state.overlay.onAdd = () => {};
        state.overlay.onRemove = () => {};
        state.overlay.draw = () => captureSatelliteSourcePoints();
        state.overlay.setMap(state.map);
        state.map.addListener('idle', () => {
          captureSatelliteSourcePoints();
          scheduleCurrentRangeProfileSave();
        });
        state.archerMarker = new AdvancedMarkerElement({ map: state.map, position: archer,
          gmpDraggable: true, title: '사대 GPS', content: createPinMarkerContent('#0071e3', 28) });
        state.targetMarker = new AdvancedMarkerElement({ map: state.map, position: target,
          gmpDraggable: true, title: '과녁 GPS', content: createPinMarkerContent('#ff3b30', 28) });
        ['archer', 'target'].forEach(type => {
          const marker = state[`${type}Marker`];
          marker.addEventListener('gmp-dragstart', lockTopSatelliteViewportForMarkerDrag);
          marker.addEventListener('gmp-dragend', () => {
            handleSatelliteMarkerDrag(type, marker);
            restoreTopSatelliteViewportAfterMarkerDrag();
            captureSatelliteSourcePoints(); scheduleCurrentRangeProfileSave();
          });
        });
        state.line = new google.maps.Polyline({ map: state.map, path: [archer, target],
          geodesic: true, strokeColor: '#ffffff', strokeOpacity: 0.62, strokeWeight: 1 });
      } else {
        // 같은 활터의 입력/날씨 갱신·핀 이동에서는 원본 카메라를 절대로 초기화하지 않는다.
        if (changedRange || state.cameraRestorePending) {
          const camera = state.sourceCamera;
          state.map.setOptions({ center: camera?.center || getSatelliteMapCenter(archer, target),
            zoom: Number.isFinite(camera?.zoom) ? camera.zoom : getSatellitePhotoZoomForDistance(result.distance),
            heading: 0, tilt: 0 });
          google.maps.event.trigger(state.map, 'resize');
        }
        state.archerMarker.position = archer; state.targetMarker.position = target;
        state.line.setPath([archer, target]);
      }
      state.cameraRestorePending = false;
      state.rangeId = result.range.id;
      state.map.setOptions({ gestureHandling: state.editMode ? 'greedy' : 'none', draggable: state.editMode,
        scrollwheel: state.editMode, zoomControl: state.editMode, disableDoubleClickZoom: !state.editMode });
      setTopSatelliteMarkersVisible(state.editMode);
      captureSatelliteSourcePoints(); updateTopSatelliteMapVisibility(); syncTopSatelliteMapToPlane();
      if (typeof drawScene === 'function') drawScene();
    } catch (error) {
      const status = document.getElementById('topSatelliteMapEditStatus');
      if (status) status.textContent = '위성지도를 표시하지 못했습니다. API 키·지도 권한·도메인 제한을 확인해 주세요.';
      console.error('평면도 위성지도 렌더링 실패', error);
    }
  };
  state.rendering = render();
  await state.rendering; state.rendering = null;
}

function getGoogleMapsApiKey() {
  const personalKey = String(document.getElementById('googleMapsApiKeyInput')?.value || '').trim();
  return personalKey || WeatherServices.getConfig().googleMapsApiKey;
}

function createMapMarkerContent(label, color, size = 38) {
  const element = document.createElement('div');
  element.textContent = label;
  const safeSize = Math.max(18, Number(size) || 38);
  element.style.cssText = `display:grid;place-items:center;width:${safeSize}px;height:${safeSize}px;border-radius:50%;background:${color};border:1.5px solid #fff;box-shadow:0 2px 5px rgba(0,0,0,.35);color:#fff;font:700 ${Math.max(8, Math.round(safeSize * 0.3))}px -apple-system,BlinkMacSystemFont,sans-serif;white-space:nowrap;`;
  return element;
}

function createPinMarkerContent(color, size = 28) {
  const element = document.createElement('div');
  const safeSize = Math.max(22, Number(size) || 28);
  element.setAttribute('aria-label', color === '#ff3b30' ? '과녁 위치 핀' : '사대 위치 핀');
  element.style.cssText = `position:relative;width:${safeSize}px;height:${Math.round(safeSize * 1.28)}px;display:block;`;
  const pin = document.createElement('span');
  const tipHeight = Math.ceil(2 + (safeSize - 4) / 2 + (safeSize - 4) / Math.SQRT2);
  element.style.height = `${tipHeight}px`;
  const dot = document.createElement('span');
  pin.style.cssText = `position:absolute;left:2px;top:2px;width:${safeSize - 4}px;height:${safeSize - 4}px;box-sizing:border-box;background:${color};border:2px solid #fff;border-radius:50% 50% 50% 0;box-shadow:0 2px 5px rgba(0,0,0,.42);transform:rotate(-45deg);transform-origin:50% 50%;`;
  dot.style.cssText = `position:absolute;left:50%;top:50%;width:${Math.max(6, Math.round(safeSize * .25))}px;height:${Math.max(6, Math.round(safeSize * .25))}px;background:#fff;border-radius:50%;transform:translate(-50%,-50%) rotate(45deg);`;
  pin.append(dot);
  element.append(pin);
  return element;
}

function loadGoogleMapsApi(apiKey) {
  if (window.google?.maps?.importLibrary) return Promise.resolve();
  if (googleMapsLoadPromise) return googleMapsLoadPromise;
  googleMapsLoadPromise = new Promise((resolve, reject) => {
    const callbackName = `__arrowGoogleMapsReady_${Date.now()}`;
    const script = document.createElement('script');
    const params = new URLSearchParams({ key: apiKey, v: 'weekly', loading: 'async', callback: callbackName });
    window[callbackName] = () => {
      delete window[callbackName];
      resolve();
    };
    script.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
    script.async = true;
    script.defer = true;
    script.onerror = () => {
      delete window[callbackName];
      googleMapsLoadPromise = null;
      reject(new Error('Google Maps JavaScript API를 불러오지 못했습니다. 키와 도메인 제한을 확인하세요.'));
    };
    document.head.appendChild(script);
  });
  return googleMapsLoadPromise;
}

// 사대와 과녁을 한 화면에 함께 담기 위한 거리별 위성지도 줌 단계입니다.
function getSatelliteZoomForDistance(distanceMeters) {
  const distance = Number(distanceMeters);
  if (!Number.isFinite(distance) || distance <= 0) return 18;
  if (distance <= 35) return 19;
  if (distance <= 70) return 18;
  if (distance <= 130) return 17;
  if (distance <= 220) return 16;
  if (distance <= 400) return 15;
  if (distance <= 800) return 14;
  return 13;
}

// 동적 위성 원본은 일반 위치 확인 지도보다 한 단계 확대해 지상 세부 묘사를 확보한다.
function getSatellitePhotoZoomForDistance(distanceMeters) {
  return Math.min(19, getSatelliteZoomForDistance(distanceMeters) + 1);
}

function getSatelliteMapCenter(archerPosition, targetPosition) {
  return {
    lat: (archerPosition.lat + targetPosition.lat) / 2,
    lng: (archerPosition.lng + targetPosition.lng) / 2
  };
}

function getTopSatelliteMapCenter(archerPosition, targetPosition) {
  const ratio = 0.4;
  return {
    lat: archerPosition.lat + (targetPosition.lat - archerPosition.lat) * ratio,
    lng: archerPosition.lng + (targetPosition.lng - archerPosition.lng) * ratio
  };
}

function getTopSatelliteMapHeading(archerPosition, targetPosition, fallbackBearing = 0) {
  const calculated = calculateCoordinateBearing(archerPosition, targetPosition);
  const bearing = Number.isFinite(calculated) ? calculated : Number(fallbackBearing);
  return Number.isFinite(bearing) ? (bearing + 360) % 360 : 0;
}

function normalizeMapPosition(position) {
  if (!position) return null;
  const lat = typeof position.lat === 'function' ? position.lat() : Number(position.lat);
  const lng = typeof position.lng === 'function' ? position.lng() : Number(position.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

function calculateCoordinateDistanceMeters(start, end) {
  const earthRadius = 6371000;
  const lat1 = start.lat * Math.PI / 180;
  const lat2 = end.lat * Math.PI / 180;
  const dLat = (end.lat - start.lat) * Math.PI / 180;
  const dLng = (end.lng - start.lng) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function calculateCoordinateBearing(start, end) {
  const lat1 = start.lat * Math.PI / 180;
  const lat2 = end.lat * Math.PI / 180;
  const dLng = (end.lng - start.lng) * Math.PI / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function getMapPositionFromLocalMeters(origin, bearingDegrees, forwardMeters, rightMeters) {
  const earthRadius = 6371000;
  const bearingRad = bearingDegrees * Math.PI / 180;
  const northMeters = forwardMeters * Math.cos(bearingRad) - rightMeters * Math.sin(bearingRad);
  const eastMeters = forwardMeters * Math.sin(bearingRad) + rightMeters * Math.cos(bearingRad);
  return {
    lat: origin.lat + northMeters / earthRadius * 180 / Math.PI,
    lng: origin.lng + eastMeters / (earthRadius * Math.cos(origin.lat * Math.PI / 180)) * 180 / Math.PI
  };
}

function buildSatelliteBallisticPath(result) {
  const origin = result.archer;
  const bearing = Number(result.bearing);
  const distance = Math.max(1, Number(result.distance));
  const windForward = Number(document.getElementById('windX')?.value) || 0;
  const windRight = Number(document.getElementById('windY')?.value) || 0;
  const velocity = Math.max(1, Number(document.getElementById('velocity')?.value) || 60);
  const angle = Number(document.getElementById('angle')?.value) || 0;
  const flightTime = distance / Math.max(1, velocity * Math.cos(angle * Math.PI / 180));
  const points = [];
  const steps = 24;
  for (let index = 0; index <= steps; index += 1) {
    const progress = index / steps;
    const elapsed = flightTime * progress;
    const forwardDrift = Math.max(-distance * 0.25, Math.min(distance * 0.25, windForward * elapsed * 0.25));
    const rightDrift = Math.max(-distance * 0.25, Math.min(distance * 0.25, 0.5 * windRight * elapsed ** 2 * 0.25));
    points.push(getMapPositionFromLocalMeters(origin, bearing, distance * progress + forwardDrift, rightDrift));
  }
  return points;
}

function getStoredSatellitePositions(profile) {
  const positions = profile?.satellitePositions;
  const archer = normalizeMapPosition(positions?.archer);
  const target = normalizeMapPosition(positions?.target);
  return archer && target ? { archer, target } : null;
}

function lockTopSatelliteViewportForMarkerDrag() {
  const map = topSatelliteMapState.map;
  if (!map) return;
  topSatelliteMapState.markerDragging = true;
  map.setOptions({ gestureHandling: 'none', draggable: false, scrollwheel: false, disableDoubleClickZoom: true, zoomControl: false });
}

function restoreTopSatelliteViewportAfterMarkerDrag() {
  const map = topSatelliteMapState.map;
  if (!map) return;
  topSatelliteMapState.markerDragging = false;
  if (topSatelliteMapState.editMode) {
    map.setOptions({ gestureHandling: 'greedy', draggable: true, scrollwheel: true, disableDoubleClickZoom: false, zoomControl: true, minZoom: 13, maxZoom: 18 });

  }
}

function handleSatelliteMarkerDrag(markerType, marker) {
  const position = normalizeMapPosition(marker?.position);
  if (!position) return;
  const range = getSelectedArcheryRange();
  if (!range) return;
  if (!googleSatelliteMapState.manualPositions?.archer || !googleSatelliteMapState.manualPositions?.target) {
    const effective = topSatelliteMapState.result || updateSatelliteMapPreview();
    if (effective) googleSatelliteMapState.manualPositions = { archer: { ...effective.archer },
      target: { lat: effective.target.latitude, lng: effective.target.longitude } };
  }
  googleSatelliteMapState.manualPositions = googleSatelliteMapState.manualPositions || {};
  googleSatelliteMapState.manualPositions[markerType] = position;
  const archer = googleSatelliteMapState.manualPositions.archer;
  const target = googleSatelliteMapState.manualPositions.target;
  if (archer && target) {
    // 위성사진에서 조정한 GPS는 오버레이의 기준점으로만 사용한다.
    // 탄도 계산용 방위각·거리·고도차 입력값이나 활터 프로필 값을
    // 핀 이동으로 자동 변경하지 않는다.
  }
  const result = updateSatelliteMapPreview();
  const status = document.getElementById('satelliteMapStatus');
  if (result && status) status.textContent = '지도 위치를 조정했습니다. 활터 프로필 저장 버튼을 누르면 이 위치를 보관합니다.';
  if (typeof drawScene === 'function') drawScene();
  const topEditStatus = document.getElementById('topSatelliteMapEditStatus');
  if (topEditStatus && topSatelliteMapState.editMode) topEditStatus.textContent = `${markerType === 'archer' ? '사대' : '과녁'} 위치를 반영했습니다. 다른 마커도 조정할 수 있습니다.`;
}

async function renderGoogleSatelliteMap(result) {
  // 위성 원본은 평면도의 한 지도만 사용한다. 설정 카드는 좌표/연결 상태만 표시한다.
  const status = document.getElementById('satelliteMapStatus');
  if (status && result) status.textContent = 'Google API 연결됨 · 평면도 위성 배경을 켠 뒤 위치를 조정하세요.';
}

async function connectGoogleSatelliteMap() {
  const input = document.getElementById('googleMapsApiKeyInput');
  const button = document.getElementById('loadGoogleMapsBtn');
  const status = document.getElementById('satelliteMapStatus');
  const result = updateSatelliteMapPreview();
  if (!input?.value.trim()) {
    try { localStorage.removeItem(GOOGLE_MAPS_KEY_STORAGE); } catch (_) { /* 공용 키 연결은 계속 */ }
    await WeatherServices.loadConfig();
  }
  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) {
    if (status) status.textContent = 'Google Maps 키를 직접 입력하거나 Vercel에 GOOGLE_MAPS_API_KEY를 설정해 주세요. 키 없이도 좌표 계산은 가능합니다.';
    input?.focus();
    return;
  }
  if (!result) {
    if (status) status.textContent = '먼저 활터를 선택하고 과녁 거리·방위각을 입력해 주세요.';
    return;
  }
  if (googleSatelliteMapState.key && googleSatelliteMapState.key !== apiKey) {
    if (status) status.textContent = 'API 키가 변경되었습니다. 새 키를 적용하려면 페이지를 새로고침해 주세요.';
    return;
  }
  if (button) button.disabled = true;
  if (status) status.textContent = 'Google Maps JavaScript API 연결 중...';
  try {
    // 환경변수의 공용 지도 키는 개인 키 저장소에 복사하지 않는다.
    if (input?.value.trim()) {
      try { localStorage.setItem(GOOGLE_MAPS_KEY_STORAGE, apiKey); } catch (_) { /* 연결은 계속 */ }
    }
    await loadGoogleMapsApi(apiKey);
    googleSatelliteMapState.key = apiKey;
    const currentResult = updateSatelliteMapPreview();
    if (currentResult) {
      await renderGoogleSatelliteMap(currentResult);
      await renderTopSatelliteMap(currentResult);
    }
  } catch (error) {
    if (status) status.textContent = error.message || 'Google Maps 연결에 실패했습니다.';
  } finally {
    if (button) button.disabled = false;
  }
}

function setBallisticWindVisibility(visible) {
  ['windX', 'windY'].forEach(id => {
    const input = document.getElementById(id);
    const group = input?.closest('.form-group, .weather-input-cell');
    if (group) group.hidden = !visible;
  });
}

function filterArcheryRanges(query = '', showResults = true) {
  const select = document.getElementById('archeryRangeSelect');
  const results = document.getElementById('archeryRangeSearchResults');
  if (!select) return;
  const term = query.trim().toLowerCase();
  const selectedId = select.value;
  const matches = ARCHERY_RANGES.filter(range => !term || range.name.toLowerCase().includes(term));
  const selected = ARCHERY_RANGES.find(range => range.id === selectedId);
  const visible = selected && !matches.some(range => range.id === selected.id) ? [selected, ...matches] : matches;
  select.innerHTML = '';
  visible.forEach(range => select.appendChild(new Option(range.name, range.id)));
  if (visible.some(range => range.id === selectedId)) select.value = selectedId;
  if (results) {
    results.classList.toggle('is-visible', showResults);
    results.innerHTML = '';
    if (!matches.length) {
      results.innerHTML = '<div class="range-search-empty">검색 결과가 없습니다.</div>';
      return;
    }
    // 검색어에 해당하는 전체 활터를 표시해 목록 안에서 스크롤로 확인할 수 있게 한다.
    matches.forEach(range => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `range-search-option${range.id === selectedId ? ' is-selected' : ''}`;
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', range.id === selectedId ? 'true' : 'false');
      button.textContent = range.name;
      button.addEventListener('click', () => {
        select.value = range.id;
        const search = document.getElementById('archeryRangeSearch');
        if (search) search.value = range.name;
        results.classList.remove('is-visible');
        results.innerHTML = '';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      results.appendChild(button);
    });
  }
}

function degreesToRadians(degrees) {
  return degrees * Math.PI / 180;
}

function distanceBetweenCoordinates(lat1, lon1, lat2, lon2) {
  const earthRadius = 6371;
  const dLat = degreesToRadians(lat2 - lat1);
  const dLon = degreesToRadians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(degreesToRadians(lat1)) * Math.cos(degreesToRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function findNearestArcheryRange(latitude, longitude, maxDistanceKm = 1.5) {
  let nearest = null;
  ARCHERY_RANGES.forEach(range => {
    const distanceKm = distanceBetweenCoordinates(latitude, longitude, range.latitude, range.longitude);
    if (!nearest || distanceKm < nearest.distanceKm) nearest = { range, distanceKm };
  });
  return nearest && nearest.distanceKm <= maxDistanceKm ? nearest : null;
}

function setWeatherSourceLabel(id, provider, source = null, current = null) {
  setWeatherValue(id, WeatherServices.sourceText(provider, source, current));
}

function renderCurrentLocationWeather(current, latitude, longitude, source = null, provider = WeatherServices.getProvider()) {
  const nearest = findNearestArcheryRange(latitude, longitude);
  const nameEl = document.getElementById('currentLocationRangeName');
  const status = document.getElementById('currentLocationWeatherStatus');
  if (nameEl) nameEl.textContent = nearest ? `현재 활터: ${nearest.range.name} (${nearest.distanceKm.toFixed(1)}km)` : '현재 위치에 등록된 활터가 없습니다.';
  const displayTime = source?.wind_is_aws_idw && source.wind_time ? source.wind_time : current.time;
  if (status) status.textContent = `${nearest ? '현재 위치 GPS와 등록된 활터가 일치합니다.' : '검색한 활터와 별도로 표시합니다.'}`;
  setWeatherValue('currentLocationWeatherTime', `자료 시각 ${formatWeatherUpdatedAt(displayTime)}`);
  const num = WeatherServices.numberOrNull;
  const density = calculateAirDensity(current.temperature_2m, current.relative_humidity_2m, current.surface_pressure);
  const values = {
    currentWeatherTemperature: num(current.temperature_2m) !== null ? `${Number(current.temperature_2m).toFixed(1)}℃` : '-',
    currentWeatherHumidity: num(current.relative_humidity_2m) !== null ? `${Math.round(Number(current.relative_humidity_2m))}%` : '-',
    currentWeatherPrecipitation: num(current.precipitation_probability) !== null ? `${Math.round(Number(current.precipitation_probability))}%` : '-',
    currentWeatherWind: num(current.wind_speed_10m) !== null ? `${Number(current.wind_speed_10m).toFixed(1)}m/s` : '-',
    currentWeatherWindDirection: num(current.wind_speed_10m) === 0 ? '무풍 (풍향 의미 없음)' : `${formatWindDirection(num(current.wind_direction_10m))}에서 불어옴`,
    currentWeatherAirDensity: Number.isFinite(density) ? `${density.toFixed(3)}kg/m³` : '기압 미제공'
  };
  Object.entries(values).forEach(([id, value]) => setWeatherValue(id, value));
  setWeatherSourceLabel('currentLocationWeatherSource', provider, source, current);
}

async function loadCurrentLocationWeather() {
  const status = document.getElementById('currentLocationWeatherStatus');
  const provider = WeatherServices.getProvider();
  const requestId = ++currentLocationWeatherSequence;
  const credentialRevision = WeatherServices.getCredentialRevision();
  const isCurrent = () => requestId === currentLocationWeatherSequence && provider === WeatherServices.getProvider() && credentialRevision === WeatherServices.getCredentialRevision();
  if (!navigator.geolocation) {
    if (status) status.textContent = '이 브라우저에서는 현재 위치를 사용할 수 없습니다.';
    return;
  }
  if (status) status.textContent = '현재 위치를 확인하는 중...';
  navigator.geolocation.getCurrentPosition(async ({ coords }) => {
    if (!isCurrent()) return;
    try {
      if (status) status.textContent = provider === 'kma' ? '기상청 현재 위치 날씨 조회 중… 최대 약 25초 기다려 주세요.' : '현재 위치 날씨 조회 중…';
      const params = new URLSearchParams({ latitude: coords.latitude, longitude: coords.longitude, provider, timezone: 'Asia/Seoul', _t: String(Date.now()), ...(Number.isFinite(coords.altitude) ? { elevation: coords.altitude } : {}), ...(provider === 'kma' ? { kmaMode: 'actual', awsWind: '1' } : {}) });
      const data = await fetchWeatherWithRetry(`${WEATHER_API_URL}?${params}`);
      if (!isCurrent()) return;
      const normalized = WeatherServices.normalize(data, provider);
      renderCurrentLocationWeather(normalized.current, coords.latitude, coords.longitude, normalized.source, provider);
    } catch (error) {
      if (!isCurrent()) return;
      if (status) status.textContent = `현재 위치 날씨 조회 실패: ${weatherErrorMessage(error)}`;
    }
  }, error => {
    if (!isCurrent()) return;
    if (status) status.textContent = error.code === error.PERMISSION_DENIED ? '현재 위치 권한이 거부되었습니다.' : '현재 위치를 확인하지 못했습니다.';
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 });
}

function formatWindDirection(degrees) {
  if (!Number.isFinite(degrees)) return '-';
  const directions = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
  return `${directions[Math.round(degrees / 45) % 8]} (${Math.round(degrees)}°)`;
}

function calculateAirDensity(temperatureC, humidity, pressureHpa) {
  const values = [temperatureC, humidity, pressureHpa].map(WeatherServices.numberOrNull);
  if (values.some(value => value === null) || values[2] <= 0) return null;
  const [temperature, relativeHumidity, pressure] = values;
  const tempK = temperature + 273.15;
  if (tempK <= 0) return null;
  const pressurePa = pressure * 100;
  const rh = Math.max(0, Math.min(100, relativeHumidity)) / 100;
  const saturationVaporHpa = 6.112 * Math.exp((17.67 * temperature) / (temperature + 243.5));
  const vaporPressurePa = rh * saturationVaporHpa * 100;
  const dryAirPressurePa = pressurePa - vaporPressurePa;
  const density = (dryAirPressurePa / (287.05 * tempK)) + (vaporPressurePa / (461.495 * tempK));
  return Number.isFinite(density) && density > 0 ? density : null;
}

function getCurrentPrecipitationProbability(data) { return WeatherServices.precipitationProbability(data); }
function getWeatherCacheKey(range, provider = WeatherServices.getProvider()) { return `arrow_sim_weather_${provider}_${range.id}`; }
function readCachedWeather(range, provider = WeatherServices.getProvider()) { return WeatherServices.readCache(range, provider); }
function writeCachedWeather(range, current, source, provider = WeatherServices.getProvider(), hourly = null, parts = null) { WeatherServices.writeCache(range, current, source, provider, hourly, parts); }

function weatherErrorMessage(error) {
  const messages = {
    kma_not_configured: '아래 개인 기상청 키를 저장하거나 Vercel에 공용 KMA_API_KEY를 설정하고 재배포해 주세요.',
    kma_invalid_key: '개인 기상청 키의 형식·길이를 확인하고 다시 저장해 주세요.',
    weather_insecure_context: '개인 키 조회는 HTTPS 앱 주소에서 사용해 주세요. GitHub Pages만으로는 프록시를 실행할 수 없습니다.',
    unsupported_media_type: '날씨 서버를 v5.54 이상으로 함께 배포해 주세요.',
    method_not_allowed: '개인 키를 사용하려면 날씨 서버도 v5.54 이상으로 함께 배포해 주세요.',
    kma_auth_error: '기상청 API허브 인증키와 API 이용 권한을 확인해 주세요.',
    kma_out_of_area: '기상청 단기예보 지원 지역이 아닙니다. Open-Meteo를 선택해 주세요.',
    kma_invalid_request: '현재 위치 좌표를 확인하거나 Open-Meteo를 선택해 주세요.',
    kma_no_data: '기상청 예보 자료가 아직 없습니다. 잠시 후 다시 조회해 주세요.',
    kma_timeout: '기상청 서버가 대기시간 내 응답하지 않았습니다. 키 오류로 확정된 것은 아닙니다. 잠시 후 새로고침해 주세요. (KMA 시간초과)',
    kma_client_timeout: '앱에서 기상청 조회를 25초 기다렸지만 완료되지 않았습니다. 네트워크나 Vercel 연결을 확인해 주세요. (앱 대기초과)',
    aws_not_configured: 'AWS 조회용 KMA_API_KEY가 서버에 설정되지 않았습니다. 개인 키가 아닌 Vercel 서버 환경변수도 확인해 주세요.',
    aws_auth_error: 'AWS 매분자료 API 이용신청·authKey 권한 또는 키 유효기간을 확인해 주세요. 4.1~4.3 승인과 AWS 승인은 별도일 수 있습니다.',
    aws_timeout: '기상청 AWS 매분자료 응답 시간이 초과되었습니다. 잠시 후 다시 조회해 주세요.',
    aws_invalid_response: 'AWS 응답 형식을 해석하지 못했습니다. API 응답 형식과 서버 코드를 확인해 주세요.',
    aws_no_observations: 'AWS 응답에 관측자료가 없습니다. 조회시각 또는 API 제공 상태를 확인해 주세요.',
    aws_no_valid_stations: 'GPS·고도 필터를 통과한 AWS 관측소가 없습니다. GPS 고도 또는 주변 관측소 자료를 확인해 주세요.',
    aws_upstream_error: '기상청 AWS 매분자료 서버 연결에 실패했습니다. API 권한·호출한도·네트워크를 확인해 주세요.',
    weather_timeout: '날씨 응답 대기시간을 초과했습니다. 네트워크를 확인하고 다시 조회해 주세요.',
    weather_proxy_timeout: 'Vercel 날씨 프록시의 응답 시간이 초과되었습니다. 서버까지 포함해 최신 전체 코드를 재배포해 주세요. (프록시 시간초과)',
    weather_proxy_unavailable: '날씨 서버 경로를 찾지 못했습니다. GitHub Pages가 아닌 전체 앱을 배포한 Vercel 주소에서 사용해 주세요.',
    weather_proxy_error: '날씨 서버가 정상 응답을 반환하지 못했습니다. Vercel 배포와 함수 오류를 확인해 주세요.',
    kma_upstream_error: '기상청 연결에 실패했습니다. 키·이용 권한·호출 한도를 확인해 주세요.'
  };
  let message = Object.hasOwn(messages, error?.code) ? messages[error.code] : '서버 연결을 확인하고 잠시 후 다시 조회해 주세요.';
  if (typeof error?.code !== 'string' || !error.code.startsWith('kma_')) return message;
  const details = safeKmaErrorDiagnostics(error);
  const resultMessages = {
    '20': '기상청이 요청한 서비스 접근을 거부했습니다. 승인 완료 상태라면 현재 키에 연결된 해당 API의 이용 권한을 확인해 주세요.',
    '30': '기상청에서 미등록 인증키로 응답했습니다. 마이페이지의 authKey와 앱에 저장된 키가 같은지 확인해 주세요.',
    '31': '기상청 API 활용기간이 만료되었습니다. 이용기간 연장을 확인해 주세요.',
    '32': '기상청에 등록되지 않은 서버 IP입니다. 휴대전화 IP가 아닌 Vercel 서버의 호출 IP 등록을 확인해 주세요.',
    '22': '기상청 일일 호출 한도를 초과했습니다. 다음 날 다시 조회하거나 한도 상향을 신청해 주세요.',
    '401': '기상청에서 인증을 거부했습니다. 이 응답만으로 키 오류·권한 미승인 중 하나로 확정할 수 없습니다. 저장된 인증키와 해당 API의 권한·이용기간을 확인해 주세요.',
    '403': '기상청이 API 접근을 거부했습니다. 이 응답만으로 거부 원인을 확정할 수 없습니다. 승인 완료 상태라면 해당 호출 경로의 이용 권한과 서버 IP 제한을 확인해 주세요.'
  };
  if (Object.hasOwn(resultMessages, details.resultCode)) message = resultMessages[details.resultCode];
  else if (error.code === 'kma_auth_error' && [401, 403].includes(details.upstreamStatus)) message = resultMessages[String(details.upstreamStatus)];
  const labels = [];
  if (details.keySource) labels.push(details.keySource === 'personal' ? '개인 키' : '공용 키');
  if (details.upstreamStatus) labels.push(`HTTP ${details.upstreamStatus}`);
  if (details.resultCode) labels.push(`KMA ${details.resultCode}`);
  return labels.length ? `${message} (${labels.join(' · ')})` : message;
}

function safeKmaErrorDiagnostics(value) {
  const details = {};
  // 외부 본문·resultMsg·임의 코드는 화면/에러에 옮기지 않는다.
  const codes = ['01', '02', '03', '04', '05', '10', '11', '12', '20', '22', '23', '29', '30', '31', '32', '99', '401', '403', '404'];
  if (Number.isInteger(value?.upstreamStatus) && value.upstreamStatus >= 100 && value.upstreamStatus <= 599) details.upstreamStatus = value.upstreamStatus;
  if (codes.includes(value?.resultCode)) details.resultCode = value.resultCode;
  if (['personal', 'server'].includes(value?.keySource)) details.keySource = value.keySource;
  return details;
}

async function fetchWeatherWithRetry(url, attempts = 2) {
  // 요청 시작 때 키를 고정한다. 재시도 중 키가 변경돼도 섞어 보내지 않는다.
  const request = WeatherServices.buildWeatherRequest(url);
  const provider = new URLSearchParams(String(url).split('?')[1] || '').get('provider');
  const isKma = provider === 'kma';
  // KMA는 서버 내부에서만 최대 2회 처리한다. 브라우저까지 재시도하면 상류 4회 호출이 겹친다.
  const maxAttempts = isKma ? 1 : attempts;
  const timeoutMs = isKma ? 25000 : 12000;
  const credentialRevision = WeatherServices.getCredentialRevision();
  let lastError = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (credentialRevision !== WeatherServices.getCredentialRevision()) break;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(request.url, { ...request.options, cache: 'no-store', mode: 'same-origin', credentials: 'same-origin', signal: controller.signal });
      if (!response.ok) {
        let body = {};
        try {
          const parsed = await response.json();
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed;
        } catch (_) { /* 정적 호스팅의 404도 안전하게 처리 */ }
        const error = new Error('weather_request_failed');
        error.code = body.error || (response.status === 504 ? 'weather_proxy_timeout' : response.status === 404 ? 'weather_proxy_unavailable' : response.status === 502 ? 'weather_proxy_error' : undefined);
        error.retryable = response.status >= 500 && !['kma_not_configured', 'kma_auth_error'].includes(error.code);
        if (isKma) {
          Object.assign(error, safeKmaErrorDiagnostics(body));
          // 응답의 주장 대신 실제 요청에 사용한 키 종류를 표시한다. 키 값/길이/일부는 표시하지 않는다.
          error.keySource = request.options.method === 'POST' ? 'personal' : 'server';
        }
        throw error;
      }
      return await response.json();
    } catch (error) {
      clearTimeout(timeoutId);
      if (controller.signal.aborted || error?.name === 'AbortError') {
        const timeoutError = new Error('weather_request_timeout');
        timeoutError.code = isKma ? 'kma_client_timeout' : 'weather_timeout';
        timeoutError.retryable = !isKma;
        lastError = timeoutError;
      } else lastError = error;
      if (lastError.retryable === false) break;
      if (attempt + 1 < maxAttempts) await new Promise(resolve => setTimeout(resolve, 700));
    } finally { clearTimeout(timeoutId); }
  }
  throw lastError || new Error('weather_request_failed');
}

function updateWeatherProviderHelp() {
  const provider = WeatherServices.getProvider();
  const config = WeatherServices.getConfig();
  const personalKey = WeatherServices.getPersonalKmaKey();
  const panel = document.getElementById('kmaPersonalKeyPanel');
  if (panel) panel.hidden = provider !== 'kma';
  const help = document.getElementById('weatherProviderHelp');
  const keyHelp = personalKey ? '개인 키를 우선 사용합니다.' : config.kmaConfigured === true
    ? 'Vercel 공용 키를 사용합니다.' : config.kmaConfigured === false
      ? '아래 개인 키를 저장하거나 Vercel 공용 KMA_API_KEY를 설정해 주세요.'
      : '개인 키가 없으면 Vercel 공용 키를 사용합니다.';
  if (help) help.textContent = provider === 'kma'
    ? `${keyHelp} 바람은 4.1 실황만 사용합니다. 앱이 화면에 열려 있을 때 10분마다 조회하며, 5km 대표 AWS와 현장 바람은 다를 수 있습니다. 기압 미제공 시 공기밀도 입력값은 유지합니다.`
    : 'Open-Meteo 예보 자료를 조회합니다. 기상청과 자료 시각·격자·값이 다를 수 있습니다.';
}

function resetCurrentLocationWeather(message) {
  ++currentLocationWeatherSequence;
  ['currentWeatherTemperature', 'currentWeatherHumidity', 'currentWeatherPrecipitation', 'currentWeatherWind', 'currentWeatherWindDirection', 'currentWeatherAirDensity'].forEach(id => setWeatherValue(id, '-'));
  setWeatherValue('currentLocationWeatherStatus', message);
  setWeatherSourceLabel('currentLocationWeatherSource', WeatherServices.getProvider());
}

function setupPersonalKmaKeyControls() {
  const input = document.getElementById('kmaApiKeyInput');
  const saveButton = document.getElementById('saveKmaApiKeyBtn');
  const clearButton = document.getElementById('clearKmaApiKeyBtn');
  if (!input || !saveButton || !clearButton) return;
  input.value = WeatherServices.getPersonalKmaKey();
  setWeatherValue('kmaKeyStatus', input.value ? '저장된 개인 키 사용 중 · 조회 성공 여부는 아래 날씨 상태에서 확인하세요.' : '개인 키 없음 · 설정된 Vercel 공용 키를 사용합니다.');
  const applyKey = (clear = false) => {
    if (!clear && !input.value.trim()) {
      setWeatherValue('kmaKeyStatus', '기상청 API허브 인증키를 입력하세요. 개인 키 해제는 삭제·공용 키를 누르세요.');
      return;
    }
    try {
      const result = WeatherServices.setPersonalKmaKey(clear ? '' : input.value);
      input.value = WeatherServices.getPersonalKmaKey();
      const message = clear
        ? (result.persisted ? '개인 키를 삭제했습니다. 설정된 Vercel 공용 키로 조회합니다.' : '이번 실행에서만 개인 키를 해제했습니다. 저장소 차단으로 삭제하지 못했으므로 브라우저 사이트 데이터도 확인해 주세요.')
        : (result.persisted ? '개인 키를 이 브라우저에 저장했습니다. 아래 날씨 조회 결과로 인증 여부를 확인하세요.' : '브라우저 저장에 실패하여 이번 실행에서만 개인 키를 사용합니다. 다음 실행에는 다시 입력해 주세요.');
      setWeatherValue('kmaKeyStatus', message);
      updateWeatherProviderHelp();
      ++weatherRequestSequence;
      if (WeatherServices.getProvider() === 'kma') {
        resetCurrentLocationWeather('기상청 키를 변경했습니다. 현재 위치 조회를 다시 누르세요.');
        loadArcheryRangeWeather();
      }
    } catch (_) {
      setWeatherValue('kmaKeyStatus', '인증키 형식이 올바르지 않습니다. 최대 1024자이며 중간 공백·줄바꿈을 제거해 주세요.');
    }
  };
  saveButton.addEventListener('click', () => applyKey(false));
  clearButton.addEventListener('click', () => applyKey(true));
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); applyKey(false); }
  });
}

function setupWeatherProviderControls() {
  const select = document.getElementById('weatherProviderSelect');
  if (!select) return;
  select.value = WeatherServices.getProvider();
  setupPersonalKmaKeyControls();
  updateWeatherProviderHelp();
  setWeatherSourceLabel('weatherSource', WeatherServices.getProvider());
  setWeatherSourceLabel('currentLocationWeatherSource', WeatherServices.getProvider());
  select.addEventListener('change', () => {
    clearKmaRefreshTimers();
    WeatherServices.setProvider(select.value);
    updateWeatherProviderHelp();
    resetCurrentLocationWeather('출처를 변경했습니다. 현재 위치 조회를 누르세요.');
    loadArcheryRangeWeather();
  });
  WeatherServices.loadConfig().then(updateWeatherProviderHelp);
}

function populateArcheryRangeSelect() {
  const select = document.getElementById('archeryRangeSelect');
  const notice = document.getElementById('rangeDataNotice');
  if (!select) return;
  select.innerHTML = '';
  if (!ARCHERY_RANGES.length) {
    select.appendChild(new Option('등록된 활터 없음', ''));
    if (notice) notice.textContent = 'GPS 자료를 등록하면 해당 활터의 날씨를 조회할 수 있습니다.';
    return;
  }
  ARCHERY_RANGES.forEach(range => select.appendChild(new Option(range.name, range.id)));
  const savedId = localStorage.getItem(SELECTED_RANGE_STORAGE_KEY);
  select.value = ARCHERY_RANGES.some(range => range.id === savedId) ? savedId : ARCHERY_RANGES[0].id;
  if (notice) notice.textContent = `${ARCHERY_RANGES.length}개 활터가 등록되어 있습니다.`;
}

function setWeatherValue(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function formatWeatherUpdatedAt(rawTime) {
  return WeatherServices.formatKstTime(rawTime);
}

function setWeatherUpdateNotice(message = '') {
  const notice = document.getElementById('weatherUpdateNotice');
  if (!notice) return;
  notice.textContent = message;
  notice.hidden = !message;
}

function renderWeatherCurrent(current, range, fromCache = false, source = null, provider = WeatherServices.getProvider(), inputSnapshot = null) {
  if (!current) return false;
  const num = WeatherServices.numberOrNull;
  const manuallyChanged = inputSnapshot && ['windX', 'windY', 'airDensity'].some(id => document.getElementById(id)?.value !== inputSnapshot[id]);
  const density = calculateAirDensity(current.temperature_2m, current.relative_humidity_2m, current.surface_pressure);
  currentWeatherData = { windSpeed: num(current.wind_speed_10m), windDirection: num(current.wind_direction_10m), airDensity: density };
  const temperatureText = num(current.temperature_2m) !== null ? `${Number(current.temperature_2m).toFixed(1)}°C` : '-';
  const humidityText = num(current.relative_humidity_2m) !== null ? `${Math.round(Number(current.relative_humidity_2m))}%` : '-';
  const precipitationProbabilityText = num(current.precipitation_probability) !== null ? `${Math.round(Number(current.precipitation_probability))}%` : '-';
  const windText = num(current.wind_speed_10m) !== null ? `${Number(current.wind_speed_10m).toFixed(1)}m/s` : '-';
  const directionText = num(current.wind_speed_10m) === 0 ? '무풍 (풍향 의미 없음)' : `${formatWindDirection(num(current.wind_direction_10m))}에서 불어옴`;
  const densityText = Number.isFinite(density) ? `${density.toFixed(3)}kg/m³` : '입력값 유지';
  const displayTime = source?.wind_is_aws_idw && source.wind_time ? source.wind_time : current.time;
  setWeatherValue('weatherDataTime', `자료 시각 ${formatWeatherUpdatedAt(displayTime)}${fromCache ? ' (저장 자료)' : ''}`);
  setWeatherValue('weatherTemperature', temperatureText);
  setWeatherValue('weatherHumidity', humidityText);
  setWeatherValue('weatherPrecipitation', precipitationProbabilityText);
  setWeatherValue('weatherWind', windText);
  setWeatherValue('weatherWindDirection', directionText);
  setWeatherValue('weatherAirDensity', Number.isFinite(density) ? densityText : '기압 미제공');
  const airDensityInput = document.getElementById('airDensity');
  if (airDensityInput && Number.isFinite(density) && (!inputSnapshot || airDensityInput.value === inputSnapshot.airDensity)) {
    airDensityInput.value = density.toFixed(3);
    airDensityInput.dispatchEvent(new Event('input', { bubbles: true }));
    airDensityInput.dispatchEvent(new Event('change', { bubbles: true }));
  }
  updateBallisticWindInputs(inputSnapshot);
  updateDragModelCardInputs();
  lastAppliedWeatherProvider = provider;
  setWeatherSourceLabel('weatherSource', provider, source, current);
  const status = document.getElementById('weatherStatus');
  if (status) status.textContent = `${range.name} · 온도 ${temperatureText} 습도 ${humidityText} 바람 ${windText} 강수확률 ${precipitationProbabilityText} 풍향 ${directionText} 공기밀도 ${Number.isFinite(density) ? densityText : '입력값 유지'}${manuallyChanged ? ' · 조회 중 수동 변경한 탄도 입력값 유지' : ''}`;
  return true;
}

// 무풍 조건에서 관중 고각·비행시간으로 유효항력 계수와 초기속도를 역산한다.
function simulateDragModel(v0, cd, angleRad, flightTime, massKg, areaM2, density) {
  const steps = Math.max(40, Math.ceil(flightTime / 0.004));
  const dt = flightTime / steps;
  let x = 0, y = 0;
  let vx = v0 * Math.cos(angleRad), vy = v0 * Math.sin(angleRad);
  const k = 0.5 * density * cd * areaM2 / massKg;
  for (let i = 0; i < steps; i += 1) {
    const speed = Math.hypot(vx, vy) || 0.001;
    vx += -k * speed * vx * dt;
    vy += (-9.81 - k * speed * vy) * dt;
    x += vx * dt;
    y += vy * dt;
  }
  return { x, y };
}

function estimateDragModel(angleDeg, flightTime, targetX, targetY, massKg, areaM2, density) {
  const angleRad = angleDeg * Math.PI / 180;
  let best = null;
  const score = (v0, cd) => {
    const point = simulateDragModel(v0, cd, angleRad, flightTime, massKg, areaM2, density);
    const xError = (point.x - targetX) / Math.max(20, targetX);
    const yError = (point.y - targetY) / Math.max(1, Math.abs(targetY) + 1);
    return { value: xError * xError + yError * yError, point };
  };
  const search = (vMin, vMax, vStep, cdMin, cdMax, cdStep) => {
    for (let v = vMin; v <= vMax + 1e-9; v += vStep) {
      for (let cd = cdMin; cd <= cdMax + 1e-9; cd += cdStep) {
        const result = score(v, cd);
        if (!best || result.value < best.value) best = { value: result.value, v0: v, cd, point: result.point };
      }
    }
  };
  search(15, 120, 3, 0.01, 1.5, 0.05);
  search(Math.max(8, best.v0 - 4), best.v0 + 4, 0.5, Math.max(0.001, best.cd - 0.08), best.cd + 0.08, 0.01);
  search(Math.max(8, best.v0 - 0.8), best.v0 + 0.8, 0.1, Math.max(0.001, best.cd - 0.015), best.cd + 0.015, 0.002);
  return best;
}

function getDragModelInputs() {
  const number = id => Number.parseFloat(document.getElementById(id)?.value);
  const range = getSelectedArcheryRange();
  const distance = number('targetDistance');
  const height = number('targetHeight');
  const targetLocalY = 1.333;
  const targetTilt = 15 * Math.PI / 180;
  const launchHeight = number('launchHeight');
  const horizontalDistance = Number.isFinite(distance) && Number.isFinite(height)
    ? Math.sqrt(Math.max(0.01, distance ** 2 - height ** 2)) : NaN;
  const targetCenterX = Number.isFinite(horizontalDistance) ? horizontalDistance + targetLocalY * Math.sin(targetTilt) : NaN;
  const targetCenterY = Number.isFinite(height) && Number.isFinite(launchHeight)
    ? height + targetLocalY * Math.cos(targetTilt) - launchHeight : NaN;
  const massG = number('weight');
  const diameterMm = number('diameter');
  const density = Number.isFinite(currentWeatherData?.airDensity) ? currentWeatherData.airDensity : number('airDensity');
  return { range, angle: number('dragModelAngle'), flightTime: number('dragModelFlightTime'), targetX: targetCenterX, targetY: targetCenterY, profileDistance: horizontalDistance, profileHeight: height, massKg: massG / 1000, massG, areaM2: Math.PI * (diameterMm / 2000) ** 2, areaMm2: Math.PI * (diameterMm / 2) ** 2, density };
}

function updateDragModelCardInputs() {
  const values = getDragModelInputs();
  const set = (id, value) => { const element = document.getElementById(id); if (element) element.value = value; };
  set('dragModelDistance', Number.isFinite(values.profileDistance) ? values.profileDistance.toFixed(2) : '-');
  set('dragModelHeight', Number.isFinite(values.profileHeight) ? values.profileHeight.toFixed(2) : '-');
  set('dragModelMass', Number.isFinite(values.massG) ? values.massG.toFixed(2) : '-');
  set('dragModelArea', Number.isFinite(values.areaMm2) ? values.areaMm2.toFixed(2) : '-');
  set('dragModelDensity', Number.isFinite(values.density) ? values.density.toFixed(3) : '-');
}

function calculateDragModelFromMeasurements() {
  const values = getDragModelInputs();
  const status = document.getElementById('dragModelStatus');
  const cdOutput = document.getElementById('dragModelCdResult');
  const velocityOutput = document.getElementById('dragModelVelocityResult');
  if (![values.angle, values.flightTime, values.targetX, values.targetY, values.massKg, values.areaM2, values.density].every(Number.isFinite)
    || values.flightTime <= 0 || values.massKg <= 0 || values.areaM2 <= 0 || values.density <= 0) {
    if (status) status.textContent = '관중 고각·비행시간과 활터·화살 제원·공기 밀도를 확인해 주세요.';
    return null;
  }
  if (values.angle <= -89 || values.angle >= 89) {
    if (status) status.textContent = '관중 발시고각은 -89°보다 크고 89°보다 작아야 합니다.';
    return null;
  }
  // 기존 physics.js와 동일하게 유효면적을 화살 원형 단면적의 2.5배로 보정한다.
  const estimate = estimateDragModel(values.angle, values.flightTime, values.targetX, values.targetY, values.massKg, values.areaM2 * 2.5, values.density);
  if (!estimate || !Number.isFinite(estimate.cd)) {
    if (status) status.textContent = '현재 측정값으로 유효한 해를 찾지 못했습니다.';
    return null;
  }
  // 두 조건(비행시간 종료 시 과녁 중심의 X·Y)이 동시에 맞지 않으면
  // 최적화 경계값을 결과로 오인하지 않도록 추정값을 표시하지 않는다.
  if (estimate.value > 0.02 || estimate.cd >= 1.49) {
    if (cdOutput) cdOutput.textContent = '-';
    if (velocityOutput) velocityOutput.textContent = '-';
    if (status) status.textContent = `측정값 조합이 탄도 모델과 맞지 않습니다. 계산 잔차 ${Math.sqrt(estimate.value).toFixed(3)} · 고각·비행시간을 다시 확인하세요.`;
    return null;
  }
  if (cdOutput) cdOutput.textContent = estimate.cd.toFixed(3);
  if (velocityOutput) velocityOutput.textContent = `${estimate.v0.toFixed(2)} m/s`;
  if (status) status.textContent = `무풍 기준 추정 · 과녁 중심 기준 · 계산 도달점 ${estimate.point.x.toFixed(1)}m / ${estimate.point.y.toFixed(2)}m · 활터 ${values.range?.name || '미선택'}`;
  try {
    localStorage.setItem('arrow_sim_drag_model_angle', String(values.angle));
    localStorage.setItem('arrow_sim_drag_model_flight_time', String(values.flightTime));
    localStorage.setItem('arrow_sim_drag_model_cd', String(estimate.cd));
    localStorage.setItem('arrow_sim_drag_model_velocity', String(estimate.v0));
  } catch (e) { /* 저장 불가 환경에서는 현재 화면만 표시 */ }
  return estimate;
}

function setupDragModelCard() {
  const angle = document.getElementById('dragModelAngle');
  const flightTime = document.getElementById('dragModelFlightTime');
  if (!angle || !flightTime) return;
  let savedAngle = NaN, savedTime = NaN;
  try {
    const savedAngleRaw = localStorage.getItem('arrow_sim_drag_model_angle');
    const savedTimeRaw = localStorage.getItem('arrow_sim_drag_model_flight_time');
    if (savedAngleRaw !== null) savedAngle = Number(savedAngleRaw);
    if (savedTimeRaw !== null) savedTime = Number(savedTimeRaw);
  } catch (e) { /* 기본값 사용 */ }
  angle.value = Number.isFinite(savedAngle) ? String(savedAngle) : (document.getElementById('angle')?.value || '');
  flightTime.value = Number.isFinite(savedTime) ? String(savedTime) : '';
  [angle, flightTime].forEach(element => element.addEventListener('input', updateDragModelCardInputs));
  document.getElementById('calculateDragModelBtn')?.addEventListener('click', calculateDragModelFromMeasurements);
  ['weight', 'diameter', 'targetDistance', 'targetHeight', 'airDensity'].forEach(id => document.getElementById(id)?.addEventListener('input', updateDragModelCardInputs));
  updateDragModelCardInputs();
}

// 조회 상태는 선택 활터/출처/키 revision에 귀속한다. 검증 성공 후에만 교체한다.
var rangeWeatherRuntime = { context: null, data: null, displayContext: null, actualError: '', scheduler: null, inFlight: new Map() };

function weatherContextId(range = getSelectedArcheryRange(), provider = WeatherServices.getProvider()) {
  return range ? `${provider}:${range.id}:${WeatherServices.getCredentialRevision()}` : null;
}
function clearKmaRefreshTimers() {
  rangeWeatherRuntime.scheduler?.stop();
}
function scheduleKmaRefresh(rangeId) {
  if (WeatherServices.getProvider() !== 'kma' || getSelectedArcheryRange()?.id !== rangeId) return;
  if (!rangeWeatherRuntime.scheduler) {
    rangeWeatherRuntime.scheduler = WeatherServices.createKmaScheduler({
      run: (mode, context) => context === weatherContextId() ? loadArcheryRangeWeather(mode, true) : Promise.resolve(),
      isActive: context => context === weatherContextId() && document.visibilityState !== 'hidden' && navigator.onLine !== false
    });
  }
  rangeWeatherRuntime.scheduler.start(weatherContextId());
}
function kmaWeatherNotice() {
  if (rangeWeatherRuntime.actualError) return `${rangeWeatherRuntime.data?.current ? '실황 바람 업데이트 지연 (이전 정보 표시 중)' : '실황 바람 조회 지연 (기존 탄도 입력값 유지)'} · ${rangeWeatherRuntime.actualError}`;
  const current = rangeWeatherRuntime.data?.current;
  if (current && Date.now() - WeatherServices.weatherTimeMs(current.time) > 30 * 60000) {
    return '실황 바람 자료가 30분 이상 경과했습니다. 표시된 자료 시각과 현장 바람을 확인하세요.';
  }
  return '';
}

async function loadArcheryRangeWeather(mode = 'actual', scheduled = false) {
  // 이벤트 객체나 오타를 단기예보 조회로 보내지 않는다.
  if (!['actual', 'ultra', 'village', 'bundle'].includes(mode)) mode = 'actual';
  const range = getSelectedArcheryRange();
  const provider = WeatherServices.getProvider();
  const contextId = weatherContextId(range, provider);
  const flightKey = `${contextId}:${mode}`;
  // 같은 선택/서비스의 중복 클릭·타이머 요청은 이미 진행 중인 조회를 공유한다.
  const running = rangeWeatherRuntime.inFlight.get(flightKey);
  if (provider === 'kma' && running?.requestId === weatherRequestSequence) return running.promise;
  const requestId = scheduled ? weatherRequestSequence : ++weatherRequestSequence;
  const credentialRevision = WeatherServices.getCredentialRevision();
  const status = document.getElementById('weatherStatus');
  const isCurrent = () => requestId === weatherRequestSequence && provider === WeatherServices.getProvider() && credentialRevision === WeatherServices.getCredentialRevision() && range?.id === getSelectedArcheryRange()?.id;
  if (!range) {
    clearKmaRefreshTimers();
    currentWeatherData = null;
    rangeWeatherRuntime.context = null;
    rangeWeatherRuntime.data = null;
    rangeWeatherRuntime.displayContext = null;
    setWeatherUpdateNotice('');
    if (status) status.textContent = '활터 GPS 자료를 등록하면 날씨를 조회할 수 있습니다.';
    ['weatherTemperature', 'weatherHumidity', 'weatherPrecipitation', 'weatherWind', 'weatherWindDirection', 'weatherAirDensity'].forEach(id => setWeatherValue(id, '-'));
    setBallisticWindVisibility(false);
    setWeatherSourceLabel('weatherSource', provider);
    return;
  }
  const cached = readCachedWeather(range, provider);
  if (!scheduled) clearKmaRefreshTimers();
  if (rangeWeatherRuntime.context !== contextId) {
    rangeWeatherRuntime.context = contextId;
    rangeWeatherRuntime.data = null;
    rangeWeatherRuntime.actualError = '';
    if (cached) {
      try { rangeWeatherRuntime.data = WeatherServices.normalize(cached, provider); } catch (_) { /* 손상된 캐시 적용 금지 */ }
    }
  }
  const hasCachedWeather = Boolean(rangeWeatherRuntime.data?.current);
  const retainedInputsNotice = lastAppliedWeatherProvider
    ? `직전 ${WeatherServices.providers[lastAppliedWeatherProvider].name}/수동 탄도 입력값 유지 · 새 자료 미적용`
    : '기존 저장/수동 탄도 입력값 유지 · 새 자료 미적용';
  if (!scheduled) {
    if (hasCachedWeather) {
      if (rangeWeatherRuntime.displayContext !== contextId) {
        const retained = rangeWeatherRuntime.data || cached;
        renderWeatherCurrent(retained.current, range, true, retained.source, provider);
        rangeWeatherRuntime.displayContext = contextId;
      }
      setWeatherUpdateNotice(provider === 'kma' ? '기상청 실황 바람 갱신 중 · 이전 정보를 유지합니다.' : '');
    } else {
      currentWeatherData = null;
      setBallisticWindVisibility(true);
      ['weatherTemperature', 'weatherHumidity', 'weatherPrecipitation', 'weatherWind', 'weatherWindDirection', 'weatherAirDensity'].forEach(id => setWeatherValue(id, '-'));
      if (status) status.textContent = `${range.name} · ${WeatherServices.providers[provider].name} 날씨를 불러오는 중...`;
      setWeatherSourceLabel('weatherSource', provider);
      setWeatherUpdateNotice(`${retainedInputsNotice}${provider === 'kma' ? ' · 실황 조회는 최대 약 25초 걸릴 수 있습니다.' : ''}`);
    }
  }
  // 예약 조회는 표시 중인 값·출처·currentWeatherData를 지우지 않는다.
  const inputSnapshot = Object.fromEntries(['windX', 'windY', 'airDensity'].map(id => [id, document.getElementById(id)?.value]));
  const task = (async () => {
    try {
      const params = new URLSearchParams({ latitude: range.latitude, longitude: range.longitude, provider, timezone: 'Asia/Seoul', _t: String(Date.now()), ...(Number.isFinite(Number(range.elevation)) ? { elevation: range.elevation } : {}), ...(provider === 'kma' ? { kmaMode: mode, ...(mode === 'actual' ? { awsWind: '1' } : {}) } : {}) });
      const data = await fetchWeatherWithRetry(`${WEATHER_API_URL}?${params}`);
      if (!isCurrent()) return;
      const normalized = provider === 'kma' ? WeatherServices.mergeKmaData(data, rangeWeatherRuntime.data) : WeatherServices.normalize(data, provider);
      rangeWeatherRuntime.data = normalized;
      writeCachedWeather(range, normalized.current, normalized.source, provider, normalized.hourly, normalized.parts);
      if (provider === 'kma' && ['ultra', 'village'].includes(mode)) {
        // 예보 갱신은 실황 바람 재적용/수동 입력 덮어쓰기/실황 오류 해제를 하지 않는다.
        setWeatherValue('weatherPrecipitation', normalized.current.precipitation_probability === null ? '-' : `${Math.round(normalized.current.precipitation_probability)}%`);
        setWeatherSourceLabel('weatherSource', provider, normalized.source, normalized.current);
        setWeatherUpdateNotice(kmaWeatherNotice());
      } else {
        renderWeatherCurrent(normalized.current, range, false, normalized.source, provider, inputSnapshot);
        rangeWeatherRuntime.displayContext = contextId;
        rangeWeatherRuntime.actualError = '';
        setWeatherUpdateNotice(provider === 'kma' ? kmaWeatherNotice() : '');
      }
    } catch (error) {
      if (!isCurrent()) return;
      const message = weatherErrorMessage(error);
      if (provider === 'kma' && ['ultra', 'village'].includes(mode)) {
        setWeatherUpdateNotice(kmaWeatherNotice() || '보조 예보 조회 지연 · 실황 바람과 탄도 입력값은 유지합니다.');
      } else {
        if (provider === 'kma') rangeWeatherRuntime.actualError = message;
        if (hasCachedWeather) setWeatherUpdateNotice(`날씨 업데이트 지연 (이전 정보 표시 중) · ${message}`);
        else {
          if (status) status.textContent = `날씨 조회 실패 · ${message}`;
          setWeatherUpdateNotice(retainedInputsNotice);
        }
      }
    } finally {
      if (provider === 'kma') {
        if (rangeWeatherRuntime.inFlight.get(flightKey)?.promise === task) rangeWeatherRuntime.inFlight.delete(flightKey);
        // 첫 실황 실패 후에도 10분 자동 복구를 유지한다.
        if (isCurrent() && !scheduled) scheduleKmaRefresh(range.id);
      }
    }
  })();
  if (provider === 'kma') rangeWeatherRuntime.inFlight.set(flightKey, { promise: task, requestId });
  return task;
}

function setupArcheryRangeWeather() {
  const select = document.getElementById('archeryRangeSelect');
  const refreshButton = document.getElementById('refreshWeatherBtn');
  const searchInput = document.getElementById('archeryRangeSearch');
  const currentLocationButton = document.getElementById('currentLocationWeatherBtn');
  if (!select) return;
  setupWeatherProviderControls();
  populateArcheryRangeSelect();
  filterArcheryRanges('', false);
  const selectedRange = getSelectedArcheryRange();
  const savedSearch = localStorage.getItem(LAST_RANGE_SEARCH_STORAGE_KEY);
  if (searchInput) searchInput.value = savedSearch || selectedRange?.name || '';
  const keepRangeSearchAboveKeyboard = () => {
    if (!searchInput) return;
    const results = document.getElementById('archeryRangeSearchResults');
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    const rect = searchInput.getBoundingClientRect();
    if (results) {
      const available = Math.max(110, viewportHeight - rect.bottom - 92);
      results.style.maxHeight = `${Math.min(240, available)}px`;
    }
    setTimeout(() => {
      searchInput.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'smooth' });
    }, 80);
  };
  searchInput?.addEventListener('focus', () => {
    filterArcheryRanges(searchInput.value, true);
    keepRangeSearchAboveKeyboard();
    setTimeout(keepRangeSearchAboveKeyboard, 280);
  });
  searchInput?.addEventListener('input', () => {
    localStorage.setItem(LAST_RANGE_SEARCH_STORAGE_KEY, searchInput.value);
    filterArcheryRanges(searchInput.value, true);
    keepRangeSearchAboveKeyboard();
  });
  searchInput?.addEventListener('blur', () => setTimeout(() => {
    document.getElementById('archeryRangeSearchResults')?.classList.remove('is-visible');
  }, 180));
  window.visualViewport?.addEventListener('resize', keepRangeSearchAboveKeyboard);
  select.addEventListener('change', () => {
    clearKmaRefreshTimers();
    localStorage.setItem(SELECTED_RANGE_STORAGE_KEY, select.value);
    const selected = select.options[select.selectedIndex];
    if (selected) localStorage.setItem(LAST_RANGE_SEARCH_STORAGE_KEY, selected.textContent);
    if (searchInput && selected) searchInput.value = selected.textContent;
    applySelectedRangeProfile(getSelectedArcheryRange());
    updateDragModelCardInputs();
    loadArcheryRangeWeather();
    if (typeof drawScene === 'function') drawScene();
  });
  const bearingInput = document.getElementById('targetBearing');
  bearingInput?.addEventListener('input', () => {
    const range = getSelectedArcheryRange();
    updateBallisticWindInputs();
  });
  ['windX', 'windY', 'airDensity', 'targetBearing', 'targetDistance', 'targetHeight', 'velocity', 'angle'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', () => {
      updateSelectedWeatherSummary();
      if (id === 'targetBearing' || id === 'targetDistance') {
        updateSatelliteMapPreview();
      } else if (id === 'windX' || id === 'windY' || id === 'velocity' || id === 'angle') {
        updateSatelliteMapPreview();
      }
    });
    document.getElementById(id)?.addEventListener('change', () => {
      updateSelectedWeatherSummary();
      if (id === 'targetBearing' || id === 'targetDistance') {
        updateSatelliteMapPreview();
      } else if (id === 'windX' || id === 'windY' || id === 'velocity' || id === 'angle') {
        updateSatelliteMapPreview();
      }
    });
  });
  refreshButton?.addEventListener('click', () => loadArcheryRangeWeather('actual'));
  currentLocationButton?.addEventListener('click', loadCurrentLocationWeather);
  const resumeWeather = () => rangeWeatherRuntime.scheduler?.resume();
  document.addEventListener('visibilitychange', resumeWeather);
  window.addEventListener('pageshow', resumeWeather);
  window.addEventListener('online', resumeWeather);
  document.getElementById('openSatelliteMapBtn')?.addEventListener('click', openSatelliteMap);
  setBallisticWindVisibility(false);
  applySelectedRangeProfile(getSelectedArcheryRange(), true);
  updateDragModelCardInputs();
  updateSelectedWeatherSummary();
  updateSatelliteMapPreview();
  loadArcheryRangeWeather();
}

function saveSettings() {
  try {
    INPUT_IDS.forEach(id => {
      const el = document.getElementById(id);
      if (el) localStorage.setItem('arrow_sim_' + id, el.value);
    });
    const useLosEl = document.getElementById('useLos');
    if (useLosEl) localStorage.setItem('arrow_sim_useLos', useLosEl.checked ? 'true' : 'false');
    const autoLosEl = document.getElementById('autoLos');
    if (autoLosEl) localStorage.setItem('arrow_sim_autoLos', autoLosEl.checked ? 'true' : 'false');
    ['useVibrate', 'lockLos'].forEach(id => {
      const el = document.getElementById(id);
      if (el) localStorage.setItem('arrow_sim_' + id, el.checked ? 'true' : 'false');
    });
    FOLLOW_ARROW_VIEWS.forEach(view => {
      localStorage.setItem(FOLLOW_ARROW_VIEW_STORAGE_PREFIX + view, getFollowArrowViewValue(view) ? 'true' : 'false');
    });
    const spectatorLightColor = document.getElementById('spectatorLightColor');
    if (spectatorLightColor) localStorage.setItem('arrow_sim_spectatorLightColor', spectatorLightColor.value);
    const spectatorLightDuration = document.getElementById('spectatorLightDuration');
    if (spectatorLightDuration) localStorage.setItem('arrow_sim_spectatorLightDuration', spectatorLightDuration.value);
    const spectatorLightBlinkCount = document.getElementById('spectatorLightBlinkCount');
    if (spectatorLightBlinkCount) localStorage.setItem('arrow_sim_spectatorLightBlinkCount', spectatorLightBlinkCount.value);
    const topMapEnabled = document.getElementById('topSatelliteMapEnabled');
    if (topMapEnabled) localStorage.setItem('arrow_sim_topSatelliteMapEnabled', topMapEnabled.checked ? 'true' : 'false');
    const topMapOpacity = document.getElementById('topSatelliteMapOpacity');
    if (topMapOpacity) localStorage.setItem('arrow_sim_topSatelliteMapOpacity', topMapOpacity.value);
    localStorage.setItem('arrow_sim_topSatellitePhotoRotation', String(topSatelliteMapState.rotationOffset || 0));
    localStorage.setItem(DEFAULT_BACKGROUND_SETTINGS_KEY, JSON.stringify(defaultBackgroundSettings));
    scheduleCurrentRangeProfileSave();
  } catch (e) {
    // 시크릿 모드 등 브라우저 저장소가 차단된 경우 에러를 무시하고 진행
    console.warn("Storage access denied. Running in volatile memory.", e);
  }
}

function loadSettings() {
  try {
    INPUT_IDS.forEach(id => {
      const savedValue = localStorage.getItem('arrow_sim_' + id);
      const el = document.getElementById(id);
      if (el && savedValue !== null) {
        el.value = savedValue;
      }
    });
    const useLosEl = document.getElementById('useLos');
    const savedLos = localStorage.getItem('arrow_sim_useLos');
    if (useLosEl && savedLos !== null) useLosEl.checked = (savedLos === 'true');
    const autoLosEl = document.getElementById('autoLos');
    const savedAutoLos = localStorage.getItem('arrow_sim_autoLos');
    if (autoLosEl && savedAutoLos !== null) autoLosEl.checked = (savedAutoLos === 'true');
    ['useVibrate', 'lockLos'].forEach(id => {
      const el = document.getElementById(id);
      const savedValue = localStorage.getItem('arrow_sim_' + id);
      if (el && savedValue !== null) el.checked = (savedValue === 'true');
    });
    loadFollowArrowViewSettings();
    const spectatorLightColor = document.getElementById('spectatorLightColor');
    const savedLightColor = localStorage.getItem('arrow_sim_spectatorLightColor');
    if (spectatorLightColor && ['red', 'yellow', 'green'].includes(savedLightColor)) spectatorLightColor.value = savedLightColor;
    const spectatorLightDuration = document.getElementById('spectatorLightDuration');
    const savedLightDuration = Number(localStorage.getItem('arrow_sim_spectatorLightDuration'));
    if (spectatorLightDuration && Number.isFinite(savedLightDuration)) {
      spectatorLightDuration.value = String(Math.max(0.1, Math.min(10, savedLightDuration)));
    }
    const spectatorLightBlinkCount = document.getElementById('spectatorLightBlinkCount');
    const savedBlinkCount = Number(localStorage.getItem('arrow_sim_spectatorLightBlinkCount'));
    if (spectatorLightBlinkCount && Number.isFinite(savedBlinkCount)) {
      spectatorLightBlinkCount.value = String(Math.max(1, Math.min(10, Math.round(savedBlinkCount))));
    }
    const topMapEnabled = document.getElementById('topSatelliteMapEnabled');
    const savedTopMapEnabled = localStorage.getItem('arrow_sim_topSatelliteMapEnabled');
    if (topMapEnabled && savedTopMapEnabled !== null) topMapEnabled.checked = savedTopMapEnabled === 'true';
    const topMapOpacity = document.getElementById('topSatelliteMapOpacity');
    const savedTopMapOpacity = Number(localStorage.getItem('arrow_sim_topSatelliteMapOpacity'));
    if (topMapOpacity && Number.isFinite(savedTopMapOpacity)) topMapOpacity.value = String(Math.max(0.2, Math.min(1, savedTopMapOpacity)));
    const savedPhotoRotation = Number(localStorage.getItem('arrow_sim_topSatellitePhotoRotation'));
    if (Number.isFinite(savedPhotoRotation)) topSatelliteMapState.rotationOffset = Math.max(-180, Math.min(180, savedPhotoRotation));
    const savedDefaultBackgroundSettings = localStorage.getItem(DEFAULT_BACKGROUND_SETTINGS_KEY);
    if (savedDefaultBackgroundSettings) {
      const parsed = JSON.parse(savedDefaultBackgroundSettings);
      if (Number.isFinite(Number(parsed?.opacity))) defaultBackgroundSettings.opacity = Math.max(0.05, Math.min(1, Number(parsed.opacity)));
      if (Number.isFinite(Number(parsed?.scale))) defaultBackgroundSettings.scale = Math.max(0.05, Math.min(12, Number(parsed.scale)));
    }
    updateTopSatelliteMapVisibility();
  } catch (e) {
    // 저장된 값을 읽지 못해도 기본값으로 캔버스가 켜지도록 예외 처리
    console.warn("Storage load failed. Using app defaults.", e);
  }
}

function saveScreenSettingsSnapshot() {
  if (screenRestorationPending || restoringRangeProfile) return;
  try {
    const zoom = {};
    const pan = {};
    BACKGROUND_VIEWS.forEach(view => {
      if (typeof getViewZoom === 'function') zoom[view] = getViewZoom(view, 'x');
      if (typeof getViewPan === 'function') pan[view] = getViewPan(view);
    });
    localStorage.setItem('arrow_sim_screen_settings', JSON.stringify({
      diagramAreaSizes: { ...diagramAreaSizes },
      diagramAreaLocks: { ...diagramAreaLocks },
      currentView,
      selectedBackgroundView,
      backgroundCanvasEditMode,
      settingsTab: document.querySelector('[data-settings-tab].active')?.dataset.settingsTab || '',
      panel: document.querySelector('.fixed-panel.active')?.id.replace('panel-', '') || '',
      panelScrollTop: document.getElementById('panel-container')?.scrollTop || 0,
      zoom,
      pan
    }));
    scheduleCurrentRangeProfileSave();
  } catch (e) { /* 저장 불가 환경 */ }
}

function restoreScreenSettingsSnapshot() {
  try {
    const raw = bootScreenSnapshot || localStorage.getItem('arrow_sim_screen_settings');
    const saved = raw ? JSON.parse(raw) : null;
    if (!saved || typeof saved !== 'object') return;
    if (saved.diagramAreaSizes && typeof applyDiagramAreaSettings === 'function') {
      applyDiagramAreaSettings(saved.diagramAreaSizes, saved.diagramAreaLocks, false);
    } else if (saved.diagramAreaHeight && typeof setDiagramAreaHeight === 'function') {
      setDiagramAreaHeight(saved.diagramAreaHeight, false);
    }
    if (saved.currentView && ['front', 'side', 'top', 'target'].includes(saved.currentView) && saved.currentView !== currentView) {
      const button = Array.from(document.querySelectorAll('.segmented-control .segment-btn'))
        .find(element => element.getAttribute('onclick')?.includes(`'${saved.currentView}'`));
      changeView(saved.currentView, button);
    }
    selectedBackgroundView = BACKGROUND_VIEWS.includes(saved.selectedBackgroundView)
      ? saved.selectedBackgroundView : 'target';
    const selector = document.getElementById('backgroundViewSelect');
    if (selector) selector.value = selectedBackgroundView;
    if (typeof saved.backgroundCanvasEditMode === 'boolean') {
      backgroundCanvasEditMode = saved.backgroundCanvasEditMode && !backgroundStates[currentView]?.locked;
    }
    if (saved.settingsTab) {
      const tab = document.querySelector(`[data-settings-tab="${saved.settingsTab}"]`);
      if (tab && !tab.classList.contains('active')) tab.click();
    }
    if (saved.panel && ['arrow', 'method', 'env', 'result', 'settings-file'].includes(saved.panel)) {
      const panel = document.getElementById(`panel-${saved.panel}`);
      if (panel && !panel.classList.contains('active')) switchPanel(saved.panel);
    }
    const panelContainer = document.getElementById('panel-container');
    if (panelContainer && Number.isFinite(Number(saved.panelScrollTop))) {
      const scrollTop = Math.max(0, Number(saved.panelScrollTop));
      requestAnimationFrame(() => { panelContainer.scrollTop = scrollTop; });
    }
    if (saved.zoom && typeof setViewZoom === 'function') {
      BACKGROUND_VIEWS.forEach(view => {
        const value = Number(saved.zoom[view]);
        if (Number.isFinite(value)) setViewZoom('x', value, view);
      });
    }
    if (saved.pan && typeof setViewPanUnbounded === 'function') {
      BACKGROUND_VIEWS.forEach(view => {
        const value = saved.pan[view];
        if (value && Number.isFinite(Number(value.x)) && Number.isFinite(Number(value.y))) {
          setViewPanUnbounded(Number(value.x), Number(value.y), view);
        }
      });
    }
    updateBackgroundControls();
  } catch (e) { /* 저장된 화면 상태가 손상된 경우 기본값 사용 */ }
  finally { screenRestorationPending = false; }
}

function persistLastAppState() {
  saveSettings();
  saveScreenSettingsSnapshot();
  BACKGROUND_VIEWS.forEach(view => saveBackgroundState(view));
  if (rangeProfileSaveTimer) clearTimeout(rangeProfileSaveTimer);
  rangeProfileSaveTimer = null;
  saveCurrentRangeDraft();
  try {
    localStorage.setItem(LAST_VIEW_STORAGE_KEY, currentView);
    localStorage.setItem(SELECTED_RANGE_STORAGE_KEY, document.getElementById('archeryRangeSelect')?.value || '');
    const activePanel = document.querySelector('.fixed-panel.active');
    if (activePanel) localStorage.setItem(LAST_PANEL_STORAGE_KEY, activePanel.id.replace('panel-', ''));
    const activeSettingsTab = document.querySelector('[data-settings-tab].active');
    if (activeSettingsTab) localStorage.setItem('arrow_sim_settings_tab', activeSettingsTab.dataset.settingsTab);
  } catch (e) { /* 모바일 브라우저 저장소가 닫힌 경우 무시 */ }
}

window.addEventListener('pagehide', persistLastAppState);
window.addEventListener('beforeunload', persistLastAppState);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') persistLastAppState();
});

function clampDiagramAreaHeight(value) {
  return Math.max(35, Math.min(78, Number(value) || 60));
}

function updateDiagramAreaControls() {
  DIAGRAM_AREA_VIEWS.forEach(view => {
    const input = document.getElementById(`diagramAreaHeight${view[0].toUpperCase()}${view.slice(1)}`);
    const output = document.getElementById(`diagramAreaHeight${view[0].toUpperCase()}${view.slice(1)}Value`);
    const lock = document.getElementById(`diagramAreaLock${view[0].toUpperCase()}${view.slice(1)}`);
    const height = diagramAreaSizes[view];
    if (input) { input.value = String(height); input.disabled = Boolean(diagramAreaLocks[view]); }
    if (output) output.textContent = `${height}%`;
    if (lock) {
      lock.setAttribute('aria-pressed', diagramAreaLocks[view] ? 'true' : 'false');
      lock.textContent = diagramAreaLocks[view] ? '고정 해제' : '고정';
    }
  });
}

function applyDiagramAreaSettings(sizes = {}, locks = {}, persist = true) {
  DIAGRAM_AREA_VIEWS.forEach(view => {
    diagramAreaSizes[view] = clampDiagramAreaHeight(sizes[view] ?? diagramAreaSizes[view] ?? DIAGRAM_AREA_DEFAULTS[view]);
    diagramAreaLocks[view] = locks[view] === true;
  });
  const height = diagramAreaSizes[currentView] || DIAGRAM_AREA_DEFAULTS.target;
  document.documentElement.style.setProperty('--main-screen-height', `${height}vh`);
  updateDiagramAreaControls();
  if (persist) {
    try {
      localStorage.setItem(DIAGRAM_AREA_SIZES_STORAGE_KEY, JSON.stringify({ sizes: diagramAreaSizes, locks: diagramAreaLocks }));
      // 이전 버전 호환: 과녁도 값을 기존 공용 키에도 남긴다.
      localStorage.setItem(DIAGRAM_AREA_HEIGHT_STORAGE_KEY, String(diagramAreaSizes.target));
    } catch (e) { /* 저장 불가 환경 */ }
    saveScreenSettingsSnapshot();
  }
  window.requestAnimationFrame(() => {
    if (typeof resizeCanvas === 'function') resizeCanvas();
    else if (typeof drawScene === 'function') drawScene();
  });
}

function setDiagramAreaHeight(value, persist = true, view = currentView) {
  if (!DIAGRAM_AREA_VIEWS.includes(view) || diagramAreaLocks[view]) return;
  const sizes = { ...diagramAreaSizes, [view]: clampDiagramAreaHeight(value) };
  applyDiagramAreaSettings(sizes, diagramAreaLocks, persist);
}

function setupDiagramAreaControl() {
  let sizes = { ...DIAGRAM_AREA_DEFAULTS };
  let locks = { ...diagramAreaLocks };
  try {
    const raw = localStorage.getItem(DIAGRAM_AREA_SIZES_STORAGE_KEY);
    const saved = raw ? JSON.parse(raw) : null;
    if (saved?.sizes) sizes = { ...sizes, ...saved.sizes };
    if (saved?.locks) locks = { ...locks, ...saved.locks };
    else {
      const legacy = Number(localStorage.getItem(DIAGRAM_AREA_HEIGHT_STORAGE_KEY));
      if (Number.isFinite(legacy)) sizes.target = legacy;
    }
  } catch (e) { /* 기본값 사용 */ }
  applyDiagramAreaSettings(sizes, locks, false);
  DIAGRAM_AREA_VIEWS.forEach(view => {
    const suffix = view[0].toUpperCase() + view.slice(1);
    const input = document.getElementById(`diagramAreaHeight${suffix}`);
    const lock = document.getElementById(`diagramAreaLock${suffix}`);
    input?.addEventListener('input', () => setDiagramAreaHeight(input.value, true, view));
    lock?.addEventListener('click', () => {
      diagramAreaLocks[view] = !diagramAreaLocks[view];
      applyDiagramAreaSettings(diagramAreaSizes, diagramAreaLocks, true);
    });
  });
}

function setupSettingsTabs() {
  const tabs = document.querySelectorAll('[data-settings-tab]');
  const panels = document.querySelectorAll('[data-settings-panel]');
  if (!tabs.length || !panels.length) return;
  const activate = name => {
    tabs.forEach(tab => {
      const active = tab.dataset.settingsTab === name;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    panels.forEach(panel => {
      const active = panel.dataset.settingsPanel === name;
      panel.hidden = !active;
      panel.classList.toggle('active', active);
    });
    try { localStorage.setItem('arrow_sim_settings_tab', name); } catch (e) { /* 저장 불가 환경 */ }
    saveScreenSettingsSnapshot();
  };
  let initial = 'display';
  try {
    const saved = localStorage.getItem('arrow_sim_settings_tab');
    if (saved && Array.from(tabs).some(tab => tab.dataset.settingsTab === saved)) initial = saved;
  } catch (e) { /* 기본 탭 사용 */ }
  tabs.forEach(tab => tab.addEventListener('click', () => activate(tab.dataset.settingsTab)));
  activate(initial);
}

function switchPanel(type) {
  saveSettings();
  try { localStorage.setItem(LAST_PANEL_STORAGE_KEY, type); } catch (e) { /* 저장 불가 환경 */ }

  const panelOrder = ['arrow', 'method', 'env', 'result', 'settings-file'];
  const activePanel = document.querySelector('.fixed-panel.active');
  const currentType = activePanel ? activePanel.id.replace('panel-', '') : type;
  const direction = panelOrder.indexOf(type) >= panelOrder.indexOf(currentType) ? 'left' : 'right';
  
  // 💡 기존 배열에 'settings-file'을 추가했습니다.
  const panels = ['arrow', 'method', 'env', 'result', 'settings-file'];
  
  panels.forEach(p => {
    const el = document.getElementById('panel-' + p);
    if (el) el.classList.remove('active');
  });

  const targetPanel = document.getElementById('panel-' + type);
  if (targetPanel) {
    targetPanel.classList.add('active');
    animateSlide(targetPanel, `panel-slide-in-${direction}`);
  }
  
  updateTabActiveStyle(type);
  // pagehide/beforeunload가 호출되지 않는 모바일·PWA 종료 상황에도
  // 마지막으로 보고 있던 패널을 즉시 복원할 수 있도록 저장한다.
  saveScreenSettingsSnapshot();
  if (typeof drawScene === 'function') drawScene();
}


function updateTabActiveStyle(type) {
  const tabItems = document.querySelectorAll('.tab-bar .tab-item');
  tabItems.forEach(item => item.classList.remove('active'));
  
  // 💡 HTML 버튼 순서와 똑같이 맨 뒤에 'settings-file'을 추가했습니다.
  const typeOrder = ['arrow', 'method', 'env', 'result', 'settings-file'];
  const activeIndex = typeOrder.indexOf(type);
  
  if (activeIndex !== -1 && tabItems[activeIndex]) {
    tabItems[activeIndex].classList.add('active');
  }
}

let currentView = 'target';
const BACKGROUND_VIEWS = ['front', 'side', 'top', 'target'];
const backgroundImageRequests = Object.fromEntries(BACKGROUND_VIEWS.map(view => [view, 0]));
// 설치 직후에도 주요 도면이 빈 화면으로 시작하지 않도록 제공하는 안내용 기본 배경.
// 사용자가 업로드한 활터별 사진이 있으면 해당 사진이 항상 우선 적용된다.
const DEFAULT_BACKGROUND_ASSETS = {
  front: 'default-background-front.svg',
  side: 'default-background-side.svg',
  top: 'default-background-top.svg',
  target: 'default-background-target.svg'
};
const DEFAULT_BACKGROUND_SETTINGS_KEY = 'arrow_sim_default_background_settings';
const defaultBackgroundSettings = { opacity: 0.55, scale: 1 };
const BACKGROUND_VIEW_NAMES = { front: '정면도', side: '측면도', top: '평면도', target: '과녁도' };
const backgroundImages = { front: null, side: null, top: null, target: null };
const backgroundStates = {};
BACKGROUND_VIEWS.forEach(view => {
  backgroundStates[view] = { dataUrl: '', visible: true, opacity: 0.55, scale: 1, offsetX: 0, offsetY: 0, rotation: 0, locked: false, lockReference: null, alignmentZoom: 1, alignmentReference: null, registration: null, alignmentMode: (view === 'front' || view === 'target') ? 'target-board' : 'range' };
});
let selectedBackgroundView = 'target';
let backgroundCanvasEditMode = false;
let topBackgroundAlignMode = false;
let topBackgroundAlignPoints = [];
const RANGE_PROFILE_STORAGE_PREFIX = 'arrow_sim_range_profile_';
const LAST_BACKGROUND_STORAGE_PREFIX = 'arrow_sim_last_background_';

function getRangeProfileStorageKey(rangeId) {
  return `${RANGE_PROFILE_STORAGE_PREFIX}${encodeURIComponent(rangeId || '')}`;
}

function getRangeProfileBackgroundStorageKey(rangeId, view = 'target') {
  const safeView = BACKGROUND_VIEWS.includes(view) ? view : 'target';
  return `${RANGE_PROFILE_STORAGE_PREFIX}background_${safeView}_${encodeURIComponent(rangeId || '')}`;
}

function copyBackgroundState(state) {
  return {
    dataUrl: typeof state?.dataUrl === 'string' ? state.dataUrl : '',
    visible: state?.visible !== false,
    opacity: Number.isFinite(Number(state?.opacity)) ? Number(state.opacity) : 0.55,
    scale: Number.isFinite(Number(state?.scale)) ? Number(state.scale) : 1,
    offsetX: Number.isFinite(Number(state?.offsetX)) ? Number(state.offsetX) : 0,
    offsetY: Number.isFinite(Number(state?.offsetY)) ? Number(state.offsetY) : 0,
    rotation: Number.isFinite(Number(state?.rotation)) ? Number(state.rotation) : 0,
    locked: state?.locked === true,
    lockReference: state?.lockReference || null,
    alignmentZoom: Number.isFinite(Number(state?.alignmentZoom)) && Number(state.alignmentZoom) > 0 ? Number(state.alignmentZoom) : 1,
    alignmentReference: state?.alignmentReference && typeof state.alignmentReference === 'object'
      ? { ...state.alignmentReference } : null,
    registration: state?.registration && BackgroundTransform.valid(state.registration.matrix)
      ? JSON.parse(JSON.stringify(state.registration)) : null,
    alignmentMode: state?.alignmentMode || null
  };
}

function applyDefaultBackgroundSettingsToStates(force = false) {
  BACKGROUND_VIEWS.forEach(view => {
    if (DEFAULT_BACKGROUND_ASSETS[view] && backgroundStates[view]?.dataUrl === DEFAULT_BACKGROUND_ASSETS[view]
      && !backgroundStates[view].locked && (force || !backgroundStates[view].registration)) {
      if (force && typeof applyBackgroundChanges === 'function') {
        applyBackgroundChanges(view, { opacity: defaultBackgroundSettings.opacity, scale: defaultBackgroundSettings.scale });
        saveBackgroundState(view);
      } else {
        backgroundStates[view].opacity = defaultBackgroundSettings.opacity;
        backgroundStates[view].scale = defaultBackgroundSettings.scale;
      }
    }
  });
}

function updateDefaultBackgroundSettingsControls() {
  const opacity = document.getElementById('defaultBackgroundOpacity');
  const opacityNumber = document.getElementById('defaultBackgroundOpacityNumber');
  const scale = document.getElementById('defaultBackgroundScale');
  const scaleNumber = document.getElementById('defaultBackgroundScaleNumber');
  if (opacity) opacity.value = String(defaultBackgroundSettings.opacity);
  if (opacityNumber) opacityNumber.value = String(Math.round(defaultBackgroundSettings.opacity * 100));
  if (scale) scale.value = String(defaultBackgroundSettings.scale);
  if (scaleNumber) scaleNumber.value = String(Math.round(defaultBackgroundSettings.scale * 100));
}

function setupDefaultBackgroundControls() {
  const opacity = document.getElementById('defaultBackgroundOpacity');
  const opacityNumber = document.getElementById('defaultBackgroundOpacityNumber');
  const scale = document.getElementById('defaultBackgroundScale');
  const scaleNumber = document.getElementById('defaultBackgroundScaleNumber');
  const commit = () => {
    defaultBackgroundSettings.opacity = Math.max(0.05, Math.min(1, Number(defaultBackgroundSettings.opacity) || 0.55));
    defaultBackgroundSettings.scale = Math.max(0.05, Math.min(12, Number(defaultBackgroundSettings.scale) || 1));
    applyDefaultBackgroundSettingsToStates(true);
    updateDefaultBackgroundSettingsControls();
    try { localStorage.setItem(DEFAULT_BACKGROUND_SETTINGS_KEY, JSON.stringify(defaultBackgroundSettings)); } catch (e) { /* 저장 불가 환경 */ }
    if (typeof drawScene === 'function') drawScene();
  };
  const bind = (element, read) => {
    if (!element) return;
    element.addEventListener('input', () => { read(element); commit(); });
    element.addEventListener('change', () => { read(element); commit(); });
  };
  bind(opacity, element => { defaultBackgroundSettings.opacity = Number(element.value); });
  bind(opacityNumber, element => { defaultBackgroundSettings.opacity = (Number(element.value) || 55) / 100; });
  bind(scale, element => { defaultBackgroundSettings.scale = Number(element.value); });
  bind(scaleNumber, element => { defaultBackgroundSettings.scale = (Number(element.value) || 100) / 100; });
  updateDefaultBackgroundSettingsControls();
}

function updateRangeProfileControls() {
  const range = getSelectedArcheryRange();
  const name = document.getElementById('settingsRangeProfileName');
  const bearing = document.getElementById('profileTargetBearing');
  const distance = document.getElementById('profileTargetDistance');
  const height = document.getElementById('profileTargetHeight');
  if (name) name.textContent = range ? range.name : '활터 선택에서 활터를 선택하세요.';
  if (bearing) bearing.value = document.getElementById('targetBearing')?.value || '0';
  if (distance) distance.value = document.getElementById('targetDistance')?.value || '145';
  if (height) height.value = document.getElementById('targetHeight')?.value || '1.33';
  updateSatelliteMapPreview();
}

function restoreSelectedBackgroundDefault() {
  const view = selectedBackgroundView;
  const defaultAsset = DEFAULT_BACKGROUND_ASSETS[view];
  const state = backgroundStates[view];
  if (!defaultAsset || !state) return;
  if (state.locked) {
    const notice = document.getElementById('backgroundFileNotice');
    if (notice) notice.textContent = '기본 배경으로 복원하려면 사진·결과 잠금을 먼저 해제하세요.';
    return;
  }
  state.dataUrl = defaultAsset;
  state.visible = true;
  state.opacity = defaultBackgroundSettings.opacity;
  state.scale = defaultBackgroundSettings.scale;
  state.offsetX = 0;
  state.offsetY = 0;
  state.rotation = 0;
  state.locked = false;
  state.lockReference = null;
  state.alignmentZoom = 1;
  state.alignmentReference = null;
  state.registration = null;
  loadRangeProfileImage(view, defaultAsset);
  saveBackgroundState(view);
  saveScreenSettingsSnapshot();
  updateBackgroundControls();
  if (typeof drawScene === 'function') drawScene();
}

function captureCurrentRangeProfile() {
  const range = getSelectedArcheryRange();
  if (!range) return null;
  const screen = { zoom: {}, pan: {} };
  BACKGROUND_VIEWS.forEach(view => {
    if (typeof getViewZoom === 'function') screen.zoom[view] = getViewZoom(view, 'x');
    if (typeof getViewPan === 'function') screen.pan[view] = getViewPan(view);
  });
  const defaultSettings = {
    opacity: Number(defaultBackgroundSettings.opacity) || 0.55,
    scale: Number(defaultBackgroundSettings.scale) || 1
  };
  const profileScreen = {
    diagramAreaSizes: { ...diagramAreaSizes },
    diagramAreaLocks: { ...diagramAreaLocks },
    currentView,
    selectedBackgroundView,
    zoom: screen.zoom,
    pan: screen.pan
  };
  const profileSatellite = {
    enabled: Boolean(document.getElementById('topSatelliteMapEnabled')?.checked),
    opacity: Number(document.getElementById('topSatelliteMapOpacity')?.value) || 0.82,
    rotationOffset: Number(topSatelliteMapState.rotationOffset) || 0,
    locked: !topSatelliteMapState.editMode,
    sourceCamera: topSatelliteMapState.sourceCamera ? JSON.parse(JSON.stringify(topSatelliteMapState.sourceCamera)) : null
  };
  const profile = {
    targetBearing: document.getElementById('targetBearing')?.value || '0',
    targetDistance: document.getElementById('targetDistance')?.value || '145',
    targetHeight: document.getElementById('targetHeight')?.value || '1.33',
    satellitePositions: googleSatelliteMapState.manualPositions?.archer && googleSatelliteMapState.manualPositions?.target
      ? {
        archer: { ...googleSatelliteMapState.manualPositions.archer },
        target: { ...googleSatelliteMapState.manualPositions.target }
      }
      : null,
    satelliteSettings: profileSatellite,
    defaultBackgroundSettings: defaultSettings,
    backgrounds: {},
    screen: profileScreen,
    basicSettings: {
      diagramAreaSizes: { ...profileScreen.diagramAreaSizes },
      diagramAreaLocks: { ...profileScreen.diagramAreaLocks },
      defaultBackgroundSettings: { ...defaultSettings },
      satelliteSettings: JSON.parse(JSON.stringify(profileSatellite)),
      screen: JSON.parse(JSON.stringify(profileScreen))
    }
  };
  BACKGROUND_VIEWS.forEach(view => {
    const state = copyBackgroundState(backgroundStates[view]);
    // 사진 원본은 도면별 별도 키에 저장해 프로필 JSON의 용량을 작게 유지한다.
    state.dataUrl = '';
    profile.backgrounds[view] = state;
  });
  return profile;
}

function saveCurrentRangeProfile() {
  const range = getSelectedArcheryRange();
  const profile = captureCurrentRangeProfile();
  if (!range || !profile) return false;
  const entries = BACKGROUND_VIEWS.map(view => [getRangeProfileBackgroundStorageKey(range.id, view), backgroundStates[view]?.dataUrl || '']);
  entries.push([getRangeProfileStorageKey(range.id), JSON.stringify(profile)]);
  let previous = [];
  try {
    previous = entries.map(([key]) => [key, localStorage.getItem(key)]);
    // 본문은 사진 키들이 전부 성공한 뒤 마지막에 확정한다.
    entries.forEach(([key, value]) => { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); });
  } catch (error) {
    // 새 값들을 먼저 제거해 공간을 확보한 뒤 원본 다섯 키를 복원한다.
    previous.forEach(([key]) => { try { localStorage.removeItem(key); } catch (ignored) {} });
    previous.forEach(([key, value]) => { try { if (value !== null) localStorage.setItem(key, value); } catch (ignored) {} });
    const notice = document.getElementById('backgroundFileNotice');
    if (notice) notice.textContent = '활터 프로필 저장에 실패했습니다. 이전 프로필을 유지합니다. 사진 크기나 브라우저 저장 공간을 확인해 주세요.';
    return false;
  }
  BACKGROUND_VIEWS.forEach(view => saveBackgroundState(view));
  saveCurrentRangeDraft();
  updateRangeProfileControls();
  if (typeof updateRangeProfileBackupSummary === 'function') updateRangeProfileBackupSummary();
  return true;
}

const LAST_RANGE_DRAFT_KEY = 'arrow_sim_last_range_draft_v1';
let restoringRangeProfile = false;
let rangeProfileSaveTimer = null;
function saveCurrentRangeDraft() {
  if (restoringRangeProfile) return;
  const range = getSelectedArcheryRange();
  const profile = captureCurrentRangeProfile();
  if (!profile || !range) return;
  try { localStorage.setItem(LAST_RANGE_DRAFT_KEY, JSON.stringify({ rangeId: range.id, profile })); }
  catch (error) { /* 마지막 임시상태 저장 실패 시 명시 저장 메뉴에서 안내 */ }
}
// 이 예약은 마지막 앱 상태만 저장한다. 활터 목록에 보관할 프로필은 저장 버튼에서만 쓴다.
function scheduleCurrentRangeProfileSave() {
  if (restoringRangeProfile) return;
  if (rangeProfileSaveTimer) clearTimeout(rangeProfileSaveTimer);
  const rangeId = getSelectedArcheryRange()?.id;
  rangeProfileSaveTimer = setTimeout(() => {
    rangeProfileSaveTimer = null;
    if (rangeId === getSelectedArcheryRange()?.id) saveCurrentRangeDraft();
  }, 280);
}

function loadRangeProfileImage(view, dataUrl) {
  const request = ++backgroundImageRequests[view];
  backgroundImages[view] = null;
  if (!dataUrl) return;
  const image = new Image();
  image.onload = () => {
    if (request !== backgroundImageRequests[view] || backgroundStates[view].dataUrl !== dataUrl) return;
    backgroundImages[view] = image;
    if (typeof ensureBackgroundRegistration === 'function') ensureBackgroundRegistration(view);
    if (!restoringRangeProfile) saveBackgroundState(view);
    updateBackgroundControls();
    if (typeof drawScene === 'function') drawScene();
  };
  image.onerror = () => {
    if (request !== backgroundImageRequests[view]) return;
    const notice = document.getElementById('backgroundFileNotice');
    if (notice) notice.textContent = '저장된 활터 배경사진을 불러오지 못했습니다. 사진을 다시 등록해 주세요.';
  };
  image.src = dataUrl;
}

// 모바일 localStorage 용량을 넘지 않도록 사진을 업로드할 때 자동 압축한다.
function compressBackgroundImage(file, onReady, onError) {
  const reader = new FileReader();
  reader.onerror = () => onError?.();
  reader.onload = event => {
    const image = new Image();
    image.onerror = () => onError?.();
    image.onload = () => {
      const maxSide = 1800;
      const ratio = Math.min(1, maxSide / Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * ratio));
      canvas.height = Math.max(1, Math.round(image.height * ratio));
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) return onError?.();
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      onReady(canvas.toDataURL('image/jpeg', 0.82));
    };
    image.src = String(event.target.result || '');
  };
  reader.readAsDataURL(file);
}

function applySelectedRangeProfile(range, seedExisting = false) {
  if (!range) return;
  restoringRangeProfile = true;
  BACKGROUND_VIEWS.forEach(view => { backgroundImageRequests[view] += 1; });
  if (rangeProfileSaveTimer) clearTimeout(rangeProfileSaveTimer);
  rangeProfileSaveTimer = null;
  let profile = null;
  let useDraft = false;
  try {
    const raw = localStorage.getItem(getRangeProfileStorageKey(range.id));
    profile = raw ? JSON.parse(raw) : null;
    if (seedExisting) {
      const draft = JSON.parse(localStorage.getItem(LAST_RANGE_DRAFT_KEY) || 'null');
      if (draft?.rangeId === range.id && draft.profile) { profile = draft.profile; useDraft = true; }
    }
  } catch (error) { profile = null; }
  googleSatelliteMapState.manualPositions = getStoredSatellitePositions(profile);
  const basicSettings = profile?.basicSettings && typeof profile.basicSettings === 'object' ? profile.basicSettings : {};
  const savedDefaultBackgroundSettings = basicSettings.defaultBackgroundSettings || profile?.defaultBackgroundSettings;
  if (savedDefaultBackgroundSettings && typeof savedDefaultBackgroundSettings === 'object') {
    const savedOpacity = Number(savedDefaultBackgroundSettings.opacity);
    const savedScale = Number(savedDefaultBackgroundSettings.scale);
    if (Number.isFinite(savedOpacity)) defaultBackgroundSettings.opacity = Math.max(0.05, Math.min(1, savedOpacity));
    if (Number.isFinite(savedScale)) defaultBackgroundSettings.scale = Math.max(0.05, Math.min(12, savedScale));
    updateDefaultBackgroundSettingsControls();
  }
  const savedSatellite = basicSettings.satelliteSettings || profile?.satelliteSettings;
  const satelliteEnabled = document.getElementById('topSatelliteMapEnabled');
  const satelliteOpacity = document.getElementById('topSatelliteMapOpacity');
  topSatelliteMapState.generation += 1;
  topSatelliteMapState.cameraRestorePending = true;
  topSatelliteMapState.sourcePoints = null;
  topSatelliteMapState.result = null;
  topSatelliteMapState.sourceCamera = savedSatellite?.sourceCamera || (Number(savedSatellite?.mapZoom) > 0
    ? { zoom: Number(savedSatellite.mapZoom), center: null } : null);
  topSatelliteMapState.sourceWidth = Number(savedSatellite?.sourceCamera?.width) || 0;
  topSatelliteMapState.sourceHeight = Number(savedSatellite?.sourceCamera?.height) || 0;
  if (satelliteEnabled) satelliteEnabled.checked = Boolean(savedSatellite?.enabled);
  if (satelliteOpacity) satelliteOpacity.value = String(savedSatellite?.opacity || 0.82);
  topSatelliteMapState.rotationOffset = Number(savedSatellite?.rotationOffset) || 0;
  setTopSatelliteMapEditMode(false);
  updateSatelliteSourceSize();
  const value = (id, fallback) => profile?.[id] === undefined || profile?.[id] === null || profile?.[id] === '' ? fallback : String(profile[id]);
  const bearing = document.getElementById('targetBearing');
  const distance = document.getElementById('targetDistance');
  const height = document.getElementById('targetHeight');
  const legacyBearing = localStorage.getItem(`arrow_sim_targetBearing_${range.id}`);
  if (bearing) bearing.value = value('targetBearing', legacyBearing ?? '0');
  if (distance) distance.value = value('targetDistance', '145');
  if (height) height.value = value('targetHeight', '1.33');
  // 저장된 화면 상태가 있으면 활터별 배율·이동을 복원한다. 기존 프로필에는
  // 화면 상태가 없으므로 과녁도만 기존 기본값으로 시작한다.
  const savedScreen = basicSettings.screen || profile?.screen;
  if (savedScreen?.diagramAreaSizes && typeof applyDiagramAreaSettings === 'function') {
    applyDiagramAreaSettings(savedScreen.diagramAreaSizes, savedScreen.diagramAreaLocks, false);
  } else if (savedScreen?.diagramAreaHeight && typeof setDiagramAreaHeight === 'function') {
    setDiagramAreaHeight(savedScreen.diagramAreaHeight, false);
  }
  if (savedScreen?.zoom && typeof setViewZoom === 'function') {
    BACKGROUND_VIEWS.forEach(view => {
      const zoom = Number(savedScreen.zoom[view]);
      if (Number.isFinite(zoom)) setViewZoom('x', zoom, view);
    });
  } else if (typeof setViewZoom === 'function') {
    BACKGROUND_VIEWS.forEach(view => setViewZoom('x', view === 'target' ? 0.25 : 1, view));
  }
  if (savedScreen?.pan && typeof setViewPanUnbounded === 'function') {
    BACKGROUND_VIEWS.forEach(view => {
      const pan = savedScreen.pan[view];
      if (pan && Number.isFinite(Number(pan.x)) && Number.isFinite(Number(pan.y))) {
        setViewPanUnbounded(Number(pan.x), Number(pan.y), view);
      }
    });
  } else if (typeof setViewPanUnbounded === 'function') {
    BACKGROUND_VIEWS.forEach(view => setViewPanUnbounded(0, 0, view));
  }
  BACKGROUND_VIEWS.forEach(view => {
    let saved = profile?.backgrounds?.[view];
    // 마지막 배경은 재시작에서 소유 활터가 일치할 때만 복원한다.
    // 새 활터 선택에 다른 활터의 전역 배경을 가져오지 않는다.
    if (useDraft) {
      try {
        const lastState = JSON.parse(localStorage.getItem(`${LAST_BACKGROUND_STORAGE_PREFIX}${view}`) || 'null');
        if (lastState) saved = lastState;
      } catch (error) { /* 기본값 유지 */ }
    }
    if (!useDraft && BACKGROUND_VIEWS.includes(view) && saved && typeof saved === 'object') {
      try {
        const dedicatedDataUrl = localStorage.getItem(getRangeProfileBackgroundStorageKey(range.id, view));
        if (dedicatedDataUrl) saved = { ...saved, dataUrl: dedicatedDataUrl };
      } catch (e) { /* 기존 프로필 데이터로 계속 진행 */ }
    }
    if (BACKGROUND_VIEWS.includes(view) && (!saved || typeof saved !== 'object')) {
      try {
        const dedicatedDataUrl = localStorage.getItem(getRangeProfileBackgroundStorageKey(range.id, view));
        if (dedicatedDataUrl) saved = { dataUrl: dedicatedDataUrl, visible: true, opacity: 0.55, scale: 1, offsetX: 0, offsetY: 0, rotation: 0, locked: false, lockReference: null };
      } catch (e) { /* 기본값 사용 */ }
    }
    if (saved && typeof saved === 'object') Object.assign(backgroundStates[view], copyBackgroundState(saved));
    else Object.assign(backgroundStates[view], { dataUrl: '', visible: true, opacity: 0.55, scale: 1, offsetX: 0, offsetY: 0, rotation: 0, locked: false, lockReference: null, alignmentZoom: 1, alignmentReference: null, registration: null });
    if (!backgroundStates[view].alignmentMode) backgroundStates[view].alignmentMode = ['target', 'front'].includes(view) ? 'target-board' : 'range';
    // 기본 배경은 사진을 아직 등록하지 않은 도면에만 연결한다.
    // 기존 사용자 사진·활터 프로필 사진이 있으면 절대 덮어쓰지 않는다.
    if (DEFAULT_BACKGROUND_ASSETS[view] && !backgroundStates[view].dataUrl) {
      backgroundStates[view].dataUrl = DEFAULT_BACKGROUND_ASSETS[view];
    }
    applyDefaultBackgroundSettingsToStates();
    loadRangeProfileImage(view, backgroundStates[view].dataUrl);
  });
  updateRangeProfileControls();
  updateTopSatelliteMapVisibility();
  if (savedScreen?.currentView && ['front', 'side', 'top', 'target'].includes(savedScreen.currentView)) {
    const button = Array.from(document.querySelectorAll('.segmented-control .segment-btn'))
      .find(element => element.getAttribute('onclick')?.includes(`'${savedScreen.currentView}'`));
    if (savedScreen.currentView !== currentView && typeof changeView === 'function') changeView(savedScreen.currentView, button);
  }
  if (BACKGROUND_VIEWS.includes(savedScreen?.selectedBackgroundView)) selectedBackgroundView = savedScreen.selectedBackgroundView;
  updateBackgroundControls();
  restoringRangeProfile = false;
  saveScreenSettingsSnapshot();
  updateSatelliteMapPreview();
  if (typeof drawScene === 'function') drawScene();
}

function getViewBackground(view = currentView) {
  if (!BACKGROUND_VIEWS.includes(view)) return null;
  const state = backgroundStates[view];
  if (!state || !backgroundImages[view]) return null;
  return { ...state, image: backgroundImages[view] };
}

function saveBackgroundState(view) {
  const state = backgroundStates[view];
  if (!state) return;
  // 모바일 PWA가 pagehide/beforeunload 없이 종료되는 경우에도 사진과
  // 정렬값을 복원할 수 있도록 변경 즉시 마지막 상태를 저장한다.
  try {
    localStorage.setItem(`${LAST_BACKGROUND_STORAGE_PREFIX}${view}`, JSON.stringify(copyBackgroundState(state)));
  } catch (e) { /* 저장 공간 부족 시 프로필 저장에서 다시 안내 */ }
  // 마지막 앱 상태만 갱신한다. 보관 프로필은 사용자의 저장 버튼으로만 변경한다.
  if (typeof getSelectedArcheryRange === 'function' && getSelectedArcheryRange()) scheduleCurrentRangeProfileSave();
}

function loadBackgroundState(view) {
  const state = backgroundStates[view];
  if (!state) return;
  Object.assign(state, { dataUrl: '', visible: true, opacity: 0.55, scale: 1, offsetX: 0, offsetY: 0, rotation: 0, locked: false, lockReference: null, alignmentZoom: 1, alignmentReference: null, registration: null });
  backgroundImages[view] = null;
  try {
    const saved = JSON.parse(localStorage.getItem(`${LAST_BACKGROUND_STORAGE_PREFIX}${view}`) || 'null');
    if (saved) Object.assign(state, copyBackgroundState(saved));
    if (state.dataUrl) loadRangeProfileImage(view, state.dataUrl);
  } catch (error) { /* 마지막 배경이 손상된 경우 기본값 유지 */ }
}

function refreshLockedBackgroundReferences() {
  BACKGROUND_VIEWS.forEach(view => {
    if (typeof ensureBackgroundRegistration === 'function') ensureBackgroundRegistration(view);
  });
}

function updateBackgroundControls() {
  const state = backgroundStates[selectedBackgroundView];
  if (!state) return;
  const viewSelect = document.getElementById('backgroundViewSelect');
  const fileButton = document.getElementById('backgroundFileButton');
  const defaultButton = document.getElementById('backgroundDefaultButton');
  const toggle = document.getElementById('backgroundToggle');
  const fileNotice = document.getElementById('backgroundFileNotice');
  const opacity = document.getElementById('backgroundOpacity');
  const scale = document.getElementById('backgroundScale');
  const rotation = document.getElementById('backgroundRotation');
  const offsetX = document.getElementById('backgroundOffsetX');
  const offsetY = document.getElementById('backgroundOffsetY');
  const opacityNumber = document.getElementById('backgroundOpacityNumber');
  const scaleNumber = document.getElementById('backgroundScaleNumber');
  const rotationNumber = document.getElementById('backgroundRotationNumber');
  const rotationSign = document.getElementById('backgroundRotationSign');
  const canvasEditToggle = document.getElementById('backgroundCanvasEditToggle');
  const lockToggle = document.getElementById('backgroundResultLockToggle');
  if (viewSelect) viewSelect.value = selectedBackgroundView;
  if (toggle) {
    toggle.textContent = state.visible ? '배경 숨김' : '배경 표시';
    toggle.setAttribute('aria-pressed', state.visible ? 'true' : 'false');
  }
  if (defaultButton) {
    defaultButton.hidden = !DEFAULT_BACKGROUND_ASSETS[selectedBackgroundView];
    defaultButton.disabled = state.locked;
  }
  if (opacity) opacity.value = String(state.opacity);
  if (scale) scale.value = String(state.scale);
  if (rotation) rotation.value = String(state.rotation);
  if (offsetX) offsetX.value = String(state.offsetX);
  if (offsetY) offsetY.value = String(state.offsetY);
  if (opacityNumber) opacityNumber.value = String(Math.round(state.opacity * 100));
  if (scaleNumber) scaleNumber.value = String(Math.round(state.scale * 100));
  if (rotationNumber) rotationNumber.value = String(state.rotation);
  if (canvasEditToggle) {
    canvasEditToggle.setAttribute('aria-pressed', backgroundCanvasEditMode ? 'true' : 'false');
    canvasEditToggle.textContent = backgroundCanvasEditMode ? '화면 배경 조작 중 · 다시 누르면 해제' : '화면에서 배경사진 조작';
  }
  const alignCard = document.getElementById('topBackgroundAlignCard');
  if (alignCard) alignCard.classList.toggle('is-visible', BACKGROUND_VIEWS.includes(selectedBackgroundView)
    && Boolean(backgroundImages[selectedBackgroundView]) && state.visible !== false);
  const alignmentMode = document.getElementById('backgroundAlignmentMode');
  if (alignmentMode) {
    alignmentMode.value = state.alignmentMode || ((selectedBackgroundView === 'target' || selectedBackgroundView === 'front') ? 'target-board' : 'range');
    alignmentMode.parentElement.hidden = !['target', 'front'].includes(selectedBackgroundView);
    alignmentMode.disabled = state.locked;
  }
  ['topBackgroundAlignStart', 'topBackgroundAlignReset'].forEach(id => {
    const button = document.getElementById(id);
    if (button) button.disabled = state.locked;
  });
  updateTopBackgroundAlignStatus();
  if (lockToggle) {
    lockToggle.setAttribute('aria-pressed', state.locked ? 'true' : 'false');
    lockToggle.textContent = state.locked ? '사진·결과 잠금 해제' : '사진·결과 잠금';
  }
  [fileButton, defaultButton, opacity, scale, rotation, offsetX, offsetY, opacityNumber, scaleNumber, rotationNumber, rotationSign]
    .filter(Boolean)
    .forEach(element => { element.disabled = state.locked; });
  if (canvasEditToggle) canvasEditToggle.disabled = state.locked;
  document.querySelectorAll('[data-background-nudge]').forEach(button => { button.disabled = state.locked; });
  const selectedRange = getSelectedArcheryRange();
  const rangePrefix = selectedRange ? `[${selectedRange.name}] ` : '';
  if (fileNotice) fileNotice.textContent = backgroundImages[selectedBackgroundView]
    ? `${rangePrefix}${BACKGROUND_VIEW_NAMES[selectedBackgroundView]} 배경 적용됨 · 정렬 후 사진·결과 잠금을 켜세요.`
    : `${rangePrefix}${BACKGROUND_VIEW_NAMES[selectedBackgroundView]}에 배경을 불러오세요. 활터별로 독립 저장됩니다.`;
}

function updateSelectedBackgroundState(changes) {
  if (!applyBackgroundChanges(selectedBackgroundView, changes)) return;
  saveBackgroundState(selectedBackgroundView);
  saveScreenSettingsSnapshot();
  updateBackgroundControls();
  if (typeof drawScene === 'function') drawScene();
}

function updateTopBackgroundAlignStatus(message = '') {
  const status = document.getElementById('topBackgroundAlignStatus');
  if (!status) return;
  if (message) { status.textContent = message; return; }
  const points = typeof getViewAlignmentPoints === 'function' ? getViewAlignmentPoints(selectedBackgroundView) : null;
  const labels = points?.labels || ['사대 지면 기준점', '과녁 바닥 중앙'];
  status.textContent = topBackgroundAlignMode
    ? `배경의 ${labels[topBackgroundAlignPoints.length ? 1 : 0]}을 선택하세요. 확대·이동하며 정확히 찍을 수 있습니다.`
    : `${labels[0]} → ${labels[1]} 순으로 선택합니다. 자동 회전·자석 보정은 없으며 두 점의 높이/방향 편차를 별도 보정합니다.`;
}

function showTopAlignmentMagnifier(event) {
  const magnifier = document.getElementById('topAlignmentMagnifier');
  const canvas = document.getElementById('simCanvas');
  const container = canvas?.parentElement;
  const rect = canvas?.getBoundingClientRect();
  if (!magnifier || !canvas || !container || !rect) return;
  const point = event.touches?.[0] || event;
  const x = point.clientX - rect.left;
  const y = point.clientY - rect.top;
  const zoom = 3;
  const size = 112;
  const containerRect = container.getBoundingClientRect();
  const left = rect.left - containerRect.left + Math.max(4, Math.min(rect.width - size - 4, x - size / 2));
  const top = rect.top - containerRect.top + Math.max(4, Math.min(rect.height - size - 4, y - size - 24));
  magnifier.style.left = `${left}px`;
  magnifier.style.top = `${top}px`;
  magnifier.style.backgroundSize = `${rect.width * zoom}px ${rect.height * zoom}px`;
  magnifier.style.backgroundPosition = `${size / 2 - x * zoom}px ${size / 2 - y * zoom}px`;
  magnifier.classList.add('is-visible');
  magnifier.setAttribute('aria-hidden', 'false');
  // 캔버스 전체를 확대경의 배경으로 사용해 사진·핀·격자 위치를 함께 확인한다.
  window.requestAnimationFrame(() => {
    try { magnifier.style.backgroundImage = `url(${canvas.toDataURL('image/png')})`; } catch (e) { /* 캔버스 캡처 불가 시 생략 */ }
  });
}

function hideTopAlignmentMagnifier() {
  const magnifier = document.getElementById('topAlignmentMagnifier');
  if (!magnifier) return;
  magnifier.classList.remove('is-visible');
  magnifier.setAttribute('aria-hidden', 'true');
}

function resetTopBackgroundAlignment() {
  const view = selectedBackgroundView;
  const state = backgroundStates[view];
  if (!state || state.locked) return;
  topBackgroundAlignMode = false;
  topBackgroundAlignPoints = [];
  hideTopAlignmentMagnifier();
  Object.assign(state, { scale: 1, offsetX: 0, offsetY: 0, rotation: 0,
    lockReference: null, alignmentReference: null, registration: null, alignmentZoom: 1 });
  // 초기 배경 표시 크기로 되돌린 다음 새 도면 좌표에 등록한다.
  ensureBackgroundRegistration(view);
  saveBackgroundState(view);
  updateBackgroundControls();
  drawScene();
}

function getBackgroundAlignmentImagePoint(view, canvasX, canvasY) {
  const matrix = getBackgroundRenderTransform(view, true);
  const inverse = matrix && BackgroundTransform.inverse(matrix);
  return inverse ? BackgroundTransform.apply(inverse, { x: canvasX, y: canvasY }) : null;
}

function applyTopBackgroundTwoPointAlignment() {
  if (topBackgroundAlignPoints.length !== 2) return;
  const view = selectedBackgroundView;
  const state = backgroundStates[view];
  const desired = getViewAlignmentPoints(view);
  if (!state || state.locked || !desired) return;
  const [first, second] = topBackgroundAlignPoints.map(p => ({ x: p.imageX, y: p.imageY }));
  const inverseFrame = BackgroundTransform.inverse(BackgroundTransform.frameMatrix(getViewSceneFrame(view)));
  const destinationFirst = BackgroundTransform.apply(inverseFrame, desired.archer);
  const destinationSecond = BackgroundTransform.apply(inverseFrame, desired.target);
  const rotation = (Number(state.rotation) || 0) * Math.PI / 180;
  const matrix = BackgroundTransform.registerWithoutRotation(first, second, destinationFirst, destinationSecond,
    rotation, view === 'side');
  if (!matrix) {
    topBackgroundAlignPoints = [];
    updateTopBackgroundAlignStatus('두 점의 방향이 반대이거나 투영상 겹칩니다. 수동 회전 또는 과녁 바닥/상단 모드를 사용해 다시 선택하세요.');
    return;
  }
  state.registration = { version: 1, matrix, imagePoints: [first, second],
    worldPoints: [destinationFirst, destinationSecond], mode: state.alignmentMode || 'range' };
  state.lockReference = null;
  state.alignmentReference = null;
  state.offsetX = 0;
  state.offsetY = 0;
  // 배율 조작은 완료 시점 100%를 기준으로 미세 조정한다.
  state.scale = 1;
  topBackgroundAlignMode = false;
  topBackgroundAlignPoints = [];
  hideTopAlignmentMagnifier();
  saveBackgroundState(view);
  saveScreenSettingsSnapshot();
  updateBackgroundControls();
  drawScene();
  updateTopBackgroundAlignStatus('두 기준점을 도면 좌표에 등록했습니다. 수동 회전값은 유지했습니다. 미세조정 후 사진·결과 잠금을 켜세요.');
}

function handleTopBackgroundAlignmentTap(event) {
  const view = selectedBackgroundView;
  if (!topBackgroundAlignMode || currentView !== view || backgroundStates[view]?.locked) return false;
  const canvasEl = document.getElementById('simCanvas');
  const rect = canvasEl?.getBoundingClientRect();
  const point = event.touches?.[0] || event;
  if (!rect || !point) return true;
  const imagePoint = getBackgroundAlignmentImagePoint(view,
    (point.clientX - rect.left) * dprWidth / rect.width,
    (point.clientY - rect.top) * dprHeight / rect.height);
  if (!imagePoint) return true;
  topBackgroundAlignPoints.push({ imageX: imagePoint.x, imageY: imagePoint.y });
  if (topBackgroundAlignPoints.length === 2) applyTopBackgroundTwoPointAlignment();
  else updateTopBackgroundAlignStatus();
  if (event.cancelable) event.preventDefault();
  return true;
}

function setupBackgroundControls() {
  const fileInput = document.getElementById('backgroundFileInput');
  const fileButton = document.getElementById('backgroundFileButton');
  const defaultButton = document.getElementById('backgroundDefaultButton');
  const canvasEditToggle = document.getElementById('backgroundCanvasEditToggle');
  const lockToggle = document.getElementById('backgroundResultLockToggle');
  const alignStart = document.getElementById('topBackgroundAlignStart');
  const alignReset = document.getElementById('topBackgroundAlignReset');
  const viewSelect = document.getElementById('backgroundViewSelect');
  const toggle = document.getElementById('backgroundToggle');
  const opacity = document.getElementById('backgroundOpacity');
  const scale = document.getElementById('backgroundScale');
  const rotation = document.getElementById('backgroundRotation');
  const offsetX = document.getElementById('backgroundOffsetX');
  const offsetY = document.getElementById('backgroundOffsetY');
  const opacityNumber = document.getElementById('backgroundOpacityNumber');
  const scaleNumber = document.getElementById('backgroundScaleNumber');
  const rotationNumber = document.getElementById('backgroundRotationNumber');
  const rotationSign = document.getElementById('backgroundRotationSign');
  if (!fileInput || !viewSelect) return;
  BACKGROUND_VIEWS.forEach(loadBackgroundState);
  try {
    const savedView = localStorage.getItem('arrow_sim_selected_background_view');
    selectedBackgroundView = BACKGROUND_VIEWS.includes(savedView) ? savedView : 'target';
  } catch (e) {
    selectedBackgroundView = 'target';
  }
  try {
    backgroundCanvasEditMode = localStorage.getItem('arrow_sim_background_canvas_edit') === '1';
  } catch (e) { /* 기본값 사용 */ }

  viewSelect.addEventListener('change', () => {
    selectedBackgroundView = BACKGROUND_VIEWS.includes(viewSelect.value) ? viewSelect.value : 'front';
    try { localStorage.setItem('arrow_sim_selected_background_view', selectedBackgroundView); } catch (e) { /* 무시 */ }
    saveScreenSettingsSnapshot();
    const viewButton = Array.from(document.querySelectorAll('.segmented-control .segment-btn'))
      .find(button => button.getAttribute('onclick')?.includes(`'${selectedBackgroundView}'`));
    if (typeof changeView === 'function' && currentView !== selectedBackgroundView) {
      changeView(selectedBackgroundView, viewButton);
      return;
    }
    updateBackgroundControls();
  });
  document.getElementById('backgroundAlignmentMode')?.addEventListener('change', event => {
    if (backgroundStates[selectedBackgroundView].locked) return;
    backgroundStates[selectedBackgroundView].alignmentMode = event.target.value;
    topBackgroundAlignMode = false; topBackgroundAlignPoints = [];
    saveBackgroundState(selectedBackgroundView); updateBackgroundControls();
  });
  canvasEditToggle?.addEventListener('click', () => {
    if (backgroundStates[selectedBackgroundView].locked) return;
    backgroundCanvasEditMode = !backgroundCanvasEditMode;
    try { localStorage.setItem('arrow_sim_background_canvas_edit', backgroundCanvasEditMode ? '1' : '0'); } catch (e) { /* 무시 */ }
    updateBackgroundControls();
  });
  lockToggle?.addEventListener('click', () => {
    const state = backgroundStates[selectedBackgroundView];
    if (!state.locked) {
      const reference = typeof captureBackgroundLockReference === 'function'
        ? captureBackgroundLockReference(selectedBackgroundView)
        : null;
      if (!reference) {
        const notice = document.getElementById('backgroundFileNotice');
        if (notice) notice.textContent = '먼저 선택 도면에 배경사진을 불러온 뒤 잠글 수 있습니다.';
        return;
      }
      state.lockReference = null;
      state.locked = true;
      topBackgroundAlignMode = false; topBackgroundAlignPoints = []; hideTopAlignmentMagnifier();
      backgroundCanvasEditMode = false;
      try { localStorage.setItem('arrow_sim_background_canvas_edit', '0'); } catch (e) { /* 무시 */ }
    } else {
      state.locked = false;
      state.lockReference = null;
    }
    saveBackgroundState(selectedBackgroundView);
    updateBackgroundControls();
    if (typeof drawScene === 'function') drawScene();
  });
  alignStart?.addEventListener('click', () => {
    const view = selectedBackgroundView;
    if (!BACKGROUND_VIEWS.includes(view) || !backgroundImages[view]) {
      updateTopBackgroundAlignStatus('선택한 도면의 배경을 먼저 표시하세요.');
      return;
    }
    if (backgroundStates[view].locked) {
      updateTopBackgroundAlignStatus('사진·결과 잠금을 먼저 해제하세요.');
      return;
    }
    topBackgroundAlignMode = true;
    topBackgroundAlignPoints = [];
    backgroundCanvasEditMode = false;
    updateTopBackgroundAlignStatus();
    updateBackgroundControls();
  });
  alignReset?.addEventListener('click', resetTopBackgroundAlignment);
  // hidden file input을 label에 의존하지 않고 직접 열어 모바일 브라우저 호환성을 높인다.
  fileButton?.addEventListener('click', () => fileInput.click());
  defaultButton?.addEventListener('click', restoreSelectedBackgroundDefault);
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    const view = selectedBackgroundView;
    if (!file || !file.type.startsWith('image/') || backgroundStates[view].locked) return;
    const rangeId = getSelectedArcheryRange()?.id || '';
    const request = ++backgroundImageRequests[view];
    compressBackgroundImage(file, dataUrl => {
      const state = backgroundStates[view];
      if (state.locked || request !== backgroundImageRequests[view] || rangeId !== (getSelectedArcheryRange()?.id || '')) return;
      Object.assign(state, { dataUrl, visible: true, scale: 1, offsetX: 0, offsetY: 0,
        rotation: 0, alignmentReference: null, registration: null, lockReference: null });
      loadRangeProfileImage(view, dataUrl);
      saveBackgroundState(view);
      fileInput.value = '';
    }, () => {
      const notice = document.getElementById('backgroundFileNotice');
      if (notice) notice.textContent = '사진을 처리하지 못했습니다. 다른 사진으로 시도해 주세요.';
      fileInput.value = '';
    });
  });
  toggle?.addEventListener('click', () => updateSelectedBackgroundState({ visible: !backgroundStates[selectedBackgroundView].visible }));
  const bindBackgroundInput = (element, readValue) => {
    if (!element) return;
    const apply = () => updateSelectedBackgroundState(readValue(element));
    element.addEventListener('input', apply);
    element.addEventListener('change', apply);
  };
  bindBackgroundInput(opacity, element => ({ opacity: Math.max(0.05, Math.min(1, Number(element.value) || 0.55)) }));
  bindBackgroundInput(scale, element => ({ scale: Math.max(0.05, Math.min(12, Number(element.value) || 1)) }));
  bindBackgroundInput(rotation, element => ({ rotation: Number(element.value) || 0 }));
  bindBackgroundInput(opacityNumber, element => ({ opacity: Math.max(0.05, Math.min(1, (Number(element.value) || 55) / 100)) }));
  bindBackgroundInput(scaleNumber, element => ({ scale: Math.max(0.05, Math.min(12, (Number(element.value) || 100) / 100)) }));
  if (rotationNumber) {
    const commitRotationNumber = () => {
      const raw = rotationNumber.value.trim();
      // '-', '.', '-.'처럼 아직 입력 중인 중간 상태는 자동으로 0으로 바꾸지 않는다.
      if (!raw || raw === '-' || raw === '.' || raw === '-.') {
        updateBackgroundControls();
        return;
      }
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) {
        updateBackgroundControls();
        return;
      }
      updateSelectedBackgroundState({ rotation: Math.max(-180, Math.min(180, parsed)) });
    };
    rotationNumber.addEventListener('change', commitRotationNumber);
    rotationNumber.addEventListener('blur', commitRotationNumber);
    rotationSign?.addEventListener('click', () => {
      const current = Number(rotationNumber.value);
      const magnitude = Number.isFinite(current) && Math.abs(current) > 0 ? Math.abs(current) : 0.5;
      rotationNumber.value = String(current < 0 ? magnitude : -magnitude);
      commitRotationNumber();
    });
  }
  bindBackgroundInput(offsetX, element => ({ offsetX: Number.isFinite(Number(element.value)) ? Number(element.value) : 0 }));
  bindBackgroundInput(offsetY, element => ({ offsetY: Number.isFinite(Number(element.value)) ? Number(element.value) : 0 }));
  document.querySelectorAll('[data-background-nudge]').forEach(button => {
    button.addEventListener('click', () => {
      const direction = button.dataset.backgroundNudge;
      const state = backgroundStates[selectedBackgroundView];
      if (direction === 'center') {
        updateSelectedBackgroundState({ offsetX: 0, offsetY: 0 });
        return;
      }
      const delta = 0.5;
      const changes = {
        offsetX: state.offsetX + (direction === 'left' ? -delta : direction === 'right' ? delta : 0),
        offsetY: state.offsetY + (direction === 'up' ? -delta : direction === 'down' ? delta : 0)
      };
      updateSelectedBackgroundState(changes);
    });
  });
  updateBackgroundControls();
}

function changeView(viewType, element) {
  if (currentView !== viewType) { topBackgroundAlignMode = false; topBackgroundAlignPoints = []; hideTopAlignmentMagnifier(); }
  const viewOrder = ['target', 'side', 'top', 'front'];
  const previousView = currentView;
  const direction = viewOrder.indexOf(viewType) >= viewOrder.indexOf(previousView) ? 'left' : 'right';
  const buttons = document.querySelectorAll('.segmented-control .segment-btn');
  buttons.forEach(btn => btn.classList.remove('active'));
  if (element) element.classList.add('active');
  currentView = viewType;
  applyDiagramAreaSettings(diagramAreaSizes, diagramAreaLocks, false);
  selectedBackgroundView = BACKGROUND_VIEWS.includes(viewType) ? viewType : 'target';
  try { localStorage.setItem('arrow_sim_selected_background_view', selectedBackgroundView); } catch (e) { /* 무시 */ }
  updateBackgroundControls();
  try { localStorage.setItem(LAST_VIEW_STORAGE_KEY, viewType); } catch (e) { /* 저장 불가 환경 */ }
  saveScreenSettingsSnapshot();
  updateTargetZoomControls();
  if (typeof drawScene === 'function') drawScene();
  updateTopSatelliteMapVisibility();
  if (viewType === 'top' && topSatelliteMapState.map) updateSatelliteMapPreview();
  if (viewType !== previousView) {
    animateSlide(document.getElementById('simCanvas'), `view-slide-in-${direction}`);
  }
}

function animateSlide(element, animationClass) {
  if (!element) return;
  element.classList.remove('panel-slide-in-left', 'panel-slide-in-right', 'view-slide-in-left', 'view-slide-in-right');
  void element.offsetWidth;
  element.classList.add(animationClass);
  element.addEventListener('animationend', () => element.classList.remove(animationClass), { once: true });
}

function updateTargetZoomControls() {
  if (typeof updateZoomLabels === 'function') updateZoomLabels();
}

const NEGATIVE_ALLOWED_IDS = ['angle', 'yawAngle', 'windX', 'windY', 'targetHeight', 'losTargetY', 'losTargetZ'];

window.addEventListener('DOMContentLoaded', () => {
  setupDiagramAreaControl();
  setupSettingsTabs();
  loadSettings();
  setupDefaultBackgroundControls();
  setupBackgroundControls();
  setupArcheryRangeWeather();
  const panelContainer = document.getElementById('panel-container');
  let scrollSaveTimer = 0;
  panelContainer?.addEventListener('scroll', () => {
    window.clearTimeout(scrollSaveTimer);
    scrollSaveTimer = window.setTimeout(() => saveScreenSettingsSnapshot(), 120);
  }, { passive: true });
    const savedView = localStorage.getItem(LAST_VIEW_STORAGE_KEY);
    if (['front', 'side', 'top', 'target'].includes(savedView)) {
      const savedViewButton = Array.from(document.querySelectorAll('.segmented-control .segment-btn'))
        .find(button => button.getAttribute('onclick')?.includes(`'${savedView}'`));
      changeView(savedView, savedViewButton);
    }
    const savedPanel = localStorage.getItem(LAST_PANEL_STORAGE_KEY);
    if (['arrow', 'method', 'env', 'result', 'settings-file'].includes(savedPanel)) {
      switchPanel(savedPanel);
    }
    restoreScreenSettingsSnapshot();
    if (typeof updateTargetZoomControls === 'function') updateTargetZoomControls();
    const useLosEl = document.getElementById('useLos');
  if (useLosEl) {
        useLosEl.addEventListener('change', () => {
           if (typeof saveSettings === 'function') saveSettings();
           if (typeof drawScene === 'function') drawScene();
  });
  }

  const autoLosEl = document.getElementById('autoLos');
  if (autoLosEl) autoLosEl.addEventListener('change', () => {
    if (typeof saveSettings === 'function') saveSettings();
    updateAimReferenceStatus();
    if (typeof drawScene === 'function') drawScene();
  });

  document.getElementById('saveAimReferenceBtn')?.addEventListener('click', savePersonalAimReference);
  document.getElementById('clearAimReferenceBtn')?.addEventListener('click', clearPersonalAimReference);
  updateAimReferenceStatus();

  ['useVibrate', 'lockLos'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => {
      if (typeof saveSettings === 'function') saveSettings();
      if (typeof drawScene === 'function') drawScene();
    });
  });
  FOLLOW_ARROW_VIEWS.forEach(view => {
    const el = followArrowElement(view);
    if (el) el.addEventListener('change', () => {
      if (typeof saveSettings === 'function') saveSettings();
      if (typeof drawScene === 'function') drawScene();
    });
  });
  const spectatorLightColor = document.getElementById('spectatorLightColor');
  if (spectatorLightColor) spectatorLightColor.addEventListener('change', () => {
    if (typeof saveSettings === 'function') saveSettings();
    if (typeof drawScene === 'function') drawScene();
  });
  const spectatorLightDuration = document.getElementById('spectatorLightDuration');
  if (spectatorLightDuration) {
    const commitSpectatorLightDuration = () => {
      const value = Number(spectatorLightDuration.value);
      const safeValue = Number.isFinite(value) && value > 0 ? Math.max(0.1, Math.min(10, value)) : 1.1;
      spectatorLightDuration.value = String(safeValue);
      if (typeof saveSettings === 'function') saveSettings();
    };
    // input 중에는 값을 보정하지 않아 소수점과 여러 자리 숫자를 정상적으로 입력할 수 있게 한다.
    spectatorLightDuration.addEventListener('change', commitSpectatorLightDuration);
    spectatorLightDuration.addEventListener('blur', commitSpectatorLightDuration);
  }
  const spectatorLightBlinkCount = document.getElementById('spectatorLightBlinkCount');
  if (spectatorLightBlinkCount) {
    const commitSpectatorLightBlinkCount = () => {
      const value = Number(spectatorLightBlinkCount.value);
      const safeValue = Number.isFinite(value) ? Math.max(1, Math.min(10, Math.round(value))) : 3;
      spectatorLightBlinkCount.value = String(safeValue);
      if (typeof saveSettings === 'function') saveSettings();
    };
    spectatorLightBlinkCount.addEventListener('change', commitSpectatorLightBlinkCount);
    spectatorLightBlinkCount.addEventListener('blur', commitSpectatorLightBlinkCount);
  }
  const topMapEnabled = document.getElementById('topSatelliteMapEnabled');
  topMapEnabled?.addEventListener('change', async () => {
    saveSettings();
    scheduleCurrentRangeProfileSave();
    updateTopSatelliteMapVisibility();
    if (topMapEnabled.checked) {
      const result = updateSatelliteMapPreview();
      const apiKey = getGoogleMapsApiKey();
      if (result && apiKey && window.google?.maps?.importLibrary) await renderTopSatelliteMap(result);
      else await connectGoogleSatelliteMap();
    }
    drawScene();
  });
  const topMapOpacity = document.getElementById('topSatelliteMapOpacity');
  topMapOpacity?.addEventListener('input', () => {
    updateTopSatelliteMapVisibility();
    saveSettings();
    scheduleCurrentRangeProfileSave();
  });
  const photoRotation = document.getElementById('topSatellitePhotoRotation');
  const photoRotationNumber = document.getElementById('topSatellitePhotoRotationNumber');
  const applyPhotoRotation = value => {
    if (!topSatelliteMapState.editMode) return;
    const parsed = Number(value);
    const safe = Number.isFinite(parsed) ? Math.max(-180, Math.min(180, parsed)) : 0;
    topSatelliteMapState.rotationOffset = safe;
    if (photoRotation) photoRotation.value = String(safe);
    if (photoRotationNumber) photoRotationNumber.value = String(safe);
    if (topSatelliteMapState.map && topSatelliteMapState.editMode) {
      topSatelliteMapState.map.setHeading(getTopSatelliteEditingHeading());
    }
    saveSettings();
    scheduleCurrentRangeProfileSave();
  };
  photoRotation?.addEventListener('input', event => applyPhotoRotation(event.target.value));
  photoRotationNumber?.addEventListener('change', event => applyPhotoRotation(event.target.value));
  photoRotationNumber?.addEventListener('blur', event => applyPhotoRotation(event.target.value));
  document.getElementById('topSatellitePhotoRotationReset')?.addEventListener('click', () => applyPhotoRotation(0));
  if (photoRotation) photoRotation.value = String(topSatelliteMapState.rotationOffset || 0);
  if (photoRotationNumber) photoRotationNumber.value = String(topSatelliteMapState.rotationOffset || 0);
  const topMapEditToggle = document.getElementById('topSatelliteMapEditToggle');
  topMapEditToggle?.addEventListener('click', async () => {
    const next = !topSatelliteMapState.editMode;
    if (next && currentView !== 'top') {
      const topButton = Array.from(document.querySelectorAll('.segmented-control .segment-btn'))
        .find(button => button.getAttribute('onclick')?.includes("'top'"));
      changeView('top', topButton);
    }
    setTopSatelliteMapEditMode(next);
    if (next) {
      const result = updateSatelliteMapPreview();
      if (result && window.google?.maps?.importLibrary && isTopSatelliteMapEnabled()) {
        await renderTopSatelliteMap(result);
      }
    }
  });

  const profileInputMap = {
    profileTargetBearing: 'targetBearing',
    profileTargetDistance: 'targetDistance',
    profileTargetHeight: 'targetHeight'
  };
  Object.entries(profileInputMap).forEach(([profileId, targetId]) => {
    const profileInput = document.getElementById(profileId);
    profileInput?.addEventListener('input', () => {
      const targetInput = document.getElementById(targetId);
      if (targetInput) {
        targetInput.value = profileInput.value;
        targetInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      updateSelectedWeatherSummary();
      if (typeof drawScene === 'function') drawScene();
    });
  });
  document.getElementById('saveRangeProfileBtn')?.addEventListener('click', () => {
    const saved = saveCurrentRangeProfile();
    if (!saved) return;
    const button = document.getElementById('saveRangeProfileBtn');
    if (button) {
      const original = button.textContent;
      button.textContent = '저장 완료';
      setTimeout(() => { button.textContent = original; }, 1200);
    }
  });
    
  let recommendedVelocityTimer = 0;
  const scheduleRecommendedVelocityUI = () => {
    window.clearTimeout(recommendedVelocityTimer);
    recommendedVelocityTimer = window.setTimeout(() => {
      if (typeof updateRecommendationUI === 'function') updateRecommendationUI();
    }, 140);
  };
  INPUT_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', event => {
        // 키보드·모바일 입력 등 실제 수동 고각 입력에서만 새 추천을 요청한다.
        if (id === 'angle' && event.isTrusted) setVelocityRecommendationFlow('requested');
        if (NEGATIVE_ALLOWED_IDS.includes(id)) {
          let val = el.value;
          val = val.replace(/[^0-9.-]/g, '');
          val = val.replace(/(?!^)-/g, '');
          const parts = val.split('.');
          if (parts.length > 2) {
            val = parts[0] + '.' + parts.slice(1).join('');
          }
          el.value = val;
        }
        saveSettings();
        scheduleRecommendedVelocityUI();
        if (typeof drawScene === 'function') drawScene();
      });
    }
  });

  const recommendationInputIds = [
    'weight', 'diameter', 'dragCoeff', 'liftCoeff', 'angle', 'yawAngle',
    'launchHeight', 'launchZ', 'windX', 'windY', 'airDensity',
    'targetDistance', 'targetHeight'
  ];
  recommendationInputIds.forEach(id => {
    document.getElementById(id)?.addEventListener('change', () => {
      scheduleRecommendedVelocityUI();
    });
  });
  scheduleRecommendedVelocityUI();
  document.getElementById('applyRecommendedVelocity')?.addEventListener('click', () => {
    const recommendation = typeof calculateRecommendedVelocity === 'function'
      ? calculateRecommendedVelocity() : null;
    const velocity = document.getElementById('velocity');
    if (!recommendation || !velocity) return;
    setVelocityRecommendationFlow('applied');
    velocity.value = recommendation.velocity.toFixed(2);
    velocity.dispatchEvent(new Event('input', { bubbles: true }));
    if (typeof updateRecommendationUI === 'function') updateRecommendationUI();
  });
  document.getElementById('applyRecommendedLaunchAngle')?.addEventListener('click', () => {
    const recommendation = typeof calculateRecommendedLaunchAngle === 'function'
      ? calculateRecommendedLaunchAngle() : null;
    const angle = document.getElementById('angle');
    if (!recommendation || !angle) return;
    angle.value = recommendation.angle.toFixed(2);
    angle.dispatchEvent(new Event('input', { bubbles: true }));
    if (typeof updateRecommendationUI === 'function') updateRecommendationUI();
  });
  document.getElementById('applyRecommendedYawCorrection')?.addEventListener('click', () => {
    const recommendation = typeof calculateRecommendedYawCorrection === 'function'
      ? calculateRecommendedYawCorrection() : null;
    const yaw = document.getElementById('yawAngle');
    if (!recommendation || !yaw) return;
    yaw.value = recommendation.yaw.toFixed(2);
    yaw.dispatchEvent(new Event('input', { bubbles: true }));
    if (typeof updateRecommendationUI === 'function') updateRecommendationUI();
  });
  if (typeof updateRecommendationUI === 'function') updateRecommendationUI();

  // 모바일 터치 환경에서 모든 안내 팝업을 공통 오버레이로 열고 바깥 터치로 닫는다.
  const helpGroups = document.querySelectorAll('.hint-group, .coefficient-group');
  const helpOverlay = document.getElementById('impactEnergyOverlay');
  if (helpGroups.length && helpOverlay) {
    let activeHelpGroup = null;
    let scrollLockState = null;
    const panelContainer = document.getElementById('panel-container');
    const lockPageScroll = () => {
      if (scrollLockState) return;
      scrollLockState = {
        bodyOverflow: document.body.style.overflow,
        bodyPosition: document.body.style.position,
        bodyTop: document.body.style.top,
        bodyWidth: document.body.style.width,
        panelOverflowY: panelContainer?.style.overflowY || '',
        panelOverscrollBehavior: panelContainer?.style.overscrollBehavior || '',
        panelScrollTop: panelContainer?.scrollTop || 0,
        windowScrollY: window.scrollY
      };
      document.body.classList.add('help-popup-open');
      document.body.style.overflow = 'hidden';
      document.body.style.position = 'fixed';
      document.body.style.top = `-${scrollLockState.windowScrollY}px`;
      document.body.style.width = '100%';
      if (panelContainer) {
        panelContainer.style.overflowY = 'hidden';
        panelContainer.style.overscrollBehavior = 'none';
      }
    };
    const unlockPageScroll = () => {
      if (!scrollLockState) return;
      const state = scrollLockState;
      scrollLockState = null;
      document.body.classList.remove('help-popup-open');
      document.body.style.overflow = state.bodyOverflow;
      document.body.style.position = state.bodyPosition;
      document.body.style.top = state.bodyTop;
      document.body.style.width = state.bodyWidth;
      if (panelContainer) {
        panelContainer.style.overflowY = state.panelOverflowY;
        panelContainer.style.overscrollBehavior = state.panelOverscrollBehavior;
        panelContainer.scrollTop = state.panelScrollTop;
      }
      window.scrollTo(0, state.windowScrollY);
    };
    const showHelpOverlay = (group) => {
      activeHelpGroup = group;
      lockPageScroll();
      helpOverlay.classList.add('is-visible');
      helpOverlay.setAttribute('aria-hidden', 'false');
    };
    const hideHelpOverlay = () => {
      helpOverlay.classList.remove('is-visible');
      helpOverlay.setAttribute('aria-hidden', 'true');
      activeHelpGroup = null;
      unlockPageScroll();
      const focused = document.activeElement;
      if (focused && focused.closest('.hint-group, .coefficient-group')) focused.blur();
    };

    helpGroups.forEach(group => {
      group.addEventListener('focusin', () => showHelpOverlay(group));
      group.addEventListener('focusout', () => {
        window.setTimeout(() => {
          const focusedGroup = document.activeElement?.closest?.('.hint-group, .coefficient-group');
          if (!focusedGroup && activeHelpGroup === group) hideHelpOverlay();
        }, 0);
      });
    });

    helpOverlay.addEventListener('pointerdown', hideHelpOverlay, { passive: true });
    helpOverlay.addEventListener('touchstart', hideHelpOverlay, { passive: true });
    helpOverlay.addEventListener('click', hideHelpOverlay);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hideHelpOverlay();
    });
  }

  // =========================================================================
  // [💡 위치 기억 기능 추가] 무제한 스크린 프리 드래그 제어 시스템
  // =========================================================================
  const dragBtn = document.getElementById('draggableFireBtn');
  if (!dragBtn) return;

  let isDragging = false;
  let hasMoved = false;
  let activePointerId = null;
  let startX = 0, startY = 0;
  let initialLeft = 0, initialTop = 0;
  let suppressNextClick = false;
  let touchFallbackTimer = null;
  let touchActionHandled = false;

  function activateFireButton() {
    if (typeof toggleFlightPause === 'function') toggleFlightPause();
    else if (typeof fireArrow === 'function') fireArrow();
  }

  // 이전 사용 위치 복원 함수
  function loadButtonPosition() {
    const savedLeft = localStorage.getItem('arrow_sim_btn_left');
    const savedTop = localStorage.getItem('arrow_sim_btn_top');
    
    if (savedLeft !== null && savedTop !== null) {
      dragBtn.style.left = savedLeft;
      dragBtn.style.top = savedTop;
      dragBtn.style.right = 'auto'; // 초기 CSS 우측 고정 해제
    }
  }

  function startDrag(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    isDragging = true;
    hasMoved = false;
    activePointerId = e.pointerId;
    if (e.pointerType === 'touch') {
      touchActionHandled = false;
      if (touchFallbackTimer) clearTimeout(touchFallbackTimer);
    }
    startX = e.clientX;
    startY = e.clientY;
    if (dragBtn.setPointerCapture) dragBtn.setPointerCapture(e.pointerId);
    const rect = dragBtn.getBoundingClientRect();
    initialLeft = rect.left;
    initialTop = rect.top;
  }

  function doDrag(e) {
    if (!isDragging || e.pointerId !== activePointerId) return;
    const deltaX = e.clientX - startX;
    const deltaY = e.clientY - startY;
    if (Math.abs(deltaX) > 4 || Math.abs(deltaY) > 4) {
      hasMoved = true;
    }
    let newLeft = initialLeft + deltaX;
    let newTop = initialTop + deltaY;

    // 브라우저 뷰포트 전체 크기를 기준으로 가둠
    const maxLeft = window.innerWidth - dragBtn.offsetWidth;
    const maxTop = window.innerHeight - dragBtn.offsetHeight;
    newLeft = Math.max(0, Math.min(newLeft, maxLeft));
    newTop = Math.max(0, Math.min(newTop, maxTop));

    dragBtn.style.left = newLeft + 'px';
    dragBtn.style.top = newTop + 'px';
    dragBtn.style.right = 'auto';
  }

  function endDrag(e) {
    if (!isDragging || e.pointerId !== activePointerId) return;
    isDragging = false;
    activePointerId = null;
    if (dragBtn.releasePointerCapture) {
      try { dragBtn.releasePointerCapture(e.pointerId); } catch (ignore) {}
    }
    if (!hasMoved) {
      if (e.pointerType === 'touch') {
        // 정상적인 모바일 click이 오면 click 핸들러가 실행하고,
        // click이 누락되는 WebView에서만 보조 타이머가 실행한다.
        touchFallbackTimer = setTimeout(() => {
          if (!touchActionHandled) {
            touchActionHandled = true;
            activateFireButton();
          }
        }, 350);
      }
    } else {
      touchActionHandled = true;
      suppressNextClick = true;
      setTimeout(() => { suppressNextClick = false; }, 400);
      // 드래그 이동이 정상적으로 완료되면 로컬스토리지에 위치 좌표 저장
      localStorage.setItem('arrow_sim_btn_left', dragBtn.style.left);
      localStorage.setItem('arrow_sim_btn_top', dragBtn.style.top);
    }
  }

  // 초기 실행 시 저장된 버튼 위치 불러오기
  loadButtonPosition();

  // 이벤트 리스너 등록
  dragBtn.addEventListener('pointerdown', startDrag, { passive: false });
  dragBtn.addEventListener('pointermove', doDrag, { passive: false });
  dragBtn.addEventListener('pointerup', endDrag, { passive: false });
  dragBtn.addEventListener('pointercancel', endDrag, { passive: false });
  // Pointer Events를 지원하지 않는 환경과 키보드 입력을 위한 클릭 보완 경로
  dragBtn.addEventListener('click', () => {
    if (touchFallbackTimer) {
      clearTimeout(touchFallbackTimer);
      touchFallbackTimer = null;
      if (touchActionHandled) return;
      touchActionHandled = true;
      activateFireButton();
      return;
    }
    if (suppressNextClick) return;
    activateFireButton();
  });
 
  const useLosCheck = document.getElementById('useLos');
  if (useLosCheck) {
    // loadSettings()에서 기본값 또는 저장된 상태를 복원한 뒤 변경값을 저장한다.
    useLosCheck.addEventListener('change', () => {
      if (typeof saveSettings === 'function') saveSettings();
      if (typeof drawScene === 'function') drawScene();
    });
  }  
  
});
// 인트로 공지사항 모달 닫기 함수
function closeIntro() {
  const introModal = document.getElementById('introModal');
  if (introModal) {
    introModal.style.opacity = '0';
    introModal.style.visibility = 'hidden';
    setTimeout(() => {
      introModal.style.display = 'none';
    }, 300); // CSS transition 시간(0.3s)과 일치시켜 부드럽게 제거
  }
}

// =========================================================
// 🎯 과녁도 표보기 조준점 실시간 터치/마우스 드래그 시스템 (최종 검증 완결본)
// =========================================================
let isTargetDragging = false;
let isCanvasPanning = false;
const simCanvasEl = document.getElementById('simCanvas');

if (simCanvasEl) {
    simCanvasEl.addEventListener('mousedown', startTargetDrag);
    simCanvasEl.addEventListener('touchstart', startTargetDrag, { passive: false });
}

window.addEventListener('mousemove', doTargetDrag);
window.addEventListener('touchmove', doTargetDrag, { passive: false });
window.addEventListener('mouseup', endTargetDrag);
window.addEventListener('touchend', endTargetDrag);

function startTargetDrag(e) {
    if (topBackgroundAlignMode || backgroundCanvasEditMode || backgroundStates.target.locked) return;
    if (typeof currentView !== 'undefined' && currentView !== 'target') return;
    if (isCanvasPanning) return;
    if (e.touches && e.touches.length > 1) return;
    if (e.touches) e.preventDefault(); 
    isTargetDragging = true;
    updateTargetCoords(e);
}

function doTargetDrag(e) {
    if (!isTargetDragging) return;
    if (typeof currentView !== 'undefined' && currentView !== 'target') return;
    if (e.touches) e.preventDefault();
    updateTargetCoords(e);
}

function endTargetDrag(e) {
    isTargetDragging = false;
}

function updateTargetCoords(e) {
    const canvasEl = document.getElementById('simCanvas');
    if (!canvasEl) return;

    const rect = canvasEl.getBoundingClientRect();
    let clientX, clientY;

    if (e.touches && e.touches.length > 0) {
        clientX = e.touches[0].clientX;
        clientY = e.touches[0].clientY;
    } else {
        clientX = e.clientX;
        clientY = e.clientY;
    }

    const currentDprWidth = canvasEl.width / (window.devicePixelRatio || 1);
    const currentDprHeight = canvasEl.height / (window.devicePixelRatio || 1);

    const canvasX = clientX - rect.left;
    const canvasY = clientY - rect.top;

    const tBottomY = currentDprHeight * 0.75;
    const targetViewScaleX = typeof getTargetViewScale === 'function'
      ? getTargetViewScale('x')
      : Math.min(currentDprWidth, currentDprHeight) / 5.5;
    const targetViewScaleY = typeof getTargetViewScale === 'function'
      ? getTargetViewScale('y')
      : Math.min(currentDprWidth, currentDprHeight) / 5.5;

    const pan = getViewPan('target');
    const projectedW = Number(window.currentDynamicTgtProjW) || 2;
    const projectedH = Number(window.currentDynamicTgtProjH) || 2.667 * Math.cos(15 * Math.PI / 180);
    const calculatedZ = (canvasX - pan.x - (currentDprWidth / 2)) / targetViewScaleX * (2 / projectedW);
    const calculatedY = (tBottomY + pan.y - canvasY) / targetViewScaleY * (2.667 / projectedH);

    const losYEl = document.getElementById('losTargetY');
    const losZEl = document.getElementById('losTargetZ');
    const useLosEl = document.getElementById('useLos');
    const lockLosEl = document.getElementById('lockLos'); // 💡 고정 엘리먼트 가져오기 추가
    if (document.getElementById('autoLos')?.checked && getPersonalAimReference()) return;
    
    // 💡 [우선순위 제어] 표보기 설정(useLos)이 체크되어 있지 않다면 터치 입력을 무시하고 리턴합니다.
    if (!useLosEl || !useLosEl.checked) {
        return;
    }

    // 💡 [새로 추가된 고정 기능] 고정 체크박스가 켜져 있다면 터치 입력을 무시하고 리턴합니다.
    if (lockLosEl && lockLosEl.checked) {
        return;
    }
    
    if (losYEl && losZEl) {
        losYEl.value = calculatedY.toFixed(2);
        losZEl.value = calculatedZ.toFixed(2);
    
        localStorage.setItem('arrow_sim_losTargetY', losYEl.value);
        localStorage.setItem('arrow_sim_losTargetZ', losZEl.value);
    
        if (typeof drawScene === 'function') {
            window.requestAnimationFrame(drawScene);
        }
    }
}

// =========================================================
// 모든 화면의 가로·세로 독립 확대/축소 입력(버튼, 휠, 두 손가락 핀치)
// =========================================================
(() => {
  const canvasEl = document.getElementById('simCanvas');
  const zoomXOut = document.getElementById('zoomXOut');
  const zoomXIn = document.getElementById('zoomXIn');
  const zoomRange = document.getElementById('zoomRange');
  const zoomNumber = document.getElementById('zoomNumber');
  const zoomReset = document.getElementById('zoomReset');
  if (!canvasEl) return;

  const adjustZoom = (delta) => {
    if (typeof getViewZoom !== 'function' || typeof setViewZoom !== 'function') return;
    setViewZoom('x', getViewZoom(currentView, 'x') + delta);
  };

  if (zoomXOut) zoomXOut.addEventListener('click', () => adjustZoom(-0.25));
  if (zoomXIn) zoomXIn.addEventListener('click', () => adjustZoom(0.25));
  zoomRange?.addEventListener('input', () => {
    if (typeof setViewZoom === 'function') setViewZoom('x', Number(zoomRange.value));
  });
  zoomRange?.addEventListener('change', () => {
    if (typeof setViewZoom === 'function') setViewZoom('x', Number(zoomRange.value));
  });
  zoomNumber?.addEventListener('input', () => {
    const value = Number(zoomNumber.value);
    if (Number.isFinite(value) && typeof setViewZoom === 'function') setViewZoom('x', value / 100);
  });
  zoomNumber?.addEventListener('change', () => {
    const value = Number(zoomNumber.value);
    if (Number.isFinite(value) && typeof setViewZoom === 'function') setViewZoom('x', value / 100);
  });
  if (zoomReset) zoomReset.addEventListener('click', () => {
    if (typeof resetViewZoom === 'function') resetViewZoom(currentView);
  });

  canvasEl.addEventListener('wheel', (e) => {
    e.preventDefault();
    adjustZoom(e.deltaY < 0 ? 0.25 : -0.25);
  }, { passive: false });

  let pinchStartDistance = 0;
  let pinchStartZoom = 1;
  let pinchScenePoint = null;
  function touchCenter(event) {
    const rect = canvasEl.getBoundingClientRect();
    return { x: ((event.touches[0].clientX + event.touches[1].clientX) / 2 - rect.left) * dprWidth / rect.width,
      y: ((event.touches[0].clientY + event.touches[1].clientY) / 2 - rect.top) * dprHeight / rect.height };
  }
  canvasEl.addEventListener('touchstart', event => {
    if (event.touches.length !== 2) return;
    event.preventDefault(); isTargetDragging = false;
    pinchStartDistance = Math.hypot(event.touches[0].clientX - event.touches[1].clientX,
      event.touches[0].clientY - event.touches[1].clientY);
    pinchStartZoom = getViewZoom(currentView, 'x');
    const frame = BackgroundTransform.frameMatrix(getViewSceneFrame(currentView), getViewPan(currentView));
    pinchScenePoint = BackgroundTransform.apply(BackgroundTransform.inverse(frame), touchCenter(event));
  }, { passive: false });
  canvasEl.addEventListener('touchmove', event => {
    if (event.touches.length !== 2 || !pinchStartDistance || !pinchScenePoint) return;
    event.preventDefault();
    const distance = Math.hypot(event.touches[0].clientX - event.touches[1].clientX,
      event.touches[0].clientY - event.touches[1].clientY);
    setViewZoom('x', pinchStartZoom * distance / pinchStartDistance);
    const frame = getViewSceneFrame(currentView);
    const center = touchCenter(event);
    setViewPanUnbounded(center.x - frame.x - pinchScenePoint.x * frame.scale,
      center.y - frame.y - pinchScenePoint.y * frame.scale, currentView);
    saveScreenSettingsSnapshot();
  }, { passive: false });
  canvasEl.addEventListener('touchend', event => {
    if (event.touches.length < 2) { pinchStartDistance = 0; pinchScenePoint = null; }
  });
  canvasEl.addEventListener('touchcancel', () => { pinchStartDistance = 0; pinchScenePoint = null; });

})();

// 확대된 화면을 한 손가락/마우스로 끌어 이동하는 패닝 기능
(() => {
  const canvasEl = document.getElementById('simCanvas');
  if (!canvasEl) return;
  let panPointerId = null;
  let panStartX = 0;
  let panStartY = 0;
  let panOriginX = 0;
  let panOriginY = 0;
  const activeTouchPointers = new Set();
  let backgroundPointerId = null;
  let backgroundStartX = 0;
  let backgroundStartY = 0;
  let backgroundOriginX = 0;
  let backgroundOriginY = 0;
  let backgroundOnlyPointer = false;
  let alignPointerId = null;
  let alignStartX = 0;
  let alignStartY = 0;
  let alignOriginX = 0;
  let alignOriginY = 0;
  let alignMoved = false;

  function canDragTargetLos() {
    const useLos = document.getElementById('useLos');
    const lockLos = document.getElementById('lockLos');
    return currentView === 'target' && !topBackgroundAlignMode && !backgroundCanvasEditMode
      && !backgroundStates[currentView]?.locked && Boolean(useLos?.checked) && !Boolean(lockLos?.checked);
  }

  function canDragCurrentBackground(event) {
    const background = typeof getViewBackground === 'function' ? getViewBackground(currentView) : null;
    // 과녁도에서 표보기 조준선 잠금이 풀려 있으면 배경 이동보다 조준점 입력을 우선한다.
    // 사진·결과 잠금 상태에서는 배경만 움직이면 결과와 분리되므로
    // 이 경로를 사용하지 않고 아래의 공통 장면 패닝으로 보낸다.
    return !canDragTargetLos() && (event.pointerType === 'touch' || backgroundCanvasEditMode)
      && Boolean(background && background.visible !== false && background.locked !== true);
  }

  function updateBackgroundFromPointer(event) {
    if (event.pointerId !== backgroundPointerId) return;
    // 화면 이동량은 반올림·스냅하지 않고 손가락 위치를 그대로 반영한다.
    // 미세조정 버튼의 0.5px 이동은 별도로 유지한다.
    const nextX = backgroundOriginX + event.clientX - backgroundStartX;
    const nextY = backgroundOriginY + event.clientY - backgroundStartY;
    if (backgroundOnlyPointer) {
      const state = backgroundStates[currentView];
      if (!state) return;
      if (!applyBackgroundChanges(currentView, { offsetX: nextX, offsetY: nextY })) return;
      if (typeof saveBackgroundState === 'function') saveBackgroundState(currentView);
      if (typeof updateBackgroundControls === 'function') updateBackgroundControls();
      if (typeof drawScene === 'function') drawScene();
    } else if (typeof setViewPanUnbounded === 'function') {
      // 배경 정렬 후 일반 드래그는 배경·그리드·과녁·궤적·화살을 한 몸으로 이동한다.
      setViewPanUnbounded(nextX, nextY, currentView);
    }
  }

  function canPan() {
    if (currentView !== 'target' || backgroundStates[currentView]?.locked || backgroundCanvasEditMode || topBackgroundAlignMode) return true;
    // 과녁도는 확대 상태에서 화면 이동을 우선하고,
    // 기본 배율에서는 기존 조준점 드래그를 유지한다.
    return typeof getViewZoom !== 'function' || getViewZoom('target', 'x') > 1;
  }

  canvasEl.addEventListener('pointerdown', (e) => {
    if (topBackgroundAlignMode && BACKGROUND_VIEWS.includes(currentView) && selectedBackgroundView === currentView) {
      // 정렬 모드에서도 한 손가락 드래그는 평면도 스크롤로 사용한다.
      // 손을 떼기 전까지 이동량이 작으면 선택 탭으로 처리한다.
      if (e.pointerType === 'touch') {
        activeTouchPointers.add(e.pointerId);
        if (activeTouchPointers.size > 1) {
          alignPointerId = null;
          alignMoved = true;
          if (e.cancelable) e.preventDefault();
          return;
        }
        alignPointerId = e.pointerId;
        alignStartX = e.clientX;
        alignStartY = e.clientY;
        const origin = typeof getViewPan === 'function' ? getViewPan(currentView) : { x: 0, y: 0 };
        alignOriginX = Number(origin?.x) || 0;
        alignOriginY = Number(origin?.y) || 0;
        alignMoved = false;
        showTopAlignmentMagnifier(e);
        if (canvasEl.setPointerCapture) canvasEl.setPointerCapture(e.pointerId);
        if (e.cancelable) e.preventDefault();
      } else {
        handleTopBackgroundAlignmentTap(e);
      }
      return;
    }
    // 배경사진이 있어도 잠금 해제 상태에서는 startTargetDrag()가 조준점을 받도록 통과시킨다.
    if (canDragTargetLos()) return;
    if ((!canPan() && !canDragCurrentBackground(e)) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (e.pointerType === 'touch') {
      activeTouchPointers.add(e.pointerId);
      if (activeTouchPointers.size > 1) {
        backgroundPointerId = null;
        backgroundOnlyPointer = false;
        panPointerId = null;
        return;
      }
    }
    if (canDragCurrentBackground(e)) {
      // 배경이 있는 화면에서는 한 손가락 제스처를 화면 패닝이 아닌
      // 현재 도면 배경 이동으로 사용한다. 두 손가락은 기존 핀치 줌으로 남긴다.
      isTargetDragging = false;
      backgroundPointerId = e.pointerId;
      backgroundStartX = e.clientX;
      backgroundStartY = e.clientY;
      backgroundOnlyPointer = backgroundCanvasEditMode && !backgroundStates[currentView].locked;
      const state = backgroundStates[currentView];
      const origin = backgroundOnlyPointer
        ? { x: Number(state?.offsetX) || 0, y: Number(state?.offsetY) || 0 }
        : (typeof getViewPan === 'function' ? getViewPan(currentView) : { x: 0, y: 0 });
      backgroundOriginX = Number(origin?.x) || 0;
      backgroundOriginY = Number(origin?.y) || 0;
      isCanvasPanning = true;
      if (canvasEl.setPointerCapture) canvasEl.setPointerCapture(e.pointerId);
      if (e.cancelable) e.preventDefault();
      return;
    }
    panPointerId = e.pointerId;
    isCanvasPanning = true;
    panStartX = e.clientX;
    panStartY = e.clientY;
    const origin = getViewPan(currentView);
    panOriginX = origin.x;
    panOriginY = origin.y;
    if (canvasEl.setPointerCapture) canvasEl.setPointerCapture(e.pointerId);
    if (e.cancelable) e.preventDefault();
  }, { passive: false });

  canvasEl.addEventListener('pointermove', (e) => {
    if (topBackgroundAlignMode && BACKGROUND_VIEWS.includes(currentView) && selectedBackgroundView === currentView
      && e.pointerId === alignPointerId) {
      const dx = e.clientX - alignStartX;
      const dy = e.clientY - alignStartY;
      if (Math.hypot(dx, dy) > 8) alignMoved = true;
      if (alignMoved && typeof setViewPanUnbounded === 'function') {
        setViewPanUnbounded(alignOriginX + dx, alignOriginY + dy, currentView);
      }
      showTopAlignmentMagnifier(e);
      if (e.cancelable) e.preventDefault();
      return;
    }
    if (e.pointerId === backgroundPointerId) {
      updateBackgroundFromPointer(e);
      if (e.cancelable) e.preventDefault();
      return;
    }
    if (e.pointerId !== panPointerId) return;
    if (typeof getViewPan !== 'function') return;
    const nextPanX = panOriginX + e.clientX - panStartX;
    const nextPanY = panOriginY + e.clientY - panStartY;
    // 측면도·평면도는 확대 상태에서도 화살 주변까지 직접 탐색할 수 있도록
    // 수동 패닝 값을 경계로 다시 줄이지 않는다. 과녁도·정면도는 기존 경계를 유지한다.
    if ((BACKGROUND_VIEWS.includes(currentView)) && typeof setViewPanUnbounded === 'function') {
      setViewPanUnbounded(nextPanX, nextPanY, currentView);
    } else if (typeof setViewPan === 'function') {
      setViewPan(nextPanX, nextPanY, currentView);
    }
    if (e.cancelable) e.preventDefault();
  }, { passive: false });

  function endPan(e) {
    if (e.pointerType === 'touch') activeTouchPointers.delete(e.pointerId);
    if (topBackgroundAlignMode && BACKGROUND_VIEWS.includes(currentView) && selectedBackgroundView === currentView
      && e.pointerId === alignPointerId) {
      // 이동하지 않은 짧은 터치만 사대·과녁 선택으로 확정한다.
      if (!alignMoved && e.type !== 'pointercancel') handleTopBackgroundAlignmentTap(e);
      hideTopAlignmentMagnifier();
      alignPointerId = null;
      alignMoved = false;
      isCanvasPanning = false;
      if (canvasEl.releasePointerCapture) {
        try { canvasEl.releasePointerCapture(e.pointerId); } catch (ignore) {}
      }
      return;
    }
    if (e.pointerType === 'touch' && activeTouchPointers.size === 0) isCanvasPanning = false;
    if (e.pointerId === backgroundPointerId) {
      backgroundPointerId = null;
      backgroundOnlyPointer = false;
      isCanvasPanning = false;
      if (canvasEl.releasePointerCapture) {
        try { canvasEl.releasePointerCapture(e.pointerId); } catch (ignore) {}
      }
      return;
    }
    if (e.pointerId !== panPointerId) return;
    panPointerId = null;
    isCanvasPanning = false;
    if (canvasEl.releasePointerCapture) {
      try { canvasEl.releasePointerCapture(e.pointerId); } catch (ignore) {}
    }
  }
  canvasEl.addEventListener('pointerup', endPan);
  canvasEl.addEventListener('pointercancel', endPan);
})();


// 인트로 공지사항 모달 닫기 함수 (안전 재배치)
function closeIntro() {
    const introModal = document.getElementById('introModal');
    if (introModal) {
        introModal.style.opacity = '0';
        introModal.style.visibility = 'hidden';
        setTimeout(() => {
            introModal.style.display = 'none';
        }, 300);
    }
}
// 하단 설정 메뉴는 좌우 스와이프를 사용하지 않고 하단 탭 클릭으로만 전환합니다.
// 상단 시뮬레이터 뷰(정면·측면·평면·과녁)도 상단 탭 클릭으로만 전환합니다.
// =========================================================
// 화면 배율 프리셋 저장·불러오기
// =========================================================
const ZOOM_PRESETS_STORAGE_KEY = 'arrow_sim_zoom_presets';

function getZoomPresets() {
  try {
    const raw = localStorage.getItem(ZOOM_PRESETS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveZoomPresets(presets) {
  try { localStorage.setItem(ZOOM_PRESETS_STORAGE_KEY, JSON.stringify(presets)); } catch (e) { /* 저장 불가 환경 */ }
}

function refreshZoomPresetSelect() {
  const select = document.getElementById('zoomPresetSelect');
  if (!select) return;
  const presets = getZoomPresets();
  select.innerHTML = '';
  if (!presets.length) {
    select.appendChild(new Option('저장된 프리셋 없음', ''));
    return;
  }
  presets.forEach((preset, index) => {
    select.appendChild(new Option(preset.name, String(index)));
  });
}

function collectZoomPreset() {
  const presetZooms = {};
  if (typeof viewZooms !== 'undefined') {
    Object.keys(viewZooms).forEach(view => {
      presetZooms[view] = {
        x: Number(viewZooms[view].x) || 1,
        y: Number(viewZooms[view].y) || 1
      };
    });
  }
  return presetZooms;
}

function applyZoomPreset(presetZooms) {
  if (!presetZooms || typeof setViewZoom !== 'function') return false;
  Object.keys(presetZooms).forEach(view => {
    const values = presetZooms[view];
    if (!values || !Number.isFinite(Number(values.x)) || !Number.isFinite(Number(values.y))) return;
    setViewZoom('x', Number(values.x), view);
    setViewZoom('y', Number(values.y), view);
  });
  if (typeof updateZoomLabels === 'function') updateZoomLabels();
  if (typeof drawScene === 'function') drawScene();
  return true;
}

function setupZoomPresetControls() {
  const nameInput = document.getElementById('zoomPresetName');
  const select = document.getElementById('zoomPresetSelect');
  const saveBtn = document.getElementById('saveZoomPresetBtn');
  const loadBtn = document.getElementById('loadZoomPresetBtn');
  const deleteBtn = document.getElementById('deleteZoomPresetBtn');
  if (!nameInput || !select || !saveBtn || !loadBtn || !deleteBtn) return;

  refreshZoomPresetSelect();

  saveBtn.addEventListener('click', () => {
    const name = nameInput.value.trim();
    if (!name) {
      alert('저장할 프리셋 이름을 입력하세요.');
      nameInput.focus();
      return;
    }
    const presets = getZoomPresets();
    const existingIndex = presets.findIndex(preset => preset.name === name);
    const preset = { name, zooms: collectZoomPreset(), savedAt: Date.now() };
    if (existingIndex >= 0) presets[existingIndex] = preset;
    else presets.push(preset);
    saveZoomPresets(presets);
    refreshZoomPresetSelect();
    select.value = String(existingIndex >= 0 ? existingIndex : presets.length - 1);
    alert(`'${name}' 프리셋을 저장했습니다.`);
  });

  loadBtn.addEventListener('click', () => {
    const index = Number(select.value);
    const presets = getZoomPresets();
    if (!Number.isInteger(index) || !presets[index]) return;
    applyZoomPreset(presets[index].zooms);
    alert(`'${presets[index].name}' 프리셋을 불러왔습니다.`);
  });

  deleteBtn.addEventListener('click', () => {
    const index = Number(select.value);
    const presets = getZoomPresets();
    if (!Number.isInteger(index) || !presets[index]) return;
    const deletedName = presets[index].name;
    presets.splice(index, 1);
    saveZoomPresets(presets);
    refreshZoomPresetSelect();
    alert(`'${deletedName}' 프리셋을 삭제했습니다.`);
  });
}

// =========================================================
// [1단계] 설정 파일 저장 (유저 지정 이름으로 다운로드)
// =========================================================
function exportSettingsToFile() {
  const saveBtn = document.getElementById('saveSettingsBtn');
  if (!saveBtn) return;

  saveBtn.addEventListener('click', () => {
    // 1. 현재 화면의 최신 입력값들을 로컬스토리지에 먼저 동기화
    if (typeof saveSettings === 'function') saveSettings();

    // 2. 기본 파일 이름 생성 (예: arrow_sim_settings_2026-07-10)
    const defaultDate = new Date().toISOString().slice(0, 10);
    const defaultFileName = `arrow_sim_settings_${defaultDate}`;

    // 3. 유저에게 팝업창으로 파일 이름 입력받기
    let customFileName = prompt("저장할 설정 파일 이름을 입력하세요:", defaultFileName);
    
    // 취소 버튼을 누른 경우 작동 중단
    if (customFileName === null) return; 

    // 앞뒤 공백 제거 및 빈칸일 경우 기본 이름 적용
    customFileName = customFileName.trim();
    if (customFileName === "") {
      customFileName = defaultFileName;
    }

    // 4. 저장할 데이터 구조 조립
    const configData = {};
    
    // INPUT_IDS 배열을 순회하며 데이터 수집
    if (typeof INPUT_IDS !== 'undefined') {
      INPUT_IDS.forEach(id => {
        const el = document.getElementById(id);
        if (el) configData[id] = el.value;
      });
    }

    // useLos 체크박스 상태 수집
    const useLosEl = document.getElementById('useLos');
    if (useLosEl) configData['useLos'] = useLosEl.checked;
    const autoLosEl = document.getElementById('autoLos');
    if (autoLosEl) configData['autoLos'] = autoLosEl.checked;

    // 발시 버튼 위치 정보 수집
    const btnLeft = localStorage.getItem('arrow_sim_btn_left');
    const btnTop = localStorage.getItem('arrow_sim_btn_top');
    if (btnLeft) configData['btn_left'] = btnLeft;
    if (btnTop) configData['btn_top'] = btnTop;

    // 화면 배율 프리셋 수집
    configData['zoomPresets'] = getZoomPresets();
    const selectedRange = document.getElementById('archeryRangeSelect')?.value || '';
    configData['archeryRangeId'] = selectedRange;
    const bearingInput = document.getElementById('targetBearing');
    if (bearingInput) configData['targetBearing'] = bearingInput.value;
    configData['rangeBearings'] = {};
    ARCHERY_RANGES.forEach(range => {
      const bearing = localStorage.getItem(`arrow_sim_targetBearing_${range.id}`);
      if (bearing !== null && bearing !== '') configData['rangeBearings'][range.id] = bearing;
    });

    // 5. 가상 다운로드 링크를 생성하여 JSON 파일 내보내기
    const jsonString = JSON.stringify(configData, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    // 확장자(.json) 중복 방지 처리
    link.download = customFileName.endsWith('.json') ? customFileName : `${customFileName}.json`;
    
    document.body.appendChild(link);
    link.click();
    
    // 메모리 정리 및 가상 링크 제거
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  });
}

// =========================================================
// [2단계] 설정 파일 열기 (JSON 읽기 및 화면 반영)
// =========================================================
function importSettingsFromFile() {
  const loadBtn = document.getElementById('loadSettingsBtn');
  const fileInput = document.getElementById('settingsFileInput');
  if (!loadBtn || !fileInput) return;

  // 1. 열기 그래픽 버튼 클릭 시, 숨겨진 실제 파일 선택 창을 트리거
  loadBtn.addEventListener('click', () => {
    fileInput.click();
  });

  // 2. 파일 선택 창에서 사용자가 파일을 골랐을 때의 처리
  fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const configData = JSON.parse(event.target.result);

        // 정상적인 객체 데이터인지 검증
        if (!configData || typeof configData !== 'object') {
          alert('올바르지 않은 설정 파일 형식입니다.');
          return;
        }

        // INPUT_IDS 항목들을 순회하며 화면 입력창 채우고 로컬스토리지 저장
        if (typeof INPUT_IDS !== 'undefined') {
          INPUT_IDS.forEach(id => {
            if (configData[id] !== undefined) {
              const el = document.getElementById(id);
              if (el) el.value = configData[id];
              localStorage.setItem('arrow_sim_' + id, configData[id]);
            }
          });
        }

        // useLos 체크박스 상태 복원
        if (configData['useLos'] !== undefined) {
          const useLosEl = document.getElementById('useLos');
          if (useLosEl) useLosEl.checked = configData['useLos'];
          localStorage.setItem('arrow_sim_useLos', configData['useLos'] ? 'true' : 'false');
        }
        if (configData['autoLos'] !== undefined) {
          const autoLosEl = document.getElementById('autoLos');
          if (autoLosEl) autoLosEl.checked = Boolean(configData['autoLos']);
          localStorage.setItem('arrow_sim_autoLos', configData['autoLos'] ? 'true' : 'false');
        }

        // 발시 버튼 위치 복원 및 로컬스토리지 최신화
        if (configData['btn_left'] && configData['btn_top']) {
          localStorage.setItem('arrow_sim_btn_left', configData['btn_left']);
          localStorage.setItem('arrow_sim_btn_top', configData['btn_top']);
          
          const dragBtn = document.getElementById('draggableFireBtn');
          if (dragBtn) {
            dragBtn.style.left = configData['btn_left'];
            dragBtn.style.top = configData['btn_top'];
            dragBtn.style.right = 'auto'; // 기존 우측 고정 초기화
          }
        }

        // 화면 배율 프리셋 복원
        if (Array.isArray(configData['zoomPresets'])) {
          saveZoomPresets(configData['zoomPresets']);
          refreshZoomPresetSelect();
        }

        if (typeof configData['archeryRangeId'] === 'string') {
          const rangeSelect = document.getElementById('archeryRangeSelect');
          if (rangeSelect && ARCHERY_RANGES.some(range => range.id === configData['archeryRangeId'])) {
            rangeSelect.value = configData['archeryRangeId'];
            localStorage.setItem(SELECTED_RANGE_STORAGE_KEY, configData['archeryRangeId']);
            loadArcheryRangeWeather();
          }
        }
        if (configData['targetBearing'] !== undefined) {
          const bearingInput = document.getElementById('targetBearing');
          const rangeSelect = document.getElementById('archeryRangeSelect');
          if (bearingInput) bearingInput.value = configData['targetBearing'];
          if (rangeSelect?.value) localStorage.setItem(`arrow_sim_targetBearing_${rangeSelect.value}`, configData['targetBearing']);
          updateBallisticWindInputs();
        }
        if (configData['rangeBearings'] && typeof configData['rangeBearings'] === 'object') {
          Object.entries(configData['rangeBearings']).forEach(([rangeId, bearing]) => {
            if (ARCHERY_RANGES.some(range => range.id === rangeId)) {
              localStorage.setItem(`arrow_sim_targetBearing_${rangeId}`, String(bearing));
            }
          });
          const activeRangeId = document.getElementById('archeryRangeSelect')?.value;
          const activeBearing = activeRangeId ? localStorage.getItem(`arrow_sim_targetBearing_${activeRangeId}`) : null;
          const bearingInput = document.getElementById('targetBearing');
          if (bearingInput && activeBearing !== null) bearingInput.value = activeBearing;
        }

        // 3. 변경된 데이터 기반으로 시뮬레이터 화면 즉시 갱신
        if (typeof drawScene === 'function') drawScene();
        
        alert('설정 파일이 성공적으로 적용되었습니다.');

      } catch (error) {
        alert('파일을 읽는 중 오류가 발생했습니다: ' + error.message);
      } finally {
        // 똑같은 파일을 연속으로 다시 불러올 수 있도록 파일 선택 상태 초기화
        fileInput.value = '';
      }
    };

    reader.readAsText(file);
  });
}

// =========================================================
// [3단계] 현재 활터 프로필만 별도 백업·복원
// =========================================================
function exportRangeProfileToFile() {
  const saveBtn = document.getElementById('saveRangeProfileFileBtn');
  if (!saveBtn) return;
  saveBtn.addEventListener('click', () => {
    const range = getSelectedArcheryRange();
    const notice = document.getElementById('rangeProfileFileNotice');
    if (!range) {
      if (notice) notice.textContent = '활터 선택에서 백업할 활터를 먼저 선택하세요.';
      alert('활터 선택에서 활터를 먼저 선택하세요.');
      return;
    }

    let profile = null;
    try {
      const raw = localStorage.getItem(getRangeProfileStorageKey(range.id));
      profile = raw ? JSON.parse(raw) : null;
    } catch (e) { profile = null; }
    if (!profile || typeof profile !== 'object') {
      if (notice) notice.textContent = '현재 활터에 저장된 프로필이 없습니다. 활터 선택에서 먼저 프로필을 저장하세요.';
      return;
    }

    const backgroundDataUrls = {};
    try {
      BACKGROUND_VIEWS.forEach(view => {
        backgroundDataUrls[view] = localStorage.getItem(getRangeProfileBackgroundStorageKey(range.id, view)) || '';
      });
    } catch (e) { /* 배경사진 없이 나머지 프로필 저장 */ }

    const backup = {
      format: 'arrow-simulator-range-profile',
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      range: { id: range.id, name: range.name, latitude: range.latitude, longitude: range.longitude },
      profile,
      backgroundDataUrl: backgroundDataUrls.target || '',
      backgroundDataUrls
    };
    const defaultName = `arrow_sim_range_${range.name.replace(/[\\/:*?"<>|]/g, '_')}`;
    let fileName = prompt('저장할 활터 프로필 파일 이름을 입력하세요:', defaultName);
    if (fileName === null) return;
    fileName = fileName.trim() || defaultName;
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName.endsWith('.json') ? fileName : `${fileName}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    if (notice) notice.textContent = `[${range.name}] 활터 프로필과 도면별 배경사진을 백업했습니다.`;
    updateRangeProfileBackupSummary();
  });
}

function getStoredRangeProfileNames() {
  const names = [];
  ARCHERY_RANGES.forEach(range => {
    try {
      const profile = localStorage.getItem(getRangeProfileStorageKey(range.id));
      // 프로필 본문이 있을 때만 저장된 활터로 취급한다.
      if (profile) names.push({ id: range.id, name: range.name });
    } catch (e) { /* 저장소 접근이 불가능하면 해당 항목만 건너뜀 */ }
  });
  return names;
}

function updateRangeProfileBackupSummary() {
  const summary = document.getElementById('rangeProfileSavedNames');
  if (!summary) return;
  const names = getStoredRangeProfileNames();
  if (!names.length) {
    summary.textContent = '저장된 활터 프로필이 없습니다.';
    return;
  }
  const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  summary.innerHTML = `<strong>현재 저장된 활터 (${names.length}개)</strong><div class="range-profile-saved-list">${names.map(({ id, name }) => `<div class="range-profile-saved-item"><span>${escapeHtml(name)}</span><button type="button" class="range-profile-delete-btn" data-delete-range-profile="${escapeHtml(encodeURIComponent(id))}">삭제</button></div>`).join('')}</div>`;
}

function deleteRangeProfile(rangeId) {
  const range = ARCHERY_RANGES.find(item => item.id === rangeId);
  if (!range) return;
  const confirmed = window.confirm(`[${range.name}] 활터 프로필을 삭제할까요?\n\n방위각·거리·고도차와 네 도면의 배경 및 위성 설정이 함께 삭제됩니다.`);
  if (!confirmed) return;
  try {
    localStorage.removeItem(getRangeProfileStorageKey(range.id));
    BACKGROUND_VIEWS.forEach(view => localStorage.removeItem(getRangeProfileBackgroundStorageKey(range.id, view)));
    localStorage.removeItem(`arrow_sim_targetBearing_${range.id}`);
  } catch (e) {
    const notice = document.getElementById('rangeProfileFileNotice');
    if (notice) notice.textContent = '프로필 삭제에 실패했습니다. 브라우저 저장공간을 확인하세요.';
    return;
  }
  const selected = getSelectedArcheryRange();
  if (selected?.id === range.id) {
    applySelectedRangeProfile(range);
    updateSelectedWeatherSummary();
    loadArcheryRangeWeather();
    if (typeof drawScene === 'function') drawScene();
  }
  updateRangeProfileBackupSummary();
  const notice = document.getElementById('rangeProfileFileNotice');
  if (notice) notice.textContent = `[${range.name}] 활터 프로필을 삭제했습니다. 현재 선택된 활터는 기본 설정으로 돌아갑니다.`;
}

function showRangeProfileImportPreview(text) {
  const preview = document.getElementById('rangeProfileImportPreview');
  if (!preview) return;
  preview.hidden = false;
  preview.textContent = text;
}

function importRangeProfileFromFile() {
  const loadBtn = document.getElementById('loadRangeProfileFileBtn');
  const fileInput = document.getElementById('rangeProfileFileInput');
  if (!loadBtn || !fileInput) return;
  loadBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', event => {
    const file = event.target.files?.[0];
    if (!file) return;
    const notice = document.getElementById('rangeProfileFileNotice');
    const reader = new FileReader();
    reader.onload = loadEvent => {
      try {
        const backup = JSON.parse(loadEvent.target.result);
        if (!backup || backup.format !== 'arrow-simulator-range-profile' || !backup.profile || typeof backup.profile !== 'object') {
          throw new Error('활터 프로필 백업 파일 형식이 아닙니다.');
        }
        const rangeId = String(backup.range?.id || '');
        const range = ARCHERY_RANGES.find(item => item.id === rangeId);
        if (!range) throw new Error('이 앱에 등록되지 않은 활터의 프로필입니다.');

        const backupRangeName = String(backup.range?.name || range.name);
        showRangeProfileImportPreview(`불러올 활터: ${backupRangeName}`);
        const confirmed = window.confirm(`다음 활터 프로필을 불러오겠습니까?\n\n${backupRangeName}\n\n현재 저장된 같은 활터 프로필은 덮어씁니다.`);
        if (!confirmed) return;

        const rangeSelect = document.getElementById('archeryRangeSelect');
        if (rangeSelect) rangeSelect.value = range.id;
        localStorage.setItem(SELECTED_RANGE_STORAGE_KEY, range.id);

        const profile = {
          ...backup.profile,
          targetBearing: String(backup.profile.targetBearing ?? '0'),
          targetDistance: String(backup.profile.targetDistance ?? '145'),
          targetHeight: String(backup.profile.targetHeight ?? '1.33'),
          satellitePositions: backup.profile.satellitePositions && typeof backup.profile.satellitePositions === 'object'
            ? backup.profile.satellitePositions
            : null,
          backgrounds: backup.profile.backgrounds && typeof backup.profile.backgrounds === 'object'
            ? backup.profile.backgrounds
            : {}
        };
        localStorage.setItem(getRangeProfileStorageKey(range.id), JSON.stringify(profile));

        const legacyBackgroundDataUrl = typeof backup.backgroundDataUrl === 'string'
          ? backup.backgroundDataUrl : '';
        const backgroundDataUrls = backup.backgroundDataUrls && typeof backup.backgroundDataUrls === 'object'
          ? backup.backgroundDataUrls : { target: legacyBackgroundDataUrl };
        BACKGROUND_VIEWS.forEach(view => {
          const dataUrl = typeof backgroundDataUrls[view] === 'string'
            ? backgroundDataUrls[view] : String(profile.backgrounds[view]?.dataUrl || '');
          const key = getRangeProfileBackgroundStorageKey(range.id, view);
          if (dataUrl) localStorage.setItem(key, dataUrl);
          else localStorage.removeItem(key);
        });

        applySelectedRangeProfile(range);
        loadArcheryRangeWeather();
        updateSelectedWeatherSummary();
        if (typeof drawScene === 'function') drawScene();
        if (notice) notice.textContent = `[${range.name}] 활터 프로필을 불러왔습니다.`;
        updateRangeProfileBackupSummary();
        alert(`[${range.name}] 활터 프로필을 불러왔습니다.`);
      } catch (error) {
        if (notice) notice.textContent = error.message || '프로필 파일을 읽지 못했습니다.';
        alert(error.message || '프로필 파일을 읽는 중 오류가 발생했습니다.');
      } finally {
        fileInput.value = '';
      }
    };
    reader.readAsText(file);
  });
}

function collectAllRangeProfilesForBackup() {
  const profiles = [];
  ARCHERY_RANGES.forEach(range => {
    let profile = null;
    const backgroundDataUrls = {};
    try {
      const raw = localStorage.getItem(getRangeProfileStorageKey(range.id));
      profile = raw ? JSON.parse(raw) : null;
      BACKGROUND_VIEWS.forEach(view => {
        backgroundDataUrls[view] = localStorage.getItem(getRangeProfileBackgroundStorageKey(range.id, view)) || '';
      });
    } catch (e) { /* 손상된 한 활터는 건너뛰고 나머지를 계속 백업 */ }
    // 명시적으로 저장된 프로필만 일괄 백업한다.
    if (!profile || typeof profile !== 'object') return;
    profiles.push({
      range: { id: range.id, name: range.name, latitude: range.latitude, longitude: range.longitude },
      profile: profile && typeof profile === 'object' ? profile : { backgrounds: {} },
      backgroundDataUrl: backgroundDataUrls.target || '',
      backgroundDataUrls
    });
  });
  return profiles;
}

function downloadJsonFile(data, defaultName, promptMessage) {
  let fileName = prompt(promptMessage, defaultName);
  if (fileName === null) return false;
  fileName = fileName.trim() || defaultName;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName.endsWith('.json') ? fileName : `${fileName}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return true;
}

function exportAllRangeProfilesToFile() {
  const button = document.getElementById('saveAllRangeProfilesFileBtn');
  if (!button) return;
  button.addEventListener('click', () => {
    const profiles = collectAllRangeProfilesForBackup();
    const notice = document.getElementById('rangeProfileFileNotice');
    if (!profiles.length) {
      if (notice) notice.textContent = '저장된 활터 프로필이 없습니다.';
      alert('저장된 활터 프로필이 없습니다.');
      return;
    }
    const backup = {
      format: 'arrow-simulator-range-profiles',
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      profiles
    };
    const saved = downloadJsonFile(backup, `arrow_sim_all_ranges_${new Date().toISOString().slice(0, 10)}`, '전체 활터 프로필 파일 이름을 입력하세요:');
    if (saved && notice) notice.textContent = `${profiles.length}개 활터 프로필을 백업했습니다.`;
    updateRangeProfileBackupSummary();
  });
}

function importAllRangeProfilesFromFile() {
  const button = document.getElementById('loadAllRangeProfilesFileBtn');
  const fileInput = document.getElementById('allRangeProfilesFileInput');
  if (!button || !fileInput) return;
  button.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', event => {
    const file = event.target.files?.[0];
    if (!file) return;
    const notice = document.getElementById('rangeProfileFileNotice');
    const reader = new FileReader();
    reader.onload = loadEvent => {
      try {
        const backup = JSON.parse(loadEvent.target.result);
        if (!backup || backup.format !== 'arrow-simulator-range-profiles' || !Array.isArray(backup.profiles)) {
          throw new Error('전체 활터 프로필 백업 파일 형식이 아닙니다.');
        }
        const backupNames = backup.profiles.map(item => String(item?.range?.name || item?.range?.id || '')).filter(Boolean);
        if (!backupNames.length) throw new Error('백업 파일에 활터명이 없습니다.');
        const previewText = `불러올 활터 (${backupNames.length}개): ${backupNames.join(' · ')}`;
        showRangeProfileImportPreview(previewText);
        const confirmed = window.confirm(`다음 활터 프로필을 모두 불러오겠습니까?\n\n${backupNames.join('\n')}\n\n현재 저장된 같은 활터 프로필은 덮어씁니다.`);
        if (!confirmed) return;
        let applied = 0;
        backup.profiles.forEach(item => {
          const rangeId = String(item?.range?.id || '');
          const range = ARCHERY_RANGES.find(candidate => candidate.id === rangeId);
          if (!range || !item.profile || typeof item.profile !== 'object') return;
          localStorage.setItem(getRangeProfileStorageKey(range.id), JSON.stringify(item.profile));
          const legacyBackgroundDataUrl = typeof item.backgroundDataUrl === 'string'
            ? item.backgroundDataUrl : '';
          const backgroundDataUrls = item.backgroundDataUrls && typeof item.backgroundDataUrls === 'object'
            ? item.backgroundDataUrls : { target: legacyBackgroundDataUrl };
          BACKGROUND_VIEWS.forEach(view => {
            const dataUrl = typeof backgroundDataUrls[view] === 'string'
              ? backgroundDataUrls[view] : String(item.profile.backgrounds?.[view]?.dataUrl || '');
            const key = getRangeProfileBackgroundStorageKey(range.id, view);
            if (dataUrl) localStorage.setItem(key, dataUrl);
            else localStorage.removeItem(key);
          });
          applied += 1;
        });
        if (!applied) throw new Error('복원할 수 있는 등록 활터 프로필이 없습니다.');

        const currentRange = getSelectedArcheryRange();
        if (currentRange) applySelectedRangeProfile(currentRange);
        loadArcheryRangeWeather();
        updateSelectedWeatherSummary();
        if (typeof drawScene === 'function') drawScene();
        if (notice) notice.textContent = `${applied}개 활터 프로필을 복원했습니다.`;
        updateRangeProfileBackupSummary();
        alert(`${applied}개 활터 프로필을 복원했습니다.`);
      } catch (error) {
        if (notice) notice.textContent = error.message || '전체 프로필을 읽지 못했습니다.';
        alert(error.message || '전체 프로필을 읽는 중 오류가 발생했습니다.');
      } finally {
        fileInput.value = '';
      }
    };
    reader.readAsText(file);
  });
}

// =========================================================
// [4단계] 문서 로드가 완료되면 기능들을 최종 활성화
// =========================================================
function setupGoogleSatelliteMapIntegration() {
  const input = document.getElementById('googleMapsApiKeyInput');
  const button = document.getElementById('loadGoogleMapsBtn');
  if (!input || !button) return;
  try { input.value = localStorage.getItem(GOOGLE_MAPS_KEY_STORAGE) || ''; }
  catch (_) { /* 저장소가 없으면 직접 입력 또는 서버 키를 사용 */ }
  button.addEventListener('click', connectGoogleSatelliteMap);
  if (input.value.trim()) setTimeout(connectGoogleSatelliteMap, 0);
  WeatherServices.loadConfig().then(config => {
    const help = document.getElementById('googleMapsKeyHelp');
    if (help) help.textContent = `${config.googleMapsApiKey ? 'Vercel 공용 지도 키가 설정되어 있습니다. 개인 입력 키가 있으면 우선 사용합니다.' : 'Vercel에 GOOGLE_MAPS_API_KEY를 설정하거나 개인 키를 입력하세요.'} 지도 키는 브라우저에서 보이므로 Google Cloud의 웹사이트·Maps JavaScript API 제한이 필요합니다. 개인 입력 키만 이 브라우저에 저장됩니다.`;
    if (!input.value.trim() && config.googleMapsApiKey && isTopSatelliteMapEnabled()) setTimeout(connectGoogleSatelliteMap, 0);
  });
}

window.addEventListener('DOMContentLoaded', () => {
  setupDragModelCard();
  exportRangeProfileToFile();
  importRangeProfileFromFile();
  exportAllRangeProfilesToFile();
  importAllRangeProfilesFromFile();
  updateRangeProfileBackupSummary();
  setupGoogleSatelliteMapIntegration();
  document.getElementById('rangeProfileSavedNames')?.addEventListener('click', event => {
    const button = event.target.closest('[data-delete-range-profile]');
    if (!button) return;
    try {
      deleteRangeProfile(decodeURIComponent(button.dataset.deleteRangeProfile || ''));
    } catch (e) { /* 잘못된 식별자는 무시 */ }
  });
});
