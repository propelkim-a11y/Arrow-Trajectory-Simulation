// =========================================================================
// [시각/치수 100% 완전 일치본] physics.js - 전체 소스 코드
// =========================================================================

const canvas = document.getElementById('simCanvas');
const ctx = canvas.getContext('2d');

// 0도 유효한 입력값이므로 || 연산자로 기본값을 덮어쓰지 않는다.
function readNumericInput(id, fallback) {
    const value = Number.parseFloat(document.getElementById(id)?.value);
    return Number.isFinite(value) ? value : fallback;
}

let dprWidth = 0;
let dprHeight = 0;

// 각 화면의 배율. 가로·세로에 같은 값을 적용해 화면 비율을 유지한다.
const VIEW_ZOOM_MIN = 0.25;
const VIEW_ZOOM_MAX = 8;
const viewZooms = {
    front: { x: 1, y: 1 }, side: { x: 1, y: 1 },
    top: { x: 1, y: 1 }, target: { x: 1, y: 1 }
};
const viewPans = {
    front: { x: 0, y: 0 }, side: { x: 0, y: 0 },
    top: { x: 0, y: 0 }, target: { x: 0, y: 0 }
};

function clampViewZoom(value) {
    return Math.max(VIEW_ZOOM_MIN, Math.min(VIEW_ZOOM_MAX, value));
}

function getViewZoom(view = currentView, axis = 'x') {
    return viewZooms[view] ? viewZooms[view][axis] : 1;
}

function getTargetViewScale(axis = 'x') {
    return Math.min(dprWidth, dprHeight) / 5.5 * getViewZoom('target', axis);
}

function updateZoomLabels() {
    const xValue = document.getElementById('zoomXValue');
    const yValue = document.getElementById('zoomYValue');
    const zoomText = `${Math.round(getViewZoom(currentView, 'x') * 100)}%`;
    if (xValue) xValue.textContent = zoomText;
    if (yValue) yValue.textContent = zoomText;
    const singleValue = document.getElementById('zoomValue');
    if (singleValue) singleValue.textContent = zoomText;
    const zoomRange = document.getElementById('zoomRange');
    const zoomNumber = document.getElementById('zoomNumber');
    if (zoomRange) zoomRange.value = String(getViewZoom(currentView, 'x'));
    if (zoomNumber) zoomNumber.value = String(Math.round(getViewZoom(currentView, 'x') * 100));
}

function setViewZoom(axis, nextZoom, view = currentView) {
    const parsedZoom = Number(nextZoom);
    if (!viewZooms[view] || !Number.isFinite(parsedZoom)) return;
    const zoom = clampViewZoom(parsedZoom);
    viewZooms[view].x = zoom;
    viewZooms[view].y = zoom;
    clampPan(view);
    try {
        localStorage.setItem(`arrow_sim_zoom_${view}_x`, String(zoom));
        localStorage.setItem(`arrow_sim_zoom_${view}_y`, String(zoom));
    } catch (e) { /* 저장 불가 환경 */ }
    if (typeof saveScreenSettingsSnapshot === 'function') saveScreenSettingsSnapshot();
    updateZoomLabels();
    if (typeof drawScene === 'function') drawScene();
    if (view === 'top' && typeof syncTopSatelliteMapToPlane === 'function') syncTopSatelliteMapToPlane();
}

function resetViewZoom(view = currentView) {
    if (!viewZooms[view]) return;
    viewZooms[view].x = 1;
    viewZooms[view].y = 1;
    viewPans[view].x = 0;
    viewPans[view].y = 0;
    try {
        localStorage.setItem(`arrow_sim_zoom_${view}_x`, '1');
        localStorage.setItem(`arrow_sim_zoom_${view}_y`, '1');
        localStorage.setItem(`arrow_sim_pan_${view}`, JSON.stringify(viewPans[view]));
    } catch (e) { /* 저장 불가 환경 */ }
    if (typeof saveScreenSettingsSnapshot === 'function') saveScreenSettingsSnapshot();
    updateZoomLabels();
    if (typeof drawScene === 'function') drawScene();
    if (view === 'top' && typeof syncTopSatelliteMapToPlane === 'function') syncTopSatelliteMapToPlane();
}

function loadViewZooms() {
    Object.keys(viewZooms).forEach(view => {
        ['x', 'y'].forEach(axis => {
            try {
                const savedValue = localStorage.getItem(`arrow_sim_zoom_${view}_${axis}`);
                if (savedValue !== null) {
                    const savedZoom = Number(savedValue);
                    if (Number.isFinite(savedZoom) && (axis === 'x' || viewZooms[view].x === 1)) {
                        viewZooms[view].x = clampViewZoom(savedZoom);
                        viewZooms[view].y = viewZooms[view].x;
                    }
                }
            } catch (e) { /* 기본 배율 사용 */ }
        });
    });
    updateZoomLabels();
}

function getViewPan(view = currentView) {
    return viewPans[view] || { x: 0, y: 0 };
}

function getPanBounds(view = currentView) {
    if (!dprWidth || !dprHeight) return { minX: 0, maxX: 0, minY: 0, maxY: 0 };
    const availableW = Math.max(1, dprWidth - ORIGIN_X_OFFSET - 10);
    const availableH = Math.max(1, dprHeight - GROUND_Y_OFFSET - 10);
    const zoom = getViewZoom(view, 'x');
    let left = 0;
    let right = dprWidth;
    let top = 0;
    let bottom = dprHeight;
    let frontPanScale = 0;

    if (view === 'side') {
        const scale = Math.min(availableW / MAX_WORLD_X, availableH / (MAX_WORLD_Y - MIN_WORLD_Y)) * zoom;
        left = ORIGIN_X_OFFSET;
        right = ORIGIN_X_OFFSET + MAX_WORLD_X * scale;
        top = dprHeight - GROUND_Y_OFFSET - (MAX_WORLD_Y - MIN_WORLD_Y) * scale;
        bottom = dprHeight - GROUND_Y_OFFSET;
    } else if (view === 'top') {
        const scale = Math.min((dprHeight - 40) / MAX_WORLD_X, (dprWidth - 20) / (MAX_WORLD_Z * 2)) * zoom;
        left = dprWidth / 2 - MAX_WORLD_Z * scale;
        right = dprWidth / 2 + MAX_WORLD_Z * scale;
        top = dprHeight - 25 - MAX_WORLD_X * scale;
        bottom = dprHeight - 25;
    } else if (view === 'front') {
        const scale = Math.min((dprWidth - ORIGIN_X_OFFSET - 20) / (MAX_WORLD_Z * 2), availableH / (MAX_WORLD_Y - MIN_WORLD_Y)) * zoom;
        frontPanScale = scale;
        const center = ORIGIN_X_OFFSET + (dprWidth - ORIGIN_X_OFFSET - 20) / 2;
        left = center - MAX_WORLD_Z * scale;
        right = center + MAX_WORLD_Z * scale;
        top = dprHeight - GROUND_Y_OFFSET - (MAX_WORLD_Y - MIN_WORLD_Y) * scale;
        bottom = dprHeight - GROUND_Y_OFFSET;
    } else if (view === 'target') {
        const scale = Math.min(dprWidth, dprHeight) / 5.5 * zoom;
        const halfW = Math.max(dprWidth / 2, TGT_W * scale / 2);
        const height = Math.max(dprHeight, TGT_H * scale);
        left = dprWidth / 2 - halfW;
        right = dprWidth / 2 + halfW;
        top = dprHeight * 0.75 - height;
        bottom = dprHeight * 0.75;
    }

    // 콘텐츠가 화면보다 작으면 이동하지 않고, 큰 경우에는 현재 중심에서
    // 좌우·상하로 같은 거리만큼 움직이도록 대칭 범위를 사용한다.
    let panRangeX = Math.max(0, (right - left - dprWidth) / 2);
    let panRangeY = Math.max(0, (bottom - top - dprHeight) / 2);

    // 측면도·평면도는 기본 배율에서 축 전체가 화면 안에 들어오므로
    // 기존 계산값이 0이 되어 화살 주변으로 수동 이동할 수 없었다.
    // 두 도면에 화면 크기 기반의 여유 범위를 주어 발사점·화살·탄착 주변을
    // 손가락으로 직접 찾아볼 수 있게 한다.
    if (view === 'side' || view === 'top') {
        const manualPanPadding = Math.max(dprWidth, dprHeight) * 0.75;
        panRangeX = Math.max(panRangeX, manualPanPadding);
        panRangeY = Math.max(panRangeY, manualPanPadding);
    }

    // 정면도는 확대 시 세로축 0m 기준선도 캔버스 하단까지 내려 볼 수 있어야 한다.
    // 기존 대칭 범위는 유지하되, 0m가 하단을 지나 약간 더 내려갈 수 있도록
    // 아래 방향(maxY)만 확장한다. 다른 도면의 패닝 범위에는 영향을 주지 않는다.
    let maxPanY = panRangeY;
    if (view === 'front' && zoom > 1) {
        const zeroMeterY = dprHeight - GROUND_Y_OFFSET - ((0 - MIN_WORLD_Y) * frontPanScale);
        const panToCanvasBottom = dprHeight - zeroMeterY;
        maxPanY = Math.max(panRangeY, panToCanvasBottom + 24);
    }
    return { minX: -panRangeX, maxX: panRangeX, minY: -panRangeY, maxY: maxPanY };
}

function clampPan(view = currentView) {
    // 측면도·평면도는 수동 스크롤로 화살 주변을 자유롭게 탐색할 수 있도록
    // 확대·축소나 매 프레임 렌더링 때 패닝 위치를 되돌리지 않는다.
    if (view === 'side' || view === 'top' || backgroundImages[view]) return;
    const bounds = getPanBounds(view);
    const pan = viewPans[view];
    if (!pan) return;
    pan.x = Math.max(bounds.minX, Math.min(bounds.maxX, pan.x));
    pan.y = Math.max(bounds.minY, Math.min(bounds.maxY, pan.y));
}

function setViewPan(x, y, view = currentView) {
    if (!viewPans[view]) return;
    if (!isFlying) followFinalImpact = false;
    const bounds = getPanBounds(view);
    viewPans[view].x = Math.max(bounds.minX, Math.min(bounds.maxX, Number(x) || 0));
    viewPans[view].y = Math.max(bounds.minY, Math.min(bounds.maxY, Number(y) || 0));
    try { localStorage.setItem(`arrow_sim_pan_${view}`, JSON.stringify(viewPans[view])); } catch (e) { /* 저장 불가 환경 */ }
    if (typeof saveScreenSettingsSnapshot === 'function') saveScreenSettingsSnapshot();
    if (typeof drawScene === 'function') drawScene();
    if (view === 'top' && typeof syncTopSatelliteMapToPlane === 'function') syncTopSatelliteMapToPlane();
}

// 배경과 시뮬레이션 결과를 한 몸으로 이동할 때 사용하는 무제한 패닝.
// 배경 정렬 후 캔버스를 직접 드래그하면 그리드·과녁·궤적·화살도 같은 변위로 이동해야 하므로
// 일반 도면 패닝의 경계 clamp를 적용하지 않는다.
function setViewPanUnbounded(x, y, view = currentView) {
    if (!viewPans[view]) return;
    if (!isFlying) followFinalImpact = false;
    const nextX = Number(x);
    const nextY = Number(y);
    if (Number.isFinite(nextX)) viewPans[view].x = nextX;
    if (Number.isFinite(nextY)) viewPans[view].y = nextY;
    try { localStorage.setItem(`arrow_sim_pan_${view}`, JSON.stringify(viewPans[view])); } catch (e) { /* 저장 불가 환경 */ }
    if (typeof saveScreenSettingsSnapshot === 'function') saveScreenSettingsSnapshot();
    if (typeof drawScene === 'function') drawScene();
    if (view === 'top' && typeof syncTopSatelliteMapToPlane === 'function') syncTopSatelliteMapToPlane();
}

function loadViewPans() {
    Object.keys(viewPans).forEach(view => {
        try {
            const raw = localStorage.getItem(`arrow_sim_pan_${view}`);
            const saved = raw ? JSON.parse(raw) : null;
            if (saved && Number.isFinite(Number(saved.x)) && Number.isFinite(Number(saved.y))) {
                viewPans[view].x = Number(saved.x);
                viewPans[view].y = Number(saved.y);
            }
        } catch (e) { /* 기본 위치 사용 */ }
    });
}

// [통일된 월드 공간 스케일 세팅]
const MIN_WORLD_Y = -20;   // 세로축 시작값 -20m
const MAX_WORLD_X = 200;   // 측면/평면 세로축 최대 전진 거리 200m
const MAX_WORLD_Y = 50;    // 정면/측면 세로축 최대 높이 50m
const MAX_WORLD_Z = 20;    // 정면/평면 가로축 좌우 범위 (±20m)
const DEFAULT_TARGET_DISTANCE = 145;
const TARGET_DISTANCE_MIN = 1;
const TARGET_DISTANCE_MAX = 200;
const GROUND_TRANSITION_START_RATIO = 120 / 145;
const GROUND_TRANSITION_END_RATIO = 130 / 145;

// 국궁 표준 과녁 물리 제원 및 수직 투영 보정
const TGT_W = 2.0;         // 가로 2m
const TGT_H = 2.667;       // 실제 사선 세로 길이 2.667m
const RECOMMEND_TARGET_LOCAL_Z = 0;
const RECOMMEND_TARGET_LOCAL_Y = 1.333;
const TGT_D = 0.5;         // 두께 0.5m
const TGT_TILT = 15 * Math.PI / 180; // 뒤로 15도 기울어짐 (라디안)
const TGT_PROJ_H = TGT_H * Math.cos(TGT_TILT); // 정면/측면에서 보이는 수직 투영 높이 = 정확히 2.58m

// 사진·결과 잠금에서 사용하는 현재 도면의 기준 픽셀 배율.
// 화면 크기와 현재 도면 확대값이 함께 바뀌어도 배경을 같은 기준으로 재계산한다.
function getViewSceneScale(view = currentView) {
    if (!dprWidth || !dprHeight) return 1;
    const availableW = Math.max(1, dprWidth - ORIGIN_X_OFFSET - 10);
    const availableH = Math.max(1, dprHeight - GROUND_Y_OFFSET - 10);
    if (view === 'side') return Math.min(availableW / MAX_WORLD_X, availableH / (MAX_WORLD_Y - MIN_WORLD_Y)) * getViewZoom(view, 'x');
    if (view === 'top') return Math.min((dprHeight - 40) / MAX_WORLD_X, (dprWidth - 20) / (MAX_WORLD_Z * 2)) * getViewZoom(view, 'x');
    if (view === 'front') return Math.min((dprWidth - ORIGIN_X_OFFSET - 20) / (MAX_WORLD_Z * 2), availableH / (MAX_WORLD_Y - MIN_WORLD_Y)) * getViewZoom(view, 'x');
    return Math.min(dprWidth, dprHeight) / 5.5 * getViewZoom(view, 'x');
}

// 모든 도면의 원점과 1m 배율. 배경과 결과가 이 프레임을 함께 사용한다.
function getViewSceneFrame(view = currentView) {
    const scale = getViewSceneScale(view);
    if (view === 'top') return { x: dprWidth / 2, y: dprHeight - 25, scale };
    if (view === 'target') return { x: dprWidth / 2, y: dprHeight * 0.75, scale };
    const x = view === 'side' ? ORIGIN_X_OFFSET
        : ORIGIN_X_OFFSET + (dprWidth - ORIGIN_X_OFFSET - 20) / 2;
    return { x, y: dprHeight - GROUND_Y_OFFSET + MIN_WORLD_Y * scale, scale };
}

function getViewWorldPoint(view, x, y, z) {
    if (view === 'top') return { x: z, y: -x };
    if (view === 'target') return { x: z, y: -(y - getDynamicTargetGeometry().height) };
    return { x: view === 'side' ? x : z, y: -y };
}

function projectWorldToView(view, x, y, z, includePan = false) {
    return BackgroundTransform.apply(BackgroundTransform.frameMatrix(getViewSceneFrame(view),
        includePan ? getViewPan(view) : { x: 0, y: 0 }), getViewWorldPoint(view, x, y, z));
}

function getProjectedTargetHeight() {
    const target = getDynamicTargetGeometry();
    const pitch = Math.atan2(target.height - readNumericInput('launchHeight', 1.5), target.baseX);
    return Math.min(TGT_H, TGT_H * Math.cos(pitch + TGT_TILT));
}

// 정면/과녁도는 깊이가 투영되어 사대·과녁이 겹칠 수 있으므로 과녁 2점도 제공한다.
function getViewAlignmentPoints(view = currentView, mode = null) {
    if (!dprWidth || !dprHeight) return null;
    mode = mode || backgroundStates[view]?.alignmentMode || ((view === 'target' || view === 'front') ? 'target-board' : 'range');
    const target = getDynamicTargetGeometry();
    const board = mode === 'target-board' && (view === 'front' || view === 'target');
    const first = board ? projectWorldToView(view, target.baseX, target.height, 0)
        : projectWorldToView(view, 0, 0, getArcherPositionZ());
    const second = board ? projectWorldToView(view, target.baseX, target.height + getProjectedTargetHeight(), 0)
        : projectWorldToView(view, target.baseX, target.height, 0);
    return { archer: first, target: second, labels: board ? ['과녁 바닥 중앙', '과녁 상단 중앙'] : ['사대 지면 기준점', '과녁 바닥 중앙'] };
}

function getBackgroundRenderAnchor(view = currentView) {
    if (view === 'target' || view === 'front') {
        const target = getDynamicTargetGeometry();
        return projectWorldToView(view, target.baseX, target.height + getProjectedTargetHeight() / 2, 0);
    }
    return { x: dprWidth / 2, y: dprHeight / 2 };
}

// 기존 프로필은 현재 보이는 배치에서 한 번만 도면 좌표로 이관한다.
function ensureBackgroundRegistration(view = currentView) {
    const state = backgroundStates[view];
    const image = backgroundImages[view];
    if (!state || !image?.complete || !image.naturalWidth || !dprWidth || !dprHeight) return null;
    if (BackgroundTransform.valid(state.registration?.matrix)) return state.registration;
    const frame = getViewSceneFrame(view);
    const anchor = getBackgroundRenderAnchor(view);
    const isDefault = DEFAULT_BACKGROUND_ASSETS[view] === state.dataUrl;
    const fit = Math.max(dprWidth / image.naturalWidth, dprHeight / image.naturalHeight);
    let scale = fit * Math.max(0.05, Number(state.scale) || 1);
    let center = { x: anchor.x + (Number(state.offsetX) || 0), y: anchor.y + (Number(state.offsetY) || 0) };
    const legacy = state.lockReference;
    if (legacy && view !== 'side' && view !== 'top' && Number(legacy.sceneScale) > 0 && Number(legacy.renderedScale) > 0) {
        const ratio = frame.scale / Number(legacy.sceneScale);
        scale = Number(legacy.renderedScale) * ratio;
        center = { x: anchor.x + (Number(legacy.lockedSceneX) || 0) * frame.scale,
            y: anchor.y + (Number(legacy.lockedSceneY) || 0) * frame.scale };
    } else if (!isDefault) {
        const contain = Math.min(dprWidth / image.naturalWidth, dprHeight / image.naturalHeight);
        scale = contain * Math.max(0.05, Number(state.scale) || 1) * getViewZoom(view, 'x');
        if (view === 'side' || view === 'top') {
            const ratio = getViewZoom(view, 'x') / Math.max(0.05, Number(state.alignmentZoom) || 1);
            center = { x: frame.x + (center.x - frame.x) * ratio, y: frame.y + (center.y - frame.y) * ratio };
        }
    }
    const screenMatrix = BackgroundTransform.fitAtCenter(image.naturalWidth, image.naturalHeight,
        center, scale, (Number(state.rotation) || 0) * Math.PI / 180);
    const matrix = BackgroundTransform.multiply(BackgroundTransform.inverse(BackgroundTransform.frameMatrix(frame)), screenMatrix);
    state.registration = { version: 1, matrix, imagePoints: null, mode: state.alignmentMode || 'range' };
    state.lockReference = null;
    state.alignmentReference = null;
    return state.registration;
}

function getBackgroundRenderTransform(view = currentView, includePan = false) {
    const registration = ensureBackgroundRegistration(view);
    if (!registration) return null;
    return BackgroundTransform.multiply(BackgroundTransform.frameMatrix(getViewSceneFrame(view),
        includePan ? getViewPan(view) : { x: 0, y: 0 }), registration.matrix);
}

function captureBackgroundLockReference(view = currentView) {
    const registration = ensureBackgroundRegistration(view);
    return registration ? { coordinateMode: 'scene-matrix-v1', matrix: [...registration.matrix] } : null;
}

// 배경만 미세 조정할 때 현재 픽셀 변위를 도면 1m 좌표로 바꿔 등록 행렬에 누적한다.
function applyBackgroundChanges(view, changes) {
    const state = backgroundStates[view];
    if (!state || state.locked) return false;
    const registration = ensureBackgroundRegistration(view);
    if (registration) {
        const image = backgroundImages[view];
        const imagePivot = registration.imagePoints?.[0] || { x: image.naturalWidth / 2, y: image.naturalHeight / 2 };
        const pivot = BackgroundTransform.apply(registration.matrix, imagePivot);
        const nextScale = changes.scale === undefined ? state.scale : changes.scale;
        const nextRotation = changes.rotation === undefined ? state.rotation : changes.rotation;
        const nextX = changes.offsetX === undefined ? state.offsetX : changes.offsetX;
        const nextY = changes.offsetY === undefined ? state.offsetY : changes.offsetY;
        const currentScale = getViewSceneScale(view);
        registration.matrix = BackgroundTransform.edit(registration.matrix, pivot,
            Number(nextScale) / Math.max(0.000001, Number(state.scale) || 1),
            (Number(nextRotation) - Number(state.rotation || 0)) * Math.PI / 180,
            { x: (Number(nextX) - Number(state.offsetX || 0)) / currentScale,
              y: (Number(nextY) - Number(state.offsetY || 0)) / currentScale });
    }
    Object.assign(state, changes);
    return true;
}

function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * window.devicePixelRatio;
    canvas.height = rect.height * window.devicePixelRatio;
    ctx.resetTransform();
    ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
    dprWidth = rect.width;
    dprHeight = rect.height;
    if (typeof refreshLockedBackgroundReferences === 'function') refreshLockedBackgroundReferences();
    drawScene();
}
window.addEventListener('resize', resizeCanvas);
window.addEventListener('load', () => {
    loadViewPans();
    loadViewZooms();
    resizeCanvas();
});

let isFlying = false;
let isPaused = false;
let followFinalImpact = false;
let animationFrameId = null;
let trajectory = [];

const FOLLOW_ARROW_VIEW_IDS = Object.freeze({
    target: 'followArrowTarget',
    side: 'followArrowSide',
    top: 'followArrowTop',
    front: 'followArrowFront'
});

function isArrowFollowEnabled(view = currentView) {
    const viewCheckbox = document.getElementById(FOLLOW_ARROW_VIEW_IDS[view]);
    if (viewCheckbox) return viewCheckbox.checked;
    const legacyCheckbox = document.getElementById('followArrow');
    return legacyCheckbox ? legacyCheckbox.checked : true;
}

let arrowState = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, pitch: 0, yaw: 0 };

let flightMetrics = {
    maxDistance: 0,
    maxHeight: 0,
    maxHeightDistanceX: 0,
    sideDeviation: 0,
    flightTime: 0,
    impactVelocity: 0,
    impactEnergy: 0,
    impactPitch: 0,
    impactYaw: 0
};

let targetHitMetrics = {
    isHit: false,
    localZ: 0,         
    localY: 0          
};
let automaticLosCache = { key: '', point: null };

let spectatorLampBlinkTimer = null;
let spectatorLampBlinkOn = false;
let spectatorLampBlinkStep = 0;

function resetSpectatorLamp() {
    if (spectatorLampBlinkTimer !== null) {
        clearInterval(spectatorLampBlinkTimer);
        spectatorLampBlinkTimer = null;
    }
    spectatorLampBlinkOn = false;
    spectatorLampBlinkStep = 0;
}

function startSpectatorLampBlink() {
    resetSpectatorLamp();
    spectatorLampBlinkOn = true;
    spectatorLampBlinkStep = 0;
    if (typeof drawScene === 'function') drawScene();
    // 설정한 전체 시간 동안 켜짐→꺼짐을 지정 횟수만큼 반복한 뒤 꺼진 상태로 끝낸다.
    const durationInput = Number(document.getElementById('spectatorLightDuration')?.value);
    const totalDuration = Math.max(0.1, Math.min(10, Number.isFinite(durationInput) ? durationInput : 1.1));
    const countInput = Number(document.getElementById('spectatorLightBlinkCount')?.value);
    const blinkCount = Math.max(1, Math.min(10, Math.round(Number.isFinite(countInput) ? countInput : 3)));
    const totalSteps = blinkCount * 2;
    const blinkInterval = Math.max(16, (totalDuration * 1000) / totalSteps);
    spectatorLampBlinkTimer = setInterval(() => {
        spectatorLampBlinkOn = !spectatorLampBlinkOn;
        spectatorLampBlinkStep += 1;
        if (typeof drawScene === 'function') drawScene();
        if (spectatorLampBlinkStep >= totalSteps) {
            clearInterval(spectatorLampBlinkTimer);
            spectatorLampBlinkTimer = null;
            spectatorLampBlinkOn = false;
            if (typeof drawScene === 'function') drawScene();
        }
    }, blinkInterval);
}

let hasReachedTargetX = false;
let hasReachedTargetY = false;
let hasIntersectedTargetPlane = false; 

const ORIGIN_X_OFFSET = 35; 
const GROUND_Y_OFFSET = 30; 

function getTargetDistance() {
    const input = parseFloat(document.getElementById('targetDistance')?.value);
    if (!Number.isFinite(input)) return DEFAULT_TARGET_DISTANCE;
    return Math.max(TARGET_DISTANCE_MIN, Math.min(TARGET_DISTANCE_MAX, input));
}

// 궁사 위치 입력값은 사대 중앙 기준의 좌우 위치(Z축)다.
// 사대에서 좌우로 이동하면 과녁 중심까지의 실제 수평거리가 아주 조금 달라진다.
function getArcherPositionZ() {
    const input = parseFloat(document.getElementById('launchZ')?.value);
    if (!Number.isFinite(input)) return 0;
    return Math.max(-10, Math.min(10, input));
}

// 평면도 배경사진 2점 정렬에서 사용할 사대·과녁의 기준 좌표다.
// 반환 좌표는 캔버스 패닝을 적용하기 전의 도면 좌표이며, UI에서 현재 pan을 더해 사용한다.
function getTopViewAlignmentPoints() { return getViewAlignmentPoints('top', 'range'); }
function getSideViewAlignmentPoints() { return getViewAlignmentPoints('side', 'range'); }

function getFlightDistance(worldX) {
    const x = Math.max(0, Number(worldX) || 0);
    const z = Number(arrowState.z) || 0;
    const archerZ = getArcherPositionZ();
    return Math.sqrt((x ** 2) + ((z - archerZ) ** 2));
}

// 과녁 고도차를 '과녁 바닥'의 높이로 취급
function getDynamicTargetGeometry() {
    const targetHInput = parseFloat(document.getElementById('targetHeight').value);
    const targetH = isNaN(targetHInput) ? 0 : targetHInput;
    const targetDistance = getTargetDistance();
    const safeTargetH = Math.min(targetH, targetDistance - 0.1);
    const targetBaseX = Math.sqrt(Math.pow(targetDistance, 2) - Math.pow(safeTargetH, 2));
    return { baseX: targetBaseX, height: safeTargetH };
}

// 측면도에 그린 지면 높이와 비행 물리의 기준을 일치시킨다.
// 기본 145m 거리 기준 비율로 직선 상승 구간과 과녁 바닥 연결 구간을 조정한다.
function getGroundHeightAt(worldX, targetGroundHeight = getDynamicTargetGeometry().height) {
    const x = Math.max(0, Number(worldX) || 0);
    const targetDistance = getDynamicTargetGeometry().baseX;
    const transitionStart = targetDistance * GROUND_TRANSITION_START_RATIO;
    const transitionEnd = targetDistance * GROUND_TRANSITION_END_RATIO;
    const transitionStartHeight = targetGroundHeight * (GROUND_TRANSITION_START_RATIO / GROUND_TRANSITION_END_RATIO);
    if (x <= transitionStart) return transitionStart > 0 ? transitionStartHeight * (x / transitionStart) : 0;
    if (x <= transitionEnd) {
        const ratio = (x - transitionStart) / Math.max(transitionEnd - transitionStart, 0.001);
        return transitionStartHeight + (targetGroundHeight - transitionStartHeight) * ratio;
    }
    return targetGroundHeight;
}

// 현재 화살·환경 설정과 같은 항력/양력 모델로 과녁 중심을 통과하는
// 초기탄속을 수치적으로 찾는다. 결과는 추천값으로만 표시한다.
function calculateRecommendedVelocity() {
    const angle = readNumericInput('angle', 0) * Math.PI / 180;
    const yaw = readNumericInput('yawAngle', 0) * Math.PI / 180;
    const launchH = readNumericInput('launchHeight', 1.5);
    const launchZ = getArcherPositionZ();
    const cd = readNumericInput('dragCoeff', 0);
    const cl = readNumericInput('liftCoeff', 0);
    const diameter = readNumericInput('diameter', 5.5) / 1000;
    const mass = readNumericInput('weight', 25) / 1000;
    const rho = readNumericInput('airDensity', 1.225);
    const windX = readNumericInput('windX', 0);
    const windZ = readNumericInput('windY', 0);
    const target = getDynamicTargetGeometry();
    const targetCenterY = target.height + RECOMMEND_TARGET_LOCAL_Y * Math.cos(TGT_TILT);
    const area = Math.PI * Math.pow(diameter / 2, 2);
    const dt = 0.01;

    const targetHeightAtVelocity = velocity => {
        let x = 0, y = launchH, z = launchZ;
        let vx = velocity * Math.cos(angle) * Math.cos(yaw);
        let vy = velocity * Math.sin(angle);
        let vz = velocity * Math.cos(angle) * Math.sin(yaw);
        let previous = { x, y, z };
        for (let step = 0; step < 18000; step += 1) {
            const relVx = vx - windX;
            const relVy = vy;
            const relVz = vz - windZ;
            const relSpeed = Math.sqrt(relVx ** 2 + relVy ** 2 + relVz ** 2) || 0.001;
            const flowPitch = Math.atan2(relVy, Math.sqrt(relVx ** 2 + relVz ** 2));
            const flowYaw = Math.atan2(relVz, relVx);
            const pitch = Math.atan2(vy, Math.sqrt(vx ** 2 + vz ** 2));
            const attack = pitch - flowPitch;
            const effectiveArea = area * 2.5;
            const dynamicLift = 2 * Math.sin(attack) * Math.cos(attack);
            const drag = 0.5 * rho * relSpeed ** 2 * cd * effectiveArea;
            const lift = 0.5 * rho * relSpeed ** 2 * (cl + dynamicLift) * effectiveArea;
            const ax = (-drag * Math.cos(flowPitch) * Math.cos(flowYaw) - lift * Math.sin(flowPitch) * Math.cos(flowYaw)) / mass;
            const ay = -9.81 + (-drag * Math.sin(flowPitch) + lift * Math.cos(flowPitch)) / mass;
            const az = (-drag * Math.cos(flowPitch) * Math.sin(flowYaw) - lift * Math.sin(flowPitch) * Math.sin(flowYaw)) / mass;
            previous = { x, y, z };
            vx += ax * dt; vy += ay * dt; vz += az * dt;
            x += vx * dt; y += vy * dt; z += vz * dt;
            const prevPlane = Math.cos(TGT_TILT) * (previous.x - target.baseX) - Math.sin(TGT_TILT) * (previous.y - target.height);
            const nextPlane = Math.cos(TGT_TILT) * (x - target.baseX) - Math.sin(TGT_TILT) * (y - target.height);
            if (prevPlane <= 0 && nextPlane >= 0) {
                const fraction = Math.abs(prevPlane) / Math.max(Math.abs(prevPlane) + Math.abs(nextPlane), 1e-9);
                return previous.y + (y - previous.y) * fraction;
            }
            if (x > target.baseX + 20 || y < -30 || !Number.isFinite(y)) break;
        }
        return null;
    };

    let best = null;
    let bestError = Infinity;
    for (let i = 0; i <= 70; i += 1) {
        const velocity = 10 + (150 - 10) * i / 70;
        const height = targetHeightAtVelocity(velocity);
        if (height === null) continue;
        const error = Math.abs(height - targetCenterY);
        if (error < bestError) { best = velocity; bestError = error; }
    }
    if (!Number.isFinite(best)) return null;
    let low = Math.max(10, best - 3);
    let high = Math.min(150, best + 3);
    for (let i = 0; i < 18; i += 1) {
        const left = low + (high - low) / 3;
        const right = high - (high - low) / 3;
        const leftHeight = targetHeightAtVelocity(left);
        const rightHeight = targetHeightAtVelocity(right);
        const leftError = leftHeight === null ? Infinity : Math.abs(leftHeight - targetCenterY);
        const rightError = rightHeight === null ? Infinity : Math.abs(rightHeight - targetCenterY);
        if (leftError <= rightError) high = right; else low = left;
    }
    const velocity = (low + high) / 2;
    const height = targetHeightAtVelocity(velocity);
    return Number.isFinite(height) ? { velocity, heightError: height - targetCenterY } : null;
}

// 현재 초기속도를 고정하고 발시고각을 바꾸어 과녁 중심 높이를 통과하는
// 낮은 각도 해를 찾는다. 추천값은 자동 적용하지 않고 UI에서 선택 적용한다.
function calculateRecommendedLaunchAngle() {
    if (typeof getPersonalAimReference === 'function' && getPersonalAimReference()) {
        const point = calculateAutomaticLosAimPoint();
        return point ? { angle: point.direction.pitch, heightError: (point.direction.impact.y - RECOMMEND_TARGET_LOCAL_Y) * Math.cos(TGT_TILT), velocity: point.direction.velocity } : null;
    }
    const velocity = readNumericInput('velocity', 60.3);
    const yaw = readNumericInput('yawAngle', 0) * Math.PI / 180;
    const launchH = readNumericInput('launchHeight', 1.5);
    const cd = readNumericInput('dragCoeff', 0);
    const cl = readNumericInput('liftCoeff', 0);
    const diameter = readNumericInput('diameter', 5.5) / 1000;
    const mass = readNumericInput('weight', 25) / 1000;
    const rho = readNumericInput('airDensity', 1.225);
    const windX = readNumericInput('windX', 0);
    const windZ = readNumericInput('windY', 0);
    const target = getDynamicTargetGeometry();
    const targetCenterY = target.height + RECOMMEND_TARGET_LOCAL_Y * Math.cos(TGT_TILT);
    const area = Math.PI * Math.pow(diameter / 2, 2);
    const dt = 0.01;

    const heightAtAngle = angleDeg => {
        const angle = angleDeg * Math.PI / 180;
        let x = 0, y = launchH, z = getArcherPositionZ();
        let vx = velocity * Math.cos(angle) * Math.cos(yaw);
        let vy = velocity * Math.sin(angle);
        let vz = velocity * Math.cos(angle) * Math.sin(yaw);
        let previous = { x, y, z };
        for (let step = 0; step < 18000; step += 1) {
            const relVx = vx - windX;
            const relVy = vy;
            const relVz = vz - windZ;
            const relSpeed = Math.sqrt(relVx ** 2 + relVy ** 2 + relVz ** 2) || 0.001;
            const flowPitch = Math.atan2(relVy, Math.sqrt(relVx ** 2 + relVz ** 2));
            const flowYaw = Math.atan2(relVz, relVx);
            const pitch = Math.atan2(vy, Math.sqrt(vx ** 2 + vz ** 2));
            const attack = pitch - flowPitch;
            const effectiveArea = area * 2.5;
            const dynamicLift = 2 * Math.sin(attack) * Math.cos(attack);
            const drag = 0.5 * rho * relSpeed ** 2 * cd * effectiveArea;
            const lift = 0.5 * rho * relSpeed ** 2 * (cl + dynamicLift) * effectiveArea;
            const ax = (-drag * Math.cos(flowPitch) * Math.cos(flowYaw) - lift * Math.sin(flowPitch) * Math.cos(flowYaw)) / mass;
            const ay = -9.81 + (-drag * Math.sin(flowPitch) + lift * Math.cos(flowPitch)) / mass;
            const az = (-drag * Math.cos(flowPitch) * Math.sin(flowYaw) - lift * Math.sin(flowPitch) * Math.sin(flowYaw)) / mass;
            previous = { x, y, z };
            vx += ax * dt; vy += ay * dt; vz += az * dt;
            x += vx * dt; y += vy * dt; z += vz * dt;
            const prevPlane = Math.cos(TGT_TILT) * (previous.x - target.baseX) - Math.sin(TGT_TILT) * (previous.y - target.height);
            const nextPlane = Math.cos(TGT_TILT) * (x - target.baseX) - Math.sin(TGT_TILT) * (y - target.height);
            if (prevPlane <= 0 && nextPlane >= 0) {
                const fraction = Math.abs(prevPlane) / Math.max(Math.abs(prevPlane) + Math.abs(nextPlane), 1e-9);
                return previous.y + (y - previous.y) * fraction;
            }
            if (x > target.baseX + 20 || y < -30 || !Number.isFinite(y)) break;
        }
        return null;
    };

    const minAngle = 0;
    const maxAngle = 45;
    const step = 0.25;
    let previousAngle = minAngle;
    let previousError = null;
    let best = null;
    for (let angle = minAngle; angle <= maxAngle + 1e-9; angle += step) {
        const height = heightAtAngle(angle);
        if (height === null) continue;
        const error = height - targetCenterY;
        if (!best || Math.abs(error) < Math.abs(best.error)) best = { angle, error };
        if (previousError !== null && previousError <= 0 && error >= 0) {
            let low = previousAngle;
            let high = angle;
            for (let i = 0; i < 18; i += 1) {
                const middle = (low + high) / 2;
                const middleHeight = heightAtAngle(middle);
                if (middleHeight === null || middleHeight - targetCenterY > 0) high = middle;
                else low = middle;
            }
            const recommendedAngle = (low + high) / 2;
            const finalHeight = heightAtAngle(recommendedAngle);
            return Number.isFinite(finalHeight)
                ? { angle: recommendedAngle, heightError: finalHeight - targetCenterY, velocity }
                : null;
        }
        previousAngle = angle;
        previousError = error;
    }
    if (!best) return null;
    return { angle: best.angle, heightError: best.error, velocity };
}

function simulateLateralAtTarget(velocity, yawDeg) {
    const angle = readNumericInput('angle', 0) * Math.PI / 180;
    const yaw = yawDeg * Math.PI / 180;
    const launchH = readNumericInput('launchHeight', 1.5);
    const launchZ = getArcherPositionZ();
    const cd = readNumericInput('dragCoeff', 0);
    const cl = readNumericInput('liftCoeff', 0);
    const diameter = readNumericInput('diameter', 5.5) / 1000;
    const mass = readNumericInput('weight', 25) / 1000;
    const rho = readNumericInput('airDensity', 1.225);
    const windX = readNumericInput('windX', 0);
    const windZ = readNumericInput('windY', 0);
    const target = getDynamicTargetGeometry();
    const area = Math.PI * Math.pow(diameter / 2, 2);
    const dt = 0.01;
    let x = 0, y = launchH, z = launchZ;
    let vx = velocity * Math.cos(angle) * Math.cos(yaw);
    let vy = velocity * Math.sin(angle);
    let vz = velocity * Math.cos(angle) * Math.sin(yaw);
    let previous = { x, y, z };
    for (let step = 0; step < 18000; step += 1) {
        const relVx = vx - windX, relVy = vy, relVz = vz - windZ;
        const relSpeed = Math.sqrt(relVx ** 2 + relVy ** 2 + relVz ** 2) || 0.001;
        const flowPitch = Math.atan2(relVy, Math.sqrt(relVx ** 2 + relVz ** 2));
        const flowYaw = Math.atan2(relVz, relVx);
        const pitch = Math.atan2(vy, Math.sqrt(vx ** 2 + vz ** 2));
        const attack = pitch - flowPitch;
        const effectiveArea = area * 2.5;
        const dynamicLift = 2 * Math.sin(attack) * Math.cos(attack);
        const drag = 0.5 * rho * relSpeed ** 2 * cd * effectiveArea;
        const lift = 0.5 * rho * relSpeed ** 2 * (cl + dynamicLift) * effectiveArea;
        const ax = (-drag * Math.cos(flowPitch) * Math.cos(flowYaw) - lift * Math.sin(flowPitch) * Math.cos(flowYaw)) / mass;
        const ay = -9.81 + (-drag * Math.sin(flowPitch) + lift * Math.cos(flowPitch)) / mass;
        const az = (-drag * Math.cos(flowPitch) * Math.sin(flowYaw) - lift * Math.sin(flowPitch) * Math.sin(flowYaw)) / mass;
        previous = { x, y, z };
        vx += ax * dt; vy += ay * dt; vz += az * dt;
        x += vx * dt; y += vy * dt; z += vz * dt;
        const prevPlane = Math.cos(TGT_TILT) * (previous.x - target.baseX) - Math.sin(TGT_TILT) * (previous.y - target.height);
        const nextPlane = Math.cos(TGT_TILT) * (x - target.baseX) - Math.sin(TGT_TILT) * (y - target.height);
        if (prevPlane <= 0 && nextPlane >= 0) {
            const fraction = Math.abs(prevPlane) / Math.max(Math.abs(prevPlane) + Math.abs(nextPlane), 1e-9);
            return previous.z + (z - previous.z) * fraction;
        }
        if (x > target.baseX + 20 || y < -30 || !Number.isFinite(z)) break;
    }
    return null;
}

function calculateRecommendedYawCorrection() {
    if (typeof getPersonalAimReference === 'function' && getPersonalAimReference()) {
        const point = calculateAutomaticLosAimPoint();
        if (!point) return null;
        const currentYaw = readNumericInput('yawAngle', 0);
        const current = AimReference.simulate(getAimEnvironment(), point.direction.velocity, readNumericInput('angle', 0), currentYaw);
        return { yaw: point.direction.yaw, correction: point.direction.yaw - currentYaw, currentDeviation: current?.z ?? null, correctedDeviation: point.direction.impact.z, velocity: point.direction.velocity };
    }
    const velocityRecommendation = calculateRecommendedVelocity();
    const velocity = velocityRecommendation?.velocity || readNumericInput('velocity', 60.3);
    const currentYaw = readNumericInput('yawAngle', 0);
    const evaluate = yaw => {
        const lateral = simulateLateralAtTarget(velocity, yaw);
        return lateral === null ? Infinity : Math.abs(lateral - RECOMMEND_TARGET_LOCAL_Z);
    };
    let low = -12;
    let high = 12;
    for (let i = 0; i < 30; i += 1) {
        const left = low + (high - low) / 3;
        const right = high - (high - low) / 3;
        if (evaluate(left) <= evaluate(right)) high = right; else low = left;
    }
    const recommendedYaw = (low + high) / 2;
    const currentLateral = simulateLateralAtTarget(velocity, currentYaw);
    const correctedLateral = simulateLateralAtTarget(velocity, recommendedYaw);
    const currentDeviation = currentLateral === null ? null : currentLateral - RECOMMEND_TARGET_LOCAL_Z;
    const correctedDeviation = correctedLateral === null ? null : correctedLateral - RECOMMEND_TARGET_LOCAL_Z;
    if (!Number.isFinite(recommendedYaw) || currentDeviation === null || correctedDeviation === null) return null;
    return { yaw: recommendedYaw, correction: recommendedYaw - currentYaw, currentDeviation, correctedDeviation, velocity };
}

function updateRecommendationUI() {
    const value = document.getElementById('recommendedVelocity');
    const help = document.getElementById('recommendedVelocityHelp');
    const angleInput = document.getElementById('angle');
    const velocityOption = value?.closest('.recommendation-option');
    const angleNumber = Number.parseFloat(angleInput?.value);
    const hasLaunchAngle = String(angleInput?.value ?? '').trim() !== '' && Number.isFinite(angleNumber);
    const velocityRecommendationAcknowledged = window.velocityRecommendationAcknowledged === true;
    if (velocityOption) {
        const hidden = !hasLaunchAngle || window.velocityRecommendationRequested !== true || velocityRecommendationAcknowledged;
        velocityOption.hidden = hidden;
        velocityOption.setAttribute('aria-hidden', String(hidden));
    }
    const angleValue = document.getElementById('recommendedLaunchAngle');
    const angleHelp = document.getElementById('recommendedLaunchAngleHelp');
    if (!value) return;
    const recommendation = calculateRecommendedVelocity();
    const angleRecommendation = typeof calculateRecommendedLaunchAngle === 'function'
        ? calculateRecommendedLaunchAngle() : null;
    if (!angleRecommendation) {
        if (angleValue) angleValue.textContent = '계산할 수 없음';
        if (angleHelp) angleHelp.textContent = '현재 초기속도로 과녁면에 도달하기 어렵습니다.';
    } else {
        if (angleValue) angleValue.textContent = `${angleRecommendation.angle.toFixed(2)}°`;
        if (angleHelp) angleHelp.textContent = `현재 초기속도 ${angleRecommendation.velocity.toFixed(2)}m/s 기준 · 높이 오차 ${Math.abs(angleRecommendation.heightError).toFixed(2)}m`;
    }
    if (!recommendation) {
        value.textContent = '계산할 수 없음';
        if (help) help.textContent = '현재 설정으로 과녁면에 도달하지 못합니다. 각도·환경값을 확인하세요.';
    } else {
        value.textContent = `${recommendation.velocity.toFixed(2)} m/s`;
        if (help) help.textContent = `과녁 중심 높이 기준 오차 ${Math.abs(recommendation.heightError).toFixed(2)}m · 추천값은 자동 적용되지 않습니다.`;
    }
    const lateralValue = document.getElementById('recommendedYawCorrection');
    const lateralHelp = document.getElementById('recommendedLateralDeviation');
    const yawRecommendation = calculateRecommendedYawCorrection();
    if (!yawRecommendation) {
        if (lateralValue) lateralValue.textContent = '좌우 보정각 계산할 수 없음';
        if (lateralHelp) lateralHelp.textContent = '현재 설정으로 좌우 탄착 위치를 계산할 수 없습니다.';
    } else {
        if (lateralValue) lateralValue.textContent = `추천 앞뒤 각도 ${yawRecommendation.yaw.toFixed(2)}° (보정 ${yawRecommendation.correction >= 0 ? '+' : ''}${yawRecommendation.correction.toFixed(2)}°)`;
        if (lateralHelp) lateralHelp.textContent = `${yawRecommendation.currentDeviation === null ? '현재 입력은 과녁면 미도달' : `현재 편차 ${yawRecommendation.currentDeviation >= 0 ? '+' : ''}${yawRecommendation.currentDeviation.toFixed(2)}m`} → 보정 후 ${yawRecommendation.correctedDeviation >= 0 ? '+' : ''}${yawRecommendation.correctedDeviation.toFixed(2)}m`;
    }
}

// 표보기 조준선과 화살의 초기 진행 방향을 일치시킨다.
// 표보기 선은 시선 높이에서 과녁의 겨냥점으로 향하지만, 화살은 발시 높이에서
// 출발하므로 같은 직선 방향(고각·편각)을 속도 벡터에 적용한다.
function getLaunchDirectionFromLos() {
    const useLos = document.getElementById('useLos')?.checked === true;
    const autoLos = document.getElementById('autoLos')?.checked === true;
    // 수동 모드에서는 사용자가 입력한 발시고각·앞뒤 각도를 유지한다.
    if (!useLos || !autoLos) return null;
    const losY = parseFloat(document.getElementById('losTargetY')?.value);
    const losZ = parseFloat(document.getElementById('losTargetZ')?.value);
    if (!Number.isFinite(losY) || !Number.isFinite(losZ)) return null;
    const target = getDynamicTargetGeometry();
    const sightHInput = parseFloat(document.getElementById('sightHeight')?.value);
    const sightH = Number.isFinite(sightHInput)
        ? sightHInput
        : readNumericInput('launchHeight', 1.5);
    const archerZ = getArcherPositionZ();
    return {
        pitch: Math.atan2((target.height + losY) - sightH, target.baseX),
        yaw: Math.atan2(losZ - archerZ, target.baseX)
    };
}

function fireArrow() {
    if (isFlying) cancelAnimationFrame(animationFrameId);
    followFinalImpact = false;
    resetSpectatorLamp();
    isPaused = false;
    try {
       if (typeof saveSettings === 'function') saveSettings();
     } catch (e) {
       console.warn("시크릿 모드이므로 자동 저장을 건너뜁니다.");
     }

    const v0 = readNumericInput('velocity', 50);
    const angleDeg = readNumericInput('angle', 0);
    const yawDeg = readNumericInput('yawAngle', 0);
    const launchH = readNumericInput('launchHeight', 1.5);
    const launchZ = getArcherPositionZ();
    
    // 표보기 조준선은 사수가 바라보는 기준선이고, 화살의 실제 발사 방향은
    // 별도의 발시 고각·앞뒤 각도 입력값으로 결정한다.
    // 자동 표보기의 중심선 고각을 발사 고각으로 사용하면 화살이 중력 때문에
    // 과녁 전에 떨어질 수 있으므로 두 기준을 절대 합치지 않는다.
    const pitchRad = (angleDeg * Math.PI) / 180;
    const yawRad = (yawDeg * Math.PI) / 180;

    arrowState.x = 0;
    arrowState.y = launchH; 
    arrowState.z = launchZ;
    
    arrowState.vx = v0 * Math.cos(pitchRad) * Math.cos(yawRad);
    arrowState.vy = v0 * Math.sin(pitchRad);
    arrowState.vz = v0 * Math.cos(pitchRad) * Math.sin(yawRad);
    
    arrowState.pitch = pitchRad; 
    arrowState.yaw = yawRad;

    flightMetrics = { maxDistance: 0, maxHeight: launchH, maxHeightDistanceX: 0, sideDeviation: 0, flightTime: 0, impactVelocity: v0, impactEnergy: 0, impactPitch: pitchRad, impactYaw: yawRad };
    targetHitMetrics = { isHit: false, localZ: 0, localY: 0 };
    hasReachedTargetX = false;
    hasReachedTargetY = false;
    hasIntersectedTargetPlane = false;
    
    updateResultUI();
    trajectory = [{ x: arrowState.x, y: arrowState.y, z: arrowState.z }];
    isFlying = true;
    updateFireButtonState();
    animate();
}

function updateFireButtonState() {
    const button = document.getElementById('draggableFireBtn');
    if (!button) return;
    if (isPaused) {
        button.textContent = '▶';
        button.setAttribute('aria-label', '비행 재생');
    } else if (isFlying) {
        button.textContent = '⏸';
        button.setAttribute('aria-label', '비행 일시정지');
    } else {
        button.textContent = '발시';
        button.setAttribute('aria-label', '화살 발시');
    }
}

function toggleFlightPause() {
    if (isPaused) {
        isPaused = false;
        isFlying = true;
        updateFireButtonState();
        // 재생 버튼을 한 번만 눌러도 다음 프레임부터 자동으로 계속 진행한다.
        animationFrameId = requestAnimationFrame(animate);
        return;
    }
    if (isFlying) {
        isPaused = true;
        cancelAnimationFrame(animationFrameId);
        updateFireButtonState();
        return;
    }
    fireArrow();
}

function animate() {
    if (!isFlying || isPaused) return;

    const cd = readNumericInput('dragCoeff', 0);
    const cl = readNumericInput('liftCoeff', 0);
    const d = readNumericInput('diameter', 5.5) / 1000; 
    const m = readNumericInput('weight', 25) / 1000;    
    const rho = readNumericInput('airDensity', 1.225);
    const windX = readNumericInput('windX', 0); 
    const windZ = readNumericInput('windY', 0); 

    const g = 9.81; const dt = 0.016; const area = Math.PI * Math.pow(d / 2, 2); 
    const tgtGeo = getDynamicTargetGeometry();
    const targetBaseX = tgtGeo.baseX; const targetH = tgtGeo.height;   

    const relVx = arrowState.vx - windX; const relVy = arrowState.vy; const relVz = arrowState.vz - windZ;
    const vRel = Math.sqrt(relVx * relVx + relVy * relVy + relVz * relVz) || 0.001;

    const flowPitch = Math.atan2(relVy, Math.sqrt(relVx * relVx + relVz * relVz));
    const flowYaw = Math.atan2(relVz, relVx);
    const attackAngle = arrowState.pitch - flowPitch;

    const effectiveArea = area * 2.5; 
    const dynamicLiftCoeff = 2.0 * Math.sin(attackAngle) * Math.cos(attackAngle);
    const dragF = 0.5 * rho * vRel * vRel * cd * effectiveArea;
    const liftF = 0.5 * rho * vRel * vRel * (cl + dynamicLiftCoeff) * effectiveArea;

    const dragAx = (-dragF * Math.cos(flowPitch) * Math.cos(flowYaw)) / m;
    const dragAy = (-dragF * Math.sin(flowPitch)) / m;
    const dragAz = (-dragF * Math.cos(flowPitch) * Math.sin(flowYaw)) / m;
    const liftAx = (-liftF * Math.sin(flowPitch) * Math.cos(flowYaw)) / m;
    const liftAy = (liftF * Math.cos(flowPitch)) / m;
    const liftAz = (-liftF * Math.sin(flowPitch) * Math.sin(flowYaw)) / m;

    const ax = dragAx + liftAx; const ay = -g + dragAy + liftAy; const az = dragAz + liftAz;
    const prevX = arrowState.x; const prevY = arrowState.y; const prevZ = arrowState.z;

    arrowState.vx += ax * dt; arrowState.vy += ay * dt; arrowState.vz += az * dt;
    arrowState.x += arrowState.vx * dt; arrowState.y += arrowState.vy * dt; arrowState.z += arrowState.vz * dt;

    arrowState.pitch = Math.atan2(arrowState.vy, Math.sqrt(arrowState.vx * arrowState.vx + arrowState.vz * arrowState.vz));
    arrowState.yaw = Math.atan2(arrowState.vz, arrowState.vx);
    if (!hasReachedTargetX) { flightMetrics.flightTime += dt; }
    if (arrowState.y > flightMetrics.maxHeight) {
        flightMetrics.maxHeight = arrowState.y;
        flightMetrics.maxHeightDistanceX = arrowState.x;
    }

    const nx = Math.cos(TGT_TILT); const ny = -Math.sin(TGT_TILT);
    const distPrev = nx * (prevX - targetBaseX) + ny * (prevY - targetH);
    const distCurr = nx * (arrowState.x - targetBaseX) + ny * (arrowState.y - targetH);

    if (!hasIntersectedTargetPlane && distPrev * distCurr <= 0 && prevX < arrowState.x) {
        hasIntersectedTargetPlane = true;
        const s = Math.abs(distPrev) / (Math.abs(distPrev) + Math.abs(distCurr));
        const interY = prevY + (arrowState.y - prevY) * s;
        const interZ = prevZ + (arrowState.z - prevZ) * s;
        const centerWorldY = targetH + (TGT_H / 2) * Math.cos(TGT_TILT);

        targetHitMetrics.localZ = interZ;
        targetHitMetrics.localY = (interY - centerWorldY) / Math.cos(TGT_TILT);

        // 한 프레임 사이에서 과녁면을 통과하지 않도록 실제 교차 지점에 화살을 고정한다.
        arrowState.x = prevX + (arrowState.x - prevX) * s;
        arrowState.y = interY;
        arrowState.z = interZ;
        arrowState.pitch = Math.atan2(arrowState.vy, Math.sqrt(arrowState.vx ** 2 + arrowState.vz ** 2));
        arrowState.yaw = Math.atan2(arrowState.vz, arrowState.vx);
        flightMetrics.flightTime -= dt * (1 - s);
        flightMetrics.maxDistance = getFlightDistance(arrowState.x);
        flightMetrics.sideDeviation = arrowState.z;
        flightMetrics.impactPitch = arrowState.pitch;
        flightMetrics.impactYaw = arrowState.yaw;
        const impactVelocity = Math.sqrt(arrowState.vx ** 2 + arrowState.vy ** 2 + arrowState.vz ** 2);
        flightMetrics.impactVelocity = impactVelocity;
        flightMetrics.impactEnergy = 0.5 * m * impactVelocity ** 2;

    if (Math.abs(targetHitMetrics.localZ) <= TGT_W / 2 && Math.abs(targetHitMetrics.localY) <= TGT_H / 2) {
    targetHitMetrics.isHit = true;
    startSpectatorLampBlink();
    
    // 🎯 관중 시 진동 알림 기능 주입
    const useVibrateCheck = document.getElementById('useVibrate');
    if (useVibrateCheck && useVibrateCheck.checked) {
        if ('vibrate' in navigator) {
            // 패턴 진동: 200ms 진동 -> 100ms 휴식 -> 200ms 진동
            navigator.vibrate([200, 000, 000]);
        }
    }
    } else {
        targetHitMetrics.isHit = false;
    }

        // 관중(HIT)이면 과녁면에서 정지한다. 불중(MISS)은 과녁을 통과해
        // 지면 프로파일과 충돌할 때까지 계속 비행한다.
        if (targetHitMetrics.isHit) isFlying = false;
    }

    if (!hasReachedTargetX && arrowState.x >= targetBaseX) { hasReachedTargetX = true; }

    // 관중이 아닌 경우의 종료 기준: 수평 0m가 아니라 새 지면 프로파일과의 충돌.
    const groundPrev = getGroundHeightAt(prevX, targetH);
    const groundCurr = getGroundHeightAt(arrowState.x, targetH);
    if (!hasReachedTargetY && !targetHitMetrics.isHit &&
        prevY >= groundPrev && arrowState.y <= groundCurr && arrowState.vy <= 0) {
        const groundDelta = (prevY - groundPrev) - (arrowState.y - groundCurr);
        const t = Math.abs(groundDelta) > 0.0001 ? (prevY - groundPrev) / groundDelta : 1;
        const impactT = Math.max(0, Math.min(1, t));
        arrowState.x = prevX + (arrowState.x - prevX) * impactT;
        arrowState.z = prevZ + (arrowState.z - prevZ) * impactT;
        arrowState.y = getGroundHeightAt(arrowState.x, targetH);
        hasReachedTargetY = true;
        flightMetrics.maxDistance = getFlightDistance(arrowState.x);
        flightMetrics.sideDeviation = arrowState.z;
        const vFinal = Math.sqrt(arrowState.vx * arrowState.vx + arrowState.vy * arrowState.vy + arrowState.vz * arrowState.vz);
        flightMetrics.impactVelocity = vFinal;
        flightMetrics.impactEnergy = 0.5 * m * vFinal * vFinal;
        flightMetrics.impactPitch = arrowState.pitch;
        flightMetrics.impactYaw = arrowState.yaw;
        isFlying = false;
    }

    if (!hasReachedTargetY && !targetHitMetrics.isHit) {
        flightMetrics.maxDistance = getFlightDistance(arrowState.x); flightMetrics.sideDeviation = arrowState.z;
        const vCurrent = Math.sqrt(arrowState.vx * arrowState.vx + arrowState.vy * arrowState.vy + arrowState.vz * arrowState.vz);
        flightMetrics.impactVelocity = vCurrent; flightMetrics.impactEnergy = 0.5 * m * vCurrent * vCurrent;
        flightMetrics.impactPitch = arrowState.pitch;
        flightMetrics.impactYaw = arrowState.yaw;
    }

    updateResultUI();
    if (arrowState.x > MAX_WORLD_X || arrowState.x < -10) { isFlying = false; }
    if (!isFlying) {
        isPaused = false;
        // 화살 따라가기 사용 시 마지막 탄착점이 화면 중앙에 남도록
        // 종료 뒤에도 최종 위치 추적 상태를 한 번 더 유지한다.
        followFinalImpact = true;
        updateFireButtonState();
    }

    // 과녁 교차·지면 보정까지 끝난 최종 화살 위치를 궤적의 마지막 점으로 기록한다.
    // 이 시점에 기록해야 화면의 화살과 파란 궤적선 끝점이 어긋나지 않는다.
    trajectory.push({ x: arrowState.x, y: arrowState.y, z: arrowState.z });

    drawScene();
    if (isFlying && !isPaused) { animationFrameId = requestAnimationFrame(animate); }
}

function updateResultUI() {
    const resDist = document.getElementById('resMaxDist'); const resHeight = document.getElementById('resMaxHeight');
    const resMaxHeightDistanceX = document.getElementById('resMaxHeightDistanceX'); const resTime = document.getElementById('resFlightTime');
    const resVel = document.getElementById('resImpactVel'); const resEnergy = document.getElementById('resImpactEnergy');
    if (resDist) resDist.innerText = flightMetrics.maxDistance.toFixed(2) + " m";
    if (resHeight) resHeight.innerText = flightMetrics.maxHeight.toFixed(2) + " m";
    if (resMaxHeightDistanceX) resMaxHeightDistanceX.innerText = flightMetrics.maxHeightDistanceX.toFixed(2) + " m";
    if (resTime) resTime.innerText = flightMetrics.flightTime.toFixed(2) + " s";
    if (resVel) resVel.innerText = flightMetrics.impactVelocity.toFixed(2) + " m/s";
    if (resEnergy) resEnergy.innerText = flightMetrics.impactEnergy.toFixed(2) + " J";
    const resPitch = document.getElementById('resImpactPitch');
    const resYaw = document.getElementById('resImpactYaw');
    if (resPitch) resPitch.innerText = (flightMetrics.impactPitch * 180 / Math.PI).toFixed(2) + " °";
    if (resYaw) resYaw.innerText = (flightMetrics.impactYaw * 180 / Math.PI).toFixed(2) + " °";
}

function updateLosAngleDisplay(pitchRad, yawRad) {
    const pitchDisplay = document.getElementById('losPitchDisplay');
    const yawDisplay = document.getElementById('losYawDisplay');
    if (pitchDisplay) pitchDisplay.textContent = `${(pitchRad * 180 / Math.PI).toFixed(2)}°`;
    if (yawDisplay) yawDisplay.textContent = `${(yawRad * 180 / Math.PI).toFixed(2)}°`;
}

function getAimEnvironment() {
    const target = getDynamicTargetGeometry();
    const launchHeight = readNumericInput('launchHeight', 1.7);
    return {
        baseX: target.baseX, targetHeight: target.height,
        launchHeight, launchZ: getArcherPositionZ(), sightHeight: readNumericInput('sightHeight', launchHeight),
        dragCoeff: readNumericInput('dragCoeff', 0.35), liftCoeff: readNumericInput('liftCoeff', 0.03),
        diameter: readNumericInput('diameter', 8.5) / 1000, mass: readNumericInput('weight', 26.25) / 1000,
        airDensity: readNumericInput('airDensity', 1.225), windX: readNumericInput('windX', 0), windZ: readNumericInput('windY', 0)
    };
}

function calculateAutomaticLosAimPoint() {
    const reference = typeof getPersonalAimReference === 'function' ? getPersonalAimReference() : null;
    if (!reference || typeof AimReference === 'undefined') return null;
    // 눈높이·기준 객체·모든 현재 물리 입력을 포함한다. 계산 도중 DOM을 변경하지 않는다.
    const environment = getAimEnvironment();
    const velocity = Number.parseFloat(document.getElementById('velocity')?.value);
    const key = JSON.stringify([reference, environment, velocity]);
    if (automaticLosCache.key === key) return automaticLosCache.point;
    const point = AimReference.correctedAim(reference, environment, velocity);
    automaticLosCache = { key, point };
    return point;
}

function drawTopWindIndicator(scenePanX = 0, scenePanY = 0, automaticAimPoint = null, autoLos = false, losTargetYValue = null, losTargetZValue = null) {
    const windForward = readNumericInput('windX', 0);
    const windRight = readNumericInput('windY', 0);
    const speed = Math.hypot(windForward, windRight);
    if (!Number.isFinite(speed) || speed < 0.05) return;

    // 자동 조준점이 과녁 밖으로 나간 거리(과녁 테두리에서 가장 가까운 거리)를 계산한다.
    // 과녁 실제 크기: 가로 2m, 세로 2.667m.
    // 계산 시뮬레이션 결과가 null이어도 화면에 표시되는 조준점으로 경고해야 한다.
    // 자동 조준점의 세로값은 과녁 바닥 기준이므로 과녁 중심 기준으로 변환한다.
    const calculatedAimZ = Number(automaticAimPoint?.predictedLocalZ);
    const calculatedAimY = Number(automaticAimPoint?.predictedLocalY);
    const displayedAimZ = Number(losTargetZValue);
    const displayedAimY = Number(losTargetYValue) - TGT_H / 2;
    const aimZ = Number.isFinite(displayedAimZ) ? displayedAimZ : calculatedAimZ;
    const aimY = Number.isFinite(displayedAimY) ? displayedAimY : calculatedAimY;
    const outsideZ = Number.isFinite(aimZ) ? Math.max(0, Math.abs(aimZ) - TGT_W / 2) : 0;
    const outsideY = Number.isFinite(aimY) ? Math.max(0, Math.abs(aimY) - TGT_H / 2) : 0;
    const outsideDistance = Math.hypot(outsideZ, outsideY);
    const warningLevel = autoLos && Number.isFinite(aimZ) && Number.isFinite(aimY)
        ? (outsideDistance <= 0 ? 0 : outsideDistance <= 1 ? 1 : 2)
        : 0;
    const color = warningLevel === 2 ? '#d92d20' : warningLevel === 1 ? '#d88700' : '#1e69b4';
    const statusText = warningLevel === 2 ? '경고' : warningLevel === 1 ? '주의' : '';

    // 평면도 화면 좌표: 과녁 방향(종풍)은 위쪽, 우측 횡풍은 오른쪽이다.
    // 화살표는 바람이 실제로 불어가는 방향을 가리킨다.
    const angle = Math.atan2(-windForward, windRight);
    const panelW = 150;
    const panelH = 52;
    const panelX = dprWidth - panelW - 12 - scenePanX;
    const panelY = 12 - scenePanY;
    const centerX = panelX + 30;
    const centerY = panelY + 26;
    const arrowLength = 17;
    const tipX = centerX + Math.cos(angle) * arrowLength;
    const tipY = centerY + Math.sin(angle) * arrowLength;
    const tailX = centerX - Math.cos(angle) * arrowLength;
    const tailY = centerY - Math.sin(angle) * arrowLength;

    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(panelX, panelY, panelW, panelH, 10);
    else ctx.rect(panelX, panelY, panelW, panelH);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tailX, tailY);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    const head = 7;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX - Math.cos(angle - Math.PI / 6) * head, tipY - Math.sin(angle - Math.PI / 6) * head);
    ctx.lineTo(tipX - Math.cos(angle + Math.PI / 6) * head, tipY - Math.sin(angle + Math.PI / 6) * head);
    ctx.closePath();
    ctx.fill();

    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`바람 ${speed.toFixed(1)}m/s${statusText ? ` · ${statusText}` : ''}`, panelX + 52, panelY + 26);
    ctx.restore();
}

function drawScene() {
    if (dprWidth === 0 || dprHeight === 0) return;
    ctx.clearRect(0, 0, dprWidth, dprHeight);
    
    const tgtGeo = getDynamicTargetGeometry();
    const targetBaseX = tgtGeo.baseX; const safeTargetH = tgtGeo.height;
    const availW = dprWidth - ORIGIN_X_OFFSET - 10; const availH = dprHeight - GROUND_Y_OFFSET - 10;

    // 화살 따라가기는 현재 도면의 설정만 사용한다. 과녁도도 선택하면
    // 다른 도면과 동일하게 추적하며, 선택하지 않은 도면은 고정된 화면을 유지한다.
    const shouldFollowArrow = isArrowFollowEnabled(currentView)
        && (isFlying || followFinalImpact);
    const hasAlignedBackground = Boolean(backgroundImages[currentView])
        || (currentView === 'top' && isTopSatelliteMapEnabled());
    if (shouldFollowArrow && !hasAlignedBackground) {
        const followZoom = Math.max(getViewZoom(currentView, 'x'), 2.5);
        viewZooms[currentView].x = followZoom;
        viewZooms[currentView].y = followZoom;
        updateZoomLabels();
    }

    // 각 뷰의 두 축에서 1m가 같은 픽셀 길이가 되도록 공통 기본 축척을 사용한다.
    // 화면에 모든 범위를 한 번에 담을 수 없는 경우에는 패닝으로 나머지 영역을 볼 수 있다.
    const sideBaseScale = Math.min(availW / MAX_WORLD_X, availH / (MAX_WORLD_Y - MIN_WORLD_Y));
    const scaleX = sideBaseScale * getViewZoom('side', 'x');
    const scaleY = sideBaseScale * getViewZoom('side', 'x');
    const topBaseScale = Math.min((dprHeight - 40) / MAX_WORLD_X, (dprWidth - 20) / (MAX_WORLD_Z * 2));
		const topScaleForward = topBaseScale * getViewZoom('top', 'x'); 
    const topScaleSide = topBaseScale * getViewZoom('top', 'x');
    const frontBaseScale = Math.min((dprWidth - ORIGIN_X_OFFSET - 20) / (MAX_WORLD_Z * 2), availH / (MAX_WORLD_Y - MIN_WORLD_Y));
    // 정면도 계산 결과와 실사 배경이 항상 같은 확대·축소 배율을 사용한다.
    const frontSceneZoom = getViewZoom('front', 'x');
    const frontScaleZ = frontBaseScale * frontSceneZoom; 
    const frontScaleY = frontBaseScale * frontSceneZoom;
const targetViewScaleX = getTargetViewScale('x');
const targetViewScaleY = getTargetViewScale('y');
// 📐 [1단계 수식 주입 완료] 고도에 따른 동적 세로 계산식
const launchH = readNumericInput('launchHeight', 1.5);
const hDist = targetBaseX;
const losPitchRad = Math.atan2(safeTargetH - launchH, hDist); 
const dynamicTgtProjH = TGT_H * Math.cos(losPitchRad + TGT_TILT);
const finalProjH = isNaN(dynamicTgtProjH) ? TGT_PROJ_H : Math.min(TGT_H, dynamicTgtProjH);
window.currentDynamicTgtProjH = finalProjH;

// 사수가 좌우로 이동하면 과녁을 비스듬히 보게 되므로 가로 투영 폭이 달라진다.
const archerZ = getArcherPositionZ();
const losYawRad = Math.atan2(archerZ, targetBaseX);
const dynamicTgtProjW = TGT_W * Math.cos(losYawRad);
const finalProjW = Number.isFinite(dynamicTgtProjW) ? Math.min(TGT_W, dynamicTgtProjW) : TGT_W;
window.currentDynamicTgtProjW = finalProjW;

// 표보기 조준점까지 사수가 실제로 바라보는 고각·편각.
// 시선 높이가 비어 있거나 유효하지 않으면 발시 높이를 기준으로 한다.
const autoLos = document.getElementById('autoLos')?.checked === true;
const losTargetYElement = document.getElementById('losTargetY');
const losTargetZElement = document.getElementById('losTargetZ');
const losTargetYInput = parseFloat(losTargetYElement?.value);
const losTargetZInput = parseFloat(losTargetZElement?.value);
const automaticAimPoint = autoLos ? calculateAutomaticLosAimPoint() : null;
// 자동은 실제 오조준점만 표시한다. 관중 내부 해를 발시 입력에 자동 적용하지 않는다.
const losTargetY = autoLos && automaticAimPoint ? automaticAimPoint.y : (Number.isFinite(losTargetYInput) ? losTargetYInput : RECOMMEND_TARGET_LOCAL_Y);
const losTargetZ = autoLos && automaticAimPoint ? automaticAimPoint.z : (Number.isFinite(losTargetZInput) ? losTargetZInput : 0);
if (autoLos && automaticAimPoint) {
    if (losTargetYElement) losTargetYElement.value = losTargetY.toFixed(3);
    if (losTargetZElement) losTargetZElement.value = losTargetZ.toFixed(3);
}
if (typeof updateAimReferenceStatus === 'function') updateAimReferenceStatus(automaticAimPoint);
const canShowLos = !autoLos || Boolean(automaticAimPoint);
const sightH = readNumericInput('sightHeight', launchH);
const losWorldX = targetBaseX + losTargetY * Math.sin(TGT_TILT);
const losWorldY = safeTargetH + losTargetY * Math.cos(TGT_TILT);
const horizontalLosDistance = Math.hypot(losWorldX, losTargetZ - archerZ);
const sightPitchRad = Math.atan2(losWorldY - sightH, horizontalLosDistance);
const sightYawRad = Math.atan2(losTargetZ - archerZ, losWorldX);
if (canShowLos) updateLosAngleDisplay(sightPitchRad, sightYawRad);
else {
    if (document.getElementById('losPitchDisplay')) document.getElementById('losPitchDisplay').textContent = '-';
    if (document.getElementById('losYawDisplay')) document.getElementById('losYawDisplay').textContent = '-';
}
let targetAimScreenPoint = null;

    
function toScreen(pX, pY, pZ) { return projectWorldToView(currentView, pX, pY, pZ); }

// 발시 중에는 화살을 화면 중앙 부근에 부드럽게 유지한다.
if (shouldFollowArrow) {
  const arrowScreen = toScreen(arrowState.x, arrowState.y, arrowState.z);
  const currentPan = viewPans[currentView];
  const desiredPanX = (dprWidth * 0.5) - arrowScreen.x;
  const desiredPanY = (dprHeight * 0.5) - arrowScreen.y;
  // 배경이 축 범위를 넘어도 화살을 따라 카메라가 계속 이동해야 한다.
  // 추적 중에는 경계 clamp를 적용하지 않고 부드럽게 목표 위치로 수렴시킨다.
  const followEase = isFlying ? 0.34 : 1;
  currentPan.x += (desiredPanX - currentPan.x) * followEase;
  currentPan.y += (desiredPanY - currentPan.y) * followEase;
  if (!isFlying) {
    try { localStorage.setItem(`arrow_sim_pan_${currentView}`, JSON.stringify(currentPan)); } catch (e) { /* 저장 불가 환경 */ }
  }
}
if (!shouldFollowArrow) clampPan(currentView);

    // 배경사진도 아래의 동일한 scene pan을 통과시킨다. 배경을 별도 화면
    // 레이어처럼 그리면 발시 중 화살 추적 pan과 분리되어 사진이 따로
    // 움직이는 것처럼 보일 수 있으므로, 계산 결과와 반드시 같은 값을 쓴다.
    const pan = getViewPan(currentView);
    const scenePanX = Number.isFinite(Number(pan?.x)) ? Number(pan.x) : 0;
    const scenePanY = Number.isFinite(Number(pan?.y)) ? Number(pan.y) : 0;
    ctx.save();
    ctx.translate(scenePanX, scenePanY);

// 기본 그림/사진은 같은 이미지→도면→화면 행렬로 렌더링한다.
// 위에서 적용한 scenePan은 한 번만 포함되며 잠금은 행렬을 변경하지 않는다.
const viewBackground = getViewBackground(currentView);
const satelliteActive = currentView === 'top' && isTopSatelliteMapEnabled() && Boolean(topSatelliteMapState.map);
if (!satelliteActive && viewBackground?.image?.complete && viewBackground.visible !== false) {
    const matrix = getBackgroundRenderTransform(currentView);
    if (matrix) {
        ctx.save();
        ctx.globalAlpha = Math.max(0.05, Math.min(1, Number(viewBackground.opacity) || 0.55));
        ctx.imageSmoothingEnabled = true;
        ctx.transform(...matrix);
        ctx.drawImage(viewBackground.image, 0, 0);
        ctx.restore();
    }
}

// 눈금 숫자와 기준축 표시: 흰색 보조 그리드는 그리지 않는다.
ctx.strokeStyle = '#e5e5ea'; 
ctx.lineWidth = 1; 
ctx.font = '9px -apple-system, sans-serif';
ctx.fillStyle = '#8e8e93';

// 1. 측면도 (Side View) 격자 렌더링
 if (currentView === 'side') {
  let lastSideXLabel = -Infinity;
  let lastSideYLabel = -Infinity;
  for (let xMeters = 0; xMeters <= MAX_WORLD_X; xMeters += 20) {
    let scrX = ORIGIN_X_OFFSET + (xMeters * scaleX);
    // v5.50: 보조 격자선은 숨기고 눈금 숫자만 표시한다.
    if (scrX - lastSideXLabel >= 36) {
      ctx.textAlign = 'center'; ctx.fillText(xMeters + 'm', scrX, dprHeight - GROUND_Y_OFFSET + 12);
      lastSideXLabel = scrX;
    }
  }
  for (let yMeters = MIN_WORLD_Y; yMeters <= MAX_WORLD_Y; yMeters += 10) {
    let scrY = dprHeight - GROUND_Y_OFFSET - ((yMeters - MIN_WORLD_Y) * scaleY);
    // v5.50: 보조 격자선은 숨기고 눈금 숫자만 표시한다.
    if (Math.abs(scrY - lastSideYLabel) >= 16) {
      ctx.textAlign = 'right'; ctx.fillText(yMeters + 'm', ORIGIN_X_OFFSET - 5, scrY + 3);
      lastSideYLabel = scrY;
    }
  }
  // 메인 기선축
  ctx.strokeStyle = '#1d1d1f'; ctx.lineWidth = 2;
  const sideGroundY = dprHeight - GROUND_Y_OFFSET - ((0 - MIN_WORLD_Y) * scaleY);
  // 확대·패닝으로 축의 끝점이 화면 밖으로 이동해도, 현재 보이는 축 범위까지 계속 연결한다.
  ctx.save();
  ctx.beginPath();
  ctx.rect(ORIGIN_X_OFFSET, dprHeight - GROUND_Y_OFFSET - ((MAX_WORLD_Y - MIN_WORLD_Y) * scaleY), MAX_WORLD_X * scaleX, (MAX_WORLD_Y - MIN_WORLD_Y) * scaleY);
  ctx.clip();
  ctx.beginPath(); ctx.moveTo(-pan.x, sideGroundY); ctx.lineTo(dprWidth - pan.x, sideGroundY); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(ORIGIN_X_OFFSET, -pan.y); ctx.lineTo(ORIGIN_X_OFFSET, dprHeight - pan.y); ctx.stroke();
  ctx.restore();

  // 측면 지면: 과녁 거리 비율에 맞춰 직선 상승 후 과녁 바닥 높이로 이어진다.
  const targetDistance = Math.max(0.1, targetBaseX);
  const groundStartX = targetDistance * GROUND_TRANSITION_START_RATIO;
  const groundEndX = targetDistance * GROUND_TRANSITION_END_RATIO;
  const groundStartY = safeTargetH * (GROUND_TRANSITION_START_RATIO / GROUND_TRANSITION_END_RATIO);
  const ground0 = toScreen(0, 0, 0);
  const groundStart = toScreen(groundStartX, groundStartY, 0);
  const groundTarget = toScreen(groundEndX, safeTargetH, 0);
  const groundEnd = toScreen(MAX_WORLD_X, safeTargetH, 0);
  ctx.save();
  ctx.strokeStyle = '#6b7f3a'; ctx.lineWidth = 1.5; ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(ground0.x, ground0.y);
  ctx.lineTo(groundStart.x, groundStart.y);
  ctx.lineTo(groundTarget.x, groundTarget.y);
  ctx.lineTo(groundEnd.x, groundEnd.y);
  ctx.stroke();
  ctx.restore();

// 2. 조감도 (Top View) 격자 렌더링
} else if (currentView === 'top') {
  let lastTopXLabel = -Infinity;
  let lastTopZLabel = -Infinity;
  for (let xMeters = 0; xMeters <= MAX_WORLD_X; xMeters += 20) {
    let scrY = dprHeight - 25 - (xMeters * topScaleForward);
    // v5.50: 보조 격자선은 숨기고 눈금 숫자만 표시한다.
    if (Math.abs(scrY - lastTopXLabel) >= 16) {
      ctx.textAlign = 'left'; ctx.fillText(xMeters + 'm', 8, scrY - 4);
      lastTopXLabel = scrY;
    }
  }
  for (let zMeters = -MAX_WORLD_Z; zMeters <= MAX_WORLD_Z; zMeters += 5) {
    let scrX = (dprWidth / 2) + (zMeters * topScaleSide);
    // v5.50: 보조 격자선은 숨기고 눈금 숫자만 표시한다.
    if (scrX - lastTopZLabel >= 36) {
      ctx.textAlign = 'center'; ctx.fillText(zMeters === 0 ? '중앙(0m)' : zMeters + 'm', scrX, dprHeight - 8);
      lastTopZLabel = scrX;
    }
  }
  // 사대 중앙 분리 기준축선
  ctx.strokeStyle = '#86868b'; ctx.lineWidth = 1.5; 
  ctx.beginPath(); ctx.moveTo(dprWidth / 2, -pan.y); ctx.lineTo(dprWidth / 2, dprHeight - pan.y); ctx.stroke();

  // 평면도: 과녁 바닥 위치를 알려주는 보조선
  const targetGroundLeft = toScreen(targetBaseX, safeTargetH, -MAX_WORLD_Z);
  const targetGroundRight = toScreen(targetBaseX, safeTargetH, MAX_WORLD_Z);
  ctx.save();
  ctx.strokeStyle = '#8e8e93'; ctx.lineWidth = 1; ctx.setLineDash([7, 5]);
  ctx.beginPath(); ctx.moveTo(targetGroundLeft.x, targetGroundLeft.y); ctx.lineTo(targetGroundRight.x, targetGroundRight.y); ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

// 3. 정면도 (Front View) 격자 렌더링
} else if (currentView === 'front') {
  const centerX = ORIGIN_X_OFFSET + (dprWidth - ORIGIN_X_OFFSET - 20) / 2;
  let lastFrontZLabel = -Infinity;
  let lastFrontYLabel = -Infinity;
  for (let zMeters = -MAX_WORLD_Z; zMeters <= MAX_WORLD_Z; zMeters += 5) {
    let scrX = centerX + (zMeters * frontScaleZ);
    // v5.50: 보조 격자선은 숨기고 눈금 숫자만 표시한다.
    if (scrX - lastFrontZLabel >= 36) {
      ctx.textAlign = 'center'; ctx.fillText(zMeters === 0 ? '0m' : zMeters + 'm', scrX, dprHeight - GROUND_Y_OFFSET + 12);
      lastFrontZLabel = scrX;
    }
  }
  for (let yMeters = MIN_WORLD_Y; yMeters <= MAX_WORLD_Y; yMeters += 5) {
    let scrY = dprHeight - GROUND_Y_OFFSET - ((yMeters - MIN_WORLD_Y) * frontScaleY);
    // v5.50: 보조 격자선은 숨기고 눈금 숫자만 표시한다.
    if (Math.abs(scrY - lastFrontYLabel) >= 16) {
      ctx.textAlign = 'right'; ctx.fillText(yMeters + 'm', ORIGIN_X_OFFSET - 5, scrY + 3);
      lastFrontYLabel = scrY;
    }
  }
  // 지면 및 좌측 기준 기선
  ctx.strokeStyle = '#1d1d1f'; ctx.lineWidth = 2;
  const frontGroundY = dprHeight - GROUND_Y_OFFSET - ((0 - MIN_WORLD_Y) * frontScaleY);
  // 정면도도 동일하게 확대·패닝된 현재 화면 구간까지 축선을 연장한다.
  ctx.save();
  ctx.beginPath();
  ctx.rect(centerX - MAX_WORLD_Z * frontScaleZ, dprHeight - GROUND_Y_OFFSET - ((MAX_WORLD_Y - MIN_WORLD_Y) * frontScaleY), MAX_WORLD_Z * 2 * frontScaleZ, (MAX_WORLD_Y - MIN_WORLD_Y) * frontScaleY);
  ctx.clip();
  ctx.beginPath(); ctx.moveTo(-pan.x, frontGroundY); ctx.lineTo(dprWidth - pan.x, frontGroundY); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(ORIGIN_X_OFFSET, -pan.y); ctx.lineTo(ORIGIN_X_OFFSET, dprHeight - pan.y); ctx.stroke();
  ctx.restore();
  // 정가운데 수직 기준선
  ctx.strokeStyle = '#86868b'; ctx.lineWidth = 1.2; 
  ctx.beginPath(); ctx.moveTo(centerX, -pan.y); ctx.lineTo(centerX, dprHeight - pan.y); ctx.stroke();

  // 정면도: 과녁 바닥 높이를 기준으로 한 지면선
  const frontGroundLeft = toScreen(0, safeTargetH, -MAX_WORLD_Z);
  const frontGroundRight = toScreen(0, safeTargetH, MAX_WORLD_Z);
  ctx.save();
  ctx.strokeStyle = '#6b7f3a'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(frontGroundLeft.x, frontGroundLeft.y); ctx.lineTo(frontGroundRight.x, frontGroundRight.y); ctx.stroke();
  ctx.restore();

// 4. 과녁 확대도 (Target View) 정밀 격자 렌더링
} else if (currentView === 'target') {
  const tBottomY = dprHeight * 0.75;
  // 색상 전이 현상 방지를 위해 격자선 컬러 명시적 재할당 및 두께 미세화
  ctx.strokeStyle = '#e5e5ea'; 
  ctx.lineWidth = 0.8; 
  
  const targetZMin = Math.floor(((0 - dprWidth / 2 - pan.x) / targetViewScaleX) / 0.5) * 0.5;
  const targetZMax = Math.ceil(((dprWidth - dprWidth / 2 - pan.x) / targetViewScaleX) / 0.5) * 0.5;
  const targetYMin = Math.floor(((tBottomY + pan.y - dprHeight) / targetViewScaleY) / 0.5) * 0.5;
  const targetYMax = Math.ceil(((tBottomY + pan.y) / targetViewScaleY) / 0.5) * 0.5;
  for (let lz = targetZMin; lz <= targetZMax; lz += 0.5) {
    let scrX = (dprWidth / 2) + (lz * targetViewScaleX);
    // v5.50: 보조 격자선은 숨기고 눈금 숫자만 표시한다.
    ctx.fillStyle = '#8e8e93'; ctx.font = '9px -apple-system'; ctx.textAlign = 'center';
    ctx.fillText(lz === 0 ? '중앙' : lz.toFixed(1) + 'm', scrX, dprHeight - 8);
  }
  for (let ly = targetYMin; ly <= targetYMax; ly += 0.5) {
    let scrY = tBottomY - (ly * targetViewScaleY);
    // v5.50: 보조 격자선은 숨기고 눈금 숫자만 표시한다.
    ctx.fillStyle = '#8e8e93'; ctx.font = '9px -apple-system'; ctx.textAlign = 'right';
    ctx.fillText(ly === 0 ? '바닥(0m)' : (ly > 0 ? '+' : '') + ly.toFixed(1) + 'm', dprWidth - 8, scrY + 3);
  }
  // 과녁 조준 십자 기선축
  ctx.strokeStyle = '#86868b'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(dprWidth / 2, 0); ctx.lineTo(dprWidth / 2, dprHeight); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, tBottomY); ctx.lineTo(dprWidth, tBottomY); ctx.stroke();
}

// 계산 결과에만 적용할 추가 클리핑 프레임.
ctx.save();
if (currentView === 'front') {
  const frontCenterX = ORIGIN_X_OFFSET + (dprWidth - ORIGIN_X_OFFSET - 20) / 2;
  ctx.beginPath();
  ctx.rect(frontCenterX - MAX_WORLD_Z * frontScaleZ, dprHeight - GROUND_Y_OFFSET - ((MAX_WORLD_Y - MIN_WORLD_Y) * frontScaleY), MAX_WORLD_Z * 2 * frontScaleZ, (MAX_WORLD_Y - MIN_WORLD_Y) * frontScaleY);
  ctx.clip();
}
ctx.lineWidth = 1.5;

  // 과녁 객체 드로잉
  // 평면도 배경은 축 범위를 넘어 이동·확대할 수 있어야 하므로 배경을 먼저
  // 그린 뒤 계산 결과에만 평면도 축 클리핑을 적용한다.
  if (currentView === 'top') {
    ctx.beginPath();
    ctx.rect((dprWidth / 2) - (MAX_WORLD_Z * topScaleSide), dprHeight - 25 - (MAX_WORLD_X * topScaleForward), MAX_WORLD_Z * 2 * topScaleSide, MAX_WORLD_X * topScaleForward);
    ctx.clip();
  }
  if (currentView === 'side') {
    // 측면도 배경은 축의 MAX_WORLD_X/MAX_WORLD_Y 범위를 넘어도
    // 사진 전체를 볼 수 있어야 한다. 배경을 그린 뒤 계산 결과에만
    // 축 범위 클리핑을 적용한다.
    ctx.beginPath();
    ctx.rect(ORIGIN_X_OFFSET, dprHeight - GROUND_Y_OFFSET - ((MAX_WORLD_Y - MIN_WORLD_Y) * scaleY), MAX_WORLD_X * scaleX, (MAX_WORLD_Y - MIN_WORLD_Y) * scaleY);
    ctx.clip();
    const fBottom = toScreen(targetBaseX, safeTargetH, 0);
    const frontTopX = targetBaseX + TGT_H * Math.sin(TGT_TILT); 
    const frontTopY = safeTargetH + TGT_PROJ_H;
    const fTop = toScreen(frontTopX, frontTopY, 0);
    const thickX = TGT_D * Math.cos(TGT_TILT); 
    const thickY = -TGT_D * Math.sin(TGT_TILT);
    const bBottom = toScreen(targetBaseX + thickX, safeTargetH + thickY, 0); 
    const bTop = toScreen(frontTopX + thickX, frontTopY + thickY, 0);

    ctx.fillStyle = '#e5e5ea'; 
    ctx.beginPath(); ctx.moveTo(fBottom.x, fBottom.y); ctx.lineTo(fTop.x, fTop.y); ctx.lineTo(bTop.x, bTop.y); ctx.lineTo(bBottom.x, bBottom.y); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#1d1d1f'; ctx.lineWidth = 1; ctx.stroke();
    ctx.strokeStyle = '#1d1d1f'; ctx.lineWidth = 3; 
    ctx.beginPath(); ctx.moveTo(fBottom.x, fBottom.y); ctx.lineTo(fTop.x, fTop.y); ctx.stroke();

  } else if (currentView === 'front') {
    const leftX = toScreen(targetBaseX, safeTargetH, -TGT_W / 2).x; 
    const rightX = toScreen(targetBaseX, safeTargetH, TGT_W / 2).x;
    const bottomY = toScreen(targetBaseX, safeTargetH, 0).y; 
    const topY = toScreen(targetBaseX, safeTargetH + finalProjH, 0).y;
    const w = rightX - leftX; 
    const h = bottomY - topY;

       // [1단계-보완] 내부 요소 세로 압축 비율 연동 처리
    ctx.fillStyle = '#ffffff'; ctx.fillRect(leftX, topY, w, h);
    ctx.strokeStyle = '#1d1d1f'; ctx.lineWidth = 1.5; ctx.strokeRect(leftX, topY, w, h);
    ctx.fillStyle = '#1d1d1f'; ctx.fillRect(leftX + w * 0.1, topY + h * 0.08, w * 0.8, h * 0.15);
    ctx.fillRect(leftX + w * 0.1, topY + h * 0.3, w * 0.8, h * 0.62);
      
      // 빨간 원을 타원(ellipse) 구조로 변경하여 세로 압축률 반영
    ctx.fillStyle = '#ff3b30'; 
    ctx.beginPath(); 
    ctx.ellipse(
      leftX + w * 0.5, 
      (topY + h * 0.3) + (h * 0.62) * 0.5, 
      w * 0.23, 
      (w * 0.23) * (finalProjH / TGT_H),
      0, 0, Math.PI * 2
    ); 
    ctx.fill();

  } else if (currentView === 'top') {
    const projTopX = targetBaseX + TGT_H * Math.sin(TGT_TILT); 
    const thickX = TGT_D * Math.cos(TGT_TILT);
    const fLeftBot = toScreen(targetBaseX, safeTargetH, -TGT_W / 2); 
    const fRightBot = toScreen(targetBaseX, safeTargetH, TGT_W / 2);
    const bLeftTop = toScreen(projTopX + thickX, safeTargetH, -TGT_W / 2); 
    const bRightTop = toScreen(projTopX + thickX, safeTargetH, TGT_W / 2);

    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(fLeftBot.x, fLeftBot.y); ctx.lineTo(fRightBot.x, fRightBot.y); ctx.lineTo(bRightTop.x, bRightTop.y); ctx.lineTo(bLeftTop.x, bLeftTop.y); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#1d1d1f'; ctx.lineWidth = 1.5; ctx.stroke();

  } else if (currentView === 'target') {
    const tLeftX = (dprWidth / 2) - (finalProjW / 2 * targetViewScaleX);  
    const tRightX = (dprWidth / 2) + (finalProjW / 2 * targetViewScaleX);
    const tBottomY = dprHeight * 0.75; 
    const tTopY = tBottomY - (dynamicTgtProjH * targetViewScaleY); // 🔥 동적 높이 변수로 교체 
    const w = tRightX - tLeftX; 
    const h = tBottomY - tTopY;

        ctx.fillStyle = '#ffffff'; ctx.fillRect(tLeftX, tTopY, w, h);
    ctx.strokeStyle = '#1d1d1f'; ctx.lineWidth = 2; ctx.strokeRect(tLeftX, tTopY, w, h);
    ctx.fillStyle = '#1d1d1f'; ctx.fillRect(tLeftX + w * 0.1, tTopY + h * 0.08, w * 0.8, h * 0.15);
    ctx.fillRect(tLeftX + w * 0.1, tTopY + h * 0.3, w * 0.8, h * 0.62);
    
    // 과녁도 역시 동일한 압축률을 적용하여 정면도와 100% 같은 모양의 타원으로 표현
    ctx.fillStyle = '#ff3b30'; 
    ctx.beginPath(); 
    ctx.ellipse(
      tLeftX + w * 0.5, 
      (tTopY + h * 0.3) + (h * 0.62) * 0.5, 
      (w * 0.23) * (finalProjW / TGT_W), // 🔥 사수 좌우 위치에 따른 가로 압축 공식 결합!
      (w * 0.23) * (finalProjH / TGT_H),
      0, 0, Math.PI * 2
    ); 
    ctx.fill();

    // 과녁면에 닿기 전에 지면에 먼저 탄착한 경우에도 과녁 기준 아래에 표시한다.
    const shortArrowImpact = !hasIntersectedTargetPlane && hasReachedTargetY && arrowState.x < targetBaseX;
    if (hasIntersectedTargetPlane || shortArrowImpact) {
      const localYFromBottom = targetHitMetrics.localY + (TGT_PROJ_H / 2);
      const markerX = shortArrowImpact
        ? (dprWidth / 2)
        : (dprWidth / 2) + (targetHitMetrics.localZ * targetViewScaleX);
      const markerY = shortArrowImpact
        ? tBottomY + 18
        : tBottomY - (localYFromBottom * targetViewScaleY);

      if (!shortArrowImpact && targetHitMetrics.isHit) {
        ctx.fillStyle = '#34c759'; ctx.strokeStyle = 'rgba(52, 199, 89, 0.4)'; ctx.lineWidth = 8;
        ctx.beginPath(); ctx.arc(markerX, markerY, 6, 0, Math.PI * 2); ctx.stroke(); ctx.fill();
        ctx.fillStyle = '#34c759'; ctx.font = 'bold 13px -apple-system'; ctx.textAlign = 'center'; 
        ctx.fillText("🎯 관중 (HIT!)", dprWidth / 2, tTopY - 14);
      } else {
        const shortfall = Math.max(0, targetBaseX - arrowState.x);
        ctx.fillStyle = '#ff3b30'; ctx.strokeStyle = 'rgba(255, 59, 48, 0.3)'; ctx.lineWidth = 6;
        ctx.beginPath(); ctx.arc(markerX, markerY, 5, 0, Math.PI * 2); ctx.stroke(); ctx.fill();
        ctx.fillStyle = '#ff3b30'; ctx.font = 'bold 12px -apple-system'; ctx.textAlign = 'center'; 
        const message = shortArrowImpact
          ? `❌ 불중 (과녁 전 ${shortfall.toFixed(2)}m 탄착)`
          : `❌ 불중 (오차: 좌우 ${targetHitMetrics.localZ.toFixed(2)}m, 바닥높이 ${localYFromBottom.toFixed(2)}m)`;
        const messageY = shortArrowImpact ? markerY + 24 : tTopY - 14;
        ctx.fillText(message, dprWidth / 2, messageY);
      }
    }
 // ==========================================
 // 🎯 [여기에 코드가 추가되었습니다] 표보기 조준 원 그리기
 // ==========================================
 const useLosCheck = document.getElementById('useLos');
 if (useLosCheck && useLosCheck.checked && canShowLos) {
     const losYInput = parseFloat(document.getElementById('losTargetY').value);
     const losZInput = parseFloat(document.getElementById('losTargetZ').value);
     const losY = Number.isFinite(losYInput) ? losYInput : 1.3;
     const losZ = Number.isFinite(losZInput) ? losZInput : 0.0;

     //const losScreenX = (dprWidth / 2) + (losZ * targetViewScale);
     //const losScreenY = tBottomY - (losY * targetViewScale);
     // 💡 과녁의 찌그러진 가로/세로 비율(finalProjW / TGT_W 등)을 곱해주어, 
     // 눈에 보이는 압축된 과녁 모양과 조준선의 위치를 완벽하게 정렬합니다.
     const losScreenX = (dprWidth / 2) + ((losZ / TGT_W) * finalProjW * targetViewScaleX);
     const losScreenY = tBottomY - ((losY / TGT_H) * finalProjH * targetViewScaleY);
     if (autoLos) targetAimScreenPoint = { x: losScreenX + scenePanX, y: losScreenY + scenePanY };

     ctx.save();
     ctx.strokeStyle = '#ff9500'; // 주황색
     ctx.lineWidth = 1.5;

     // 조준선 위치 표시용 외부 원
     ctx.beginPath();
     ctx.arc(losScreenX, losScreenY, 6, 0, Math.PI * 2);
     ctx.stroke();

     // 중앙 핵심 점
     ctx.fillStyle = '#ff9500';
     ctx.beginPath();
     ctx.arc(losScreenX, losScreenY, 1.5, 0, Math.PI * 2);
     ctx.fill();
     if (autoLos) {
         ctx.beginPath();
         ctx.moveTo(losScreenX - 10, losScreenY); ctx.lineTo(losScreenX - 4, losScreenY);
         ctx.moveTo(losScreenX + 4, losScreenY); ctx.lineTo(losScreenX + 10, losScreenY);
         ctx.moveTo(losScreenX, losScreenY - 10); ctx.lineTo(losScreenX, losScreenY - 4);
         ctx.moveTo(losScreenX, losScreenY + 4); ctx.lineTo(losScreenX, losScreenY + 10); ctx.stroke();
         ctx.font = '600 10px -apple-system, sans-serif'; ctx.textAlign = 'left';
         ctx.fillText('오조준', losScreenX + 12, losScreenY - 8);
     }
     ctx.restore();
 }
 // ==========================================      
  }

  // 지면 지지기둥 기선 드로잉
  if (currentView === 'side' || currentView === 'front') {
    const tgtFloor = toScreen(targetBaseX, 0, 0); 
    const tgtBasePos = toScreen(targetBaseX, safeTargetH, 0);
    ctx.strokeStyle = '#515154'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(tgtBasePos.x, tgtBasePos.y); ctx.lineTo(tgtBasePos.x, tgtFloor.y); ctx.stroke();
  }

  // [🛠️ 핵심 버그 패치 완료] 누적 비행 궤적선 변환 공식을 toScreen 시스템으로 강제 단일화 결합
  if (currentView !== 'target' && trajectory.length > 1) {
    ctx.strokeStyle = '#0071e3'; ctx.lineWidth = 2.5; ctx.beginPath();
    const start = toScreen(trajectory[0].x, trajectory[0].y, trajectory[0].z);
    ctx.moveTo(start.x, start.y);
    for (let i = 1; i < trajectory.length; i++) {
      const pt = toScreen(trajectory[i].x, trajectory[i].y, trajectory[i].z);
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
  }

  // 실시간 화살 오브젝트 렌더링
  if (currentView !== 'target') {
    const arrowPos = toScreen(arrowState.x, arrowState.y, arrowState.z);
    ctx.save(); ctx.translate(arrowPos.x, arrowPos.y);

    // 캔버스의 화면축 투영 방향으로 화살의 피치·요를 표현한다.
    // 화살 머리는 로컬 +X(오른쪽)에 있으므로 화면 벡터의 각도를 그대로 회전값으로 사용한다.
    const previousArrowPoint = trajectory.length > 1 ? trajectory[trajectory.length - 2] : null;
    const trajectoryVx = previousArrowPoint ? arrowState.x - previousArrowPoint.x : arrowState.vx;
    const trajectoryVy = previousArrowPoint ? arrowState.y - previousArrowPoint.y : arrowState.vy;
    const trajectoryVz = previousArrowPoint ? arrowState.z - previousArrowPoint.z : arrowState.vz;
    const directionMagnitude = Math.sqrt(trajectoryVx ** 2 + trajectoryVy ** 2 + trajectoryVz ** 2);
    const directionVx = directionMagnitude > 0.0001 ? trajectoryVx : arrowState.vx;
    const directionVy = directionMagnitude > 0.0001 ? trajectoryVy : arrowState.vy;
    const directionVz = directionMagnitude > 0.0001 ? trajectoryVz : arrowState.vz;
    const speed = Math.sqrt(directionVx ** 2 + directionVy ** 2 + directionVz ** 2);
    const hasVelocity = speed > 0.001;
    let screenDx;
    let screenDy;
    if (currentView === 'side') {
      // 측면도: 월드 X(거리) / Y(높이) = 화면 가로 / 화면 세로
      screenDx = hasVelocity ? directionVx : Math.cos(arrowState.pitch);
      screenDy = hasVelocity ? -directionVy : -Math.sin(arrowState.pitch);
    } else if (currentView === 'front') {
      // 정면도: 월드 Z(좌우) / Y(높이) = 화면 가로 / 화면 세로
      screenDx = hasVelocity ? directionVz : Math.cos(arrowState.pitch) * Math.sin(arrowState.yaw);
      screenDy = hasVelocity ? -directionVy : -Math.sin(arrowState.pitch);
    } else {
      // 평면도: 월드 Z(좌우) / X(거리) = 화면 가로 / 화면 세로
      screenDx = hasVelocity ? directionVz : Math.sin(arrowState.yaw);
      screenDy = hasVelocity ? -directionVx : -Math.cos(arrowState.yaw);
    }
    const angleRad = Math.atan2(screenDy, screenDx);
    
    ctx.rotate(angleRad);
    ctx.strokeStyle = '#515154'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-20, 0); ctx.lineTo(0, 0); ctx.stroke();
    ctx.fillStyle = '#1d1d1f'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-6, -3); ctx.lineTo(-6, 3); ctx.closePath(); ctx.fill();
    // 깃은 화살촉(로컬 +X)의 반대쪽에 넓은 면이 오고, 앞쪽으로 갈수록 좁아지도록 그린다.
    ctx.fillStyle = '#ff9500'; ctx.beginPath(); ctx.moveTo(-20, -4); ctx.lineTo(-14, -4); ctx.lineTo(-10, -1); ctx.lineTo(-15, 0); ctx.lineTo(-10, 1); ctx.lineTo(-14, 4); ctx.lineTo(-20, 4); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
// =========================================================================
// 🎯 과녁 고도차를 완벽 보정한 3D 공간 표보기 가이드선 (최종본)
// =========================================================================
const useLosCheck = document.getElementById('useLos');
if (useLosCheck && useLosCheck.checked && canShowLos && currentView !== 'target') {
    ctx.save();
    
    const startX = 0;
    const launchH = readNumericInput('launchHeight', 1.5);
    const startY = readNumericInput('sightHeight', launchH);
    const startZ = getArcherPositionZ();
    
    const tgtGeo = getDynamicTargetGeometry();
    const targetBaseX = tgtGeo.baseX;
    const safeTargetH = tgtGeo.height; // 과녁 자체의 지형 높이 고도차
    
    const losYInput = parseFloat(document.getElementById('losTargetY').value);
    const losZInput = parseFloat(document.getElementById('losTargetZ').value);
    const losY = Number.isFinite(losYInput) ? losYInput : 1.3;
    const losZ = Number.isFinite(losZInput) ? losZInput : 0.0;
    
    // 🔥 과녁도 상대 높이(losY)에 지형 고도(safeTargetH)를 더해 절대 높이 완벽 정렬!
    const absoluteLosY = safeTargetH + losY * Math.cos(TGT_TILT);
    const absoluteLosX = targetBaseX + losY * Math.sin(TGT_TILT);
    // 정면도의 보드 모양은 기존 동적 투영을 유지한다. 이 값은 렌더링에만 쓴다.
    const renderedLosY = currentView === 'front' ? safeTargetH + (losY / TGT_H) * finalProjH : absoluteLosY;
    const renderedLosZ = currentView === 'front' ? (losZ / TGT_W) * finalProjW : losZ;
    const screenStart = toScreen(startX, startY, startZ);
    const screenEnd = toScreen(absoluteLosX, renderedLosY, renderedLosZ); 
    
    ctx.strokeStyle = '#ff9500'; // 표보기 전용 주황색
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]); // 점선 스타일 적용
    
    ctx.beginPath();
    ctx.moveTo(screenStart.x, screenStart.y);
    ctx.lineTo(screenEnd.x, screenEnd.y);
    ctx.stroke();
    
    ctx.setLineDash([]); // 스타일 리셋
    
    ctx.fillStyle = '#ff9500';
    ctx.beginPath();
    ctx.arc(screenEnd.x, screenEnd.y, 3, 0, Math.PI * 2);
    ctx.fill();
    
    ctx.restore();
}

    // 축 범위 클리핑 상태와 화면 이동 변환을 순서대로 복원한다.
    ctx.restore();
    ctx.restore();

    // 바람·경고 표시는 도면이 아닌 화면 고정 레이어다.
    // 정면도 축 클리핑과 장면 패닝을 모두 해제한 뒤 그려야 확대·축소나
    // 이동 중에도 잘리지 않으며 배경·과녁·궤적 위에 온전히 표시된다.
    drawTopWindIndicator(0, 0, automaticAimPoint, autoLos && canShowLos, losTargetY, losTargetZ);
    if (targetAimScreenPoint && (targetAimScreenPoint.x < 16 || targetAimScreenPoint.x > dprWidth - 16 || targetAimScreenPoint.y < 16 || targetAimScreenPoint.y > dprHeight - 16)) {
        // 실제 오조준점은 화면 경계에 고정하지 않는다. 밖에 있음을 별도 안내한다.
        ctx.save(); ctx.fillStyle = '#ff9500'; ctx.font = '600 11px -apple-system, sans-serif'; ctx.textAlign = 'center';
        const label = targetAimScreenPoint.y < 16 ? '위쪽' : targetAimScreenPoint.y > dprHeight - 16 ? '아래쪽' : targetAimScreenPoint.x < 16 ? '왼쪽' : '오른쪽';
        ctx.fillText(`오조준점 화면 밖 ${label} · Y ${losTargetY.toFixed(2)}m / Z ${losTargetZ.toFixed(2)}m`, dprWidth / 2, 76);
        ctx.restore();
    }

    // 정면도·측면도·평면도·과녁도 왼쪽 아래 고정 관중등. 관중 시
    // 설정한 색상으로 점등하고, 아직 결과가 없거나 불중이면 회색 대기등으로 표시한다.
    if (currentView === 'front' || currentView === 'side' || currentView === 'top' || currentView === 'target') {
        const lightChoice = document.getElementById('spectatorLightColor')?.value || 'red';
        const lightColors = { red: '#ff3b30', yellow: '#ffcc00', green: '#34c759' };
        const activeColor = lightColors[lightChoice] || lightColors.red;
        const isHit = Boolean(targetHitMetrics.isHit && spectatorLampBlinkOn);
        const lampX = 24;
        const lampY = Math.max(24, dprHeight - 25);
        ctx.save();
        ctx.globalAlpha = 1;
        ctx.fillStyle = 'rgba(29, 29, 31, 0.92)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(lampX, lampY, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isHit ? activeColor : '#8e8e93';
        if (isHit) {
            // 형광등처럼 중심은 밝고 바깥으로 색이 퍼지는 후광을 만든다.
            const glow = ctx.createRadialGradient(lampX, lampY, 4, lampX, lampY, 32);
            glow.addColorStop(0, `${activeColor}ee`);
            glow.addColorStop(0.28, `${activeColor}99`);
            glow.addColorStop(0.62, `${activeColor}3d`);
            glow.addColorStop(1, `${activeColor}00`);
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(lampX, lampY, 32, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.shadowColor = activeColor;
            ctx.shadowBlur = 26;
        }
        ctx.beginPath();
        ctx.arc(lampX, lampY, isHit ? 8 : 7, 0, Math.PI * 2);
        ctx.fill();
        if (isHit) {
            ctx.shadowBlur = 0;
            ctx.strokeStyle = activeColor;
            ctx.lineWidth = 2;
            [11, 16, 22].forEach(radius => {
                ctx.globalAlpha = Math.max(0.08, 0.42 - radius / 70);
                ctx.beginPath();
                ctx.arc(lampX, lampY, radius, 0, Math.PI * 2);
                ctx.stroke();
            });
            ctx.globalAlpha = 1;
        }
        ctx.shadowBlur = 0;
        ctx.restore();
    }

    // 선택된 활터명은 확대·축소 및 패닝과 분리된 결과 도면 상단 배지로 표시한다.
    // 하나의 캔버스를 정면·측면·평면·과녁도가 공유하므로 현재 도면이 바뀌어도 함께 갱신된다.
    const selectedRange = typeof getSelectedArcheryRange === 'function' ? getSelectedArcheryRange() : null;
    if (selectedRange?.name) {
        const rangeLabel = `📍 ${selectedRange.name}`;
        const badgeX = 8;
        const badgeY = 8;
        const badgeHeight = 24;
        const maxBadgeWidth = Math.max(120, dprWidth - 16);
        ctx.save();
        ctx.font = '600 11px -apple-system, BlinkMacSystemFont, sans-serif';
        let displayLabel = rangeLabel;
        if (ctx.measureText(displayLabel).width + 18 > maxBadgeWidth) {
            while (displayLabel.length > 8 && ctx.measureText(`${displayLabel.slice(0, -1)}…`).width + 18 > maxBadgeWidth) {
                displayLabel = displayLabel.slice(0, -1);
            }
            displayLabel = `${displayLabel}…`;
        }
        const badgeWidth = Math.min(maxBadgeWidth, ctx.measureText(displayLabel).width + 18);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.strokeStyle = 'rgba(0, 113, 227, 0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(badgeX, badgeY, badgeWidth, badgeHeight, 8);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#1769aa';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(displayLabel, badgeX + 9, badgeY + badgeHeight / 2);
        ctx.restore();
    }

    // 발시 중 화살 따라가기가 viewPans/viewZooms를 직접 갱신하므로,
    // setter를 거치지 않는 애니메이션 프레임도 위성지도 배경에 즉시 반영한다.
    if (currentView === 'top' && typeof syncTopSatelliteMapToPlane === 'function') {
        syncTopSatelliteMapToPlane();
    }
}

// 캔버스 초기 크기 반영 지연 제어
setTimeout(() => {
    if (typeof loadSettings === 'function') loadSettings();
    resizeCanvas();
  
    const launchH = readNumericInput('launchHeight', 1.5);
    // 초기 발사점도 궁사 위치(사선 종방향)를 반영한다.
    const launchZ = getArcherPositionZ();
  
    arrowState.x = 0;
    arrowState.y = launchH; 
    arrowState.z = launchZ;
  
    arrowState.pitch = (parseFloat(document.getElementById('angle').value) || 30) * Math.PI / 180;
    arrowState.yaw = (parseFloat(document.getElementById('yawAngle').value) || 0) * Math.P
  
  updateFireButtonState();
  drawScene();
}, 250);
