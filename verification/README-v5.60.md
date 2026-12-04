# v5.60 기준 표·오조준 검증

최신 기록은 `v5.60-verification-summary.json`과 이름에 `v5.60-`가 붙은 TAP·JSON입니다. 과거 v5.49·v5.56·v5.59 검증 기록은 역사 기록으로 그대로 보존했습니다.

순수 계산 28개는 무풍 기준 탄속, 개인 표와 과녁 밖 기준, 거리·고도차·횡풍·종풍 보정, 고정 탄속의 고각·좌우각 동시 관중 해, 기울어진 과녁면 시선 투영, 계산 불가, 입력 불변성과 저장·복원을 검사합니다. 실험적인 고정 탄속 10m/s·높은 지면 조건에서 관중 해가 없으면 성공점 대신 null을 반환하는 것도 검사합니다.

클라이언트 19개는 실제 `physics.js` 전체와 표보기 UI 함수를 VM에서 실행합니다. 기준 저장 시 바람·발시고각·좌우각 보존, 활터/조건 변경, 캐시의 눈높이 반영, 재시작 기준 복원, 수동 입력, 과녁 밖·화면 밖 표시, 실패 후 성공점 숨김, 실제 발시 벡터 보존과 추천 고각·좌우각의 동시 해를 검사합니다. 기존 탄속 추천이 실패해도 유효한 기준 해의 최신 좌우 추천을 표시하는 회귀도 포함합니다. 세 가지 거리·고도차·바람 조합에서는 내부 해를 테스트에서 명시적으로 입력한 뒤 원본 `fireArrow()`와 `animate()`로 과녁 중심 관중 및 약 3cm 이내 잔차를 확인합니다. 자동 오조준이 발시 입력을 바꾸는 검사가 아닙니다.

기존 기상청 실황 클라이언트 20개와 배경 좌표 변환 16개도 통과했습니다. 수정된 JavaScript는 `node --check`를 통과했고, 앱·정적 자원·PWA 버전은 5.60으로 일치합니다. 실제 비행 적분식과 배경 좌표 변환·이미지는 변경하지 않았습니다. 실제 시선과 보드 점의 투영 및 표보기 표시 부분만 보강했습니다.

## 재현

앱 루트에서 Node.js로 실행합니다. 실제 API 키나 외부 패키지 설치가 필요하지 않습니다.

```bash
node --test verification/aim-reference-unit.cjs
node --test verification/aim-reference-client.cjs
node --test verification/kma-observation-client.cjs
node verification/transforms.cjs
node --check aim-reference.js
node --check ui.js
node --check physics.js
node --check sw.js
```

Canvas는 호출 기록을 남기는 모형이며 DOM과 저장소도 가상 구현입니다. 실제 Canvas 렌더링 화면·Android/iOS 기기·터치 UI·브라우저 시각 검사는 아닙니다. 실제 활·화살·자세의 개인 오차, 현장 관중과 바람 자료 정확도도 검증하지 않았습니다. 기상청 실제 인증, Vercel 운영 배포와 GitHub 푸시는 수행하지 않았습니다.
