# v5.61 배치·버전 검증

v5.61은 v5.60 기능을 유지한 소규모 UI 배치 수정입니다. 활터 선택 카드에서 `날씨 자료 출처`와 `개인 기상청 API허브 키`를 `현재 활터 프로필 저장` 버튼과 안내문 아래로 이동했습니다.

검증 결과:

- 관련 설정 ID는 각각 한 번씩만 존재합니다.
- `saveRangeProfileBtn` 뒤에 `weatherProviderSelect`, `kmaPersonalKeyPanel`이 배치됩니다.
- `ui.js`, `physics.js`, `weather-services.js` 구문 검사를 통과했습니다.
- 앱 표시, 정적 자원 쿼리, manifest, 서비스워커 캐시는 5.61로 일치합니다.
- v5.60에서 통과한 기준 표·오조준·기상청·배경 변환 검증 83개를 유지합니다.
- 최신 ZIP의 CRC와 HTML 버전·설정 위치를 확인했습니다.

이번 작업은 실제 휴대전화 화면 검사, GitHub 푸시, Vercel 배포를 수행하지 않았습니다.
