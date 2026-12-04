# v5.59 검증 파일 안내

이번 버전의 최신 결과는 `v5.59-verification-summary.json`과 `v5.59-observation-tests.tap`입니다. 실제 기상청 인증키나 Vercel 운영 환경을 사용하지 않은 자동 검사입니다.

## 최종 재실행 결과

실황 서버 30개, 실황 클라이언트 20개, 실황 API 핸들러 5개를 합한 55개가 통과했습니다. 기존 기상청 모듈 30개, 날씨 클라이언트 18개, 개인 키 클라이언트 28개와 인증 진단 28개도 다시 실행해 모두 통과했습니다. 최종 재실행 합계는 159개입니다. 실행 출력은 이름에 `v5.59-`가 붙은 TAP 및 JSON 파일에 보관합니다.

인증 진단 검사 자체는 v5.56에서 도입했기 때문에 원래 출력의 `version` 필드는 5.56입니다. `v5.59-auth-diagnostics.json`은 이 검사를 v5.59 앱 소스에 대해 재실행한 출력입니다. 최신 집계와 대상 소스 해시는 `v5.59-verification-summary.json`을 기준으로 확인하세요.

같은 수정 과정의 앞선 실행에서는 개인 키 HTTP 35개, 날씨 HTTP 11개, 시간 초과 회귀 11개, 실제 5초 지연 정상 응답 2개와 배경 변환 16개도 통과했습니다. 이들은 마지막 159개 집계에 중복 합산하지 않습니다. `*-report.json` 또는 과거 `kma-unit.tap` 등의 파일은 이전 버전의 실행 결과도 포함하므로 파일명만 보고 모두 이번 실행으로 판단하지 마세요. `검증결과.md`는 v5.49 배경 정렬 검증, `v5.56-verification-summary.json`은 v5.56의 역사 기록입니다.

## 재현 명령

앱 루트에서 Node.js 20 이상으로 실행합니다. 아래 검사는 외부 의존성 설치나 실제 키가 필요하지 않습니다.

```bash
node --test verification/kma-observation-unit.cjs verification/kma-observation-client.cjs verification/kma-observation-api.cjs
node verification/kma-unit.cjs
node verification/weather-client-unit.cjs
node verification/personal-kma-client.cjs
node verification/kma-auth-diagnostics.cjs
```

`kma-unit.cjs`에는 실제 시간 초과 타이머 검사가 있어 약 20초가 걸릴 수 있습니다. 새 실황 API 검사는 실제 `api/weather.js` 핸들러를 사용하고 `fetch`만 모의 응답으로 바꿉니다. 실제 HTTP 네트워크와 Vercel 라우팅 검사는 아닙니다. 클라이언트 검사는 실제 함수의 VM 실행과 가상 DOM·시계를 사용하며 휴대전화 브라우저의 시각적 UI 검사는 아닙니다.

수정된 JavaScript에 대한 `node --check`가 통과했고, `index.html`, `manifest.json`, `sw.js`의 버전은 5.59로 통일했습니다. v5.58 ZIP과 비교했을 때 `style.css`, `physics.js`, `background-transform.js` 및 기존 이미지 자산은 변경하지 않았습니다.

## 검증의 한계

실제 승인 키로 4.1의 10분 단위 발표본 및 정시 대체 응답을 확인하지 못했습니다. 실제 사용자 인증, 서버의 외부 호출 IP·권한·할당량, Vercel 배포, Android/iOS 백그라운드와 복귀 동작은 운영 환경에서 확인해야 합니다. 이전 버전에 실제 Google 위성지도나 Open-Meteo 호출 결과가 있어도 이번 기상청 연결 성공의 근거로 사용하지 않습니다. 자세한 자료 정책과 현장 바람의 한계는 `../README-v5.59.md`에 있습니다.
