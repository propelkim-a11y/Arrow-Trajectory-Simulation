# v5.62 API 키 입력 검증

기상청 API허브 키와 Google Maps API 키 입력란에 `autocomplete="new-password"`, 별도 `name`, `data-lpignore`, `data-1p-ignore`를 적용했습니다. 두 입력란 모두 `type="password"`를 유지합니다.

HTML에서 각 입력 ID는 한 번씩만 존재하고, 앱 표시·정적 자원·manifest·서비스워커 버전은 5.62로 일치합니다. `ui.js`, `physics.js`, `weather-services.js` 구문 검사를 통과했습니다. 이전 v5.60 기준 표·오조준과 v5.61 카드 배치 기능은 변경하지 않았습니다.

브라우저별 비밀번호 관리자 정책은 앱이 강제로 통제할 수 없으므로 실제 팝업 완전 제거 여부는 브라우저 설정에 따라 달라질 수 있습니다.
