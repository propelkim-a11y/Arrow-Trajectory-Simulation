# 화살시뮬 v5.56 — 기상청 인증 오류 진단 보강

API허브 authKey와 단기예보 활용 승인을 확인했는데도 ‘인증키와 API 이용 권한을 확인해 주세요’만 표시되는 경우를 구분할 수 있도록 수정했습니다. **사용자의 인증 실패 원인을 해결했다고 확인한 버전은 아니며, 상세 원인이 가려지던 코드와 게이트웨이 오류 응답 처리를 보완한 버전입니다.** 기존 디자인·물리 계산·배경 기능은 유지합니다.

## 수정한 부분

기존 서버는 기상청의 HTTP 401/403 응답 본문을 읽지 않고 인증 오류로 묶었습니다. 내부에서 확인한 숫자 코드도 앱에 전달하지 않았습니다. API허브 게이트웨이의 `result.status` 형태는 HTTP 200으로 전달됐을 때 기존 파서가 인식하지 못했습니다. v5.56은 이 형식을 추가로 처리하고, 401/403에서도 숫자 결과코드를 확인합니다. 기존 `response.header.resultCode`, 최상위 `code`, XML의 숫자 오류 형식도 유지합니다.

화면의 기존 날씨 오류 안내 영역에서 세부 사유와 숫자 진단을 표시합니다. **KMA 20**은 서비스 접근 거부, **30**은 미등록 인증키, **31**은 활용기간 만료, **32**는 호출 IP 미등록, **22**는 일일 호출 한도 초과입니다.[1] 예를 들어 `등록되지 않은 서버 IP … (개인 키 · HTTP 403 · KMA 32)`처럼 표시합니다. 이 문장은 예시이며 현재 사용자의 원인이 IP 제한으로 확인됐다는 뜻은 아닙니다.

세부 코드 없이 **HTTP 401 또는 403만 제공되면 인증/접근 거부까지만** 안내합니다. 키 오타나 활용 미승인으로 단정하지 않습니다. 개인/공용 키 사용 표시는 실제 요청의 POST/GET에서 판단하며 키 값·길이·일부 문자는 표시하지 않습니다. 다른 출처, 공용 키, 다른 API로 몰래 대체하지 않습니다.

HTTP 401/403 헤더를 이미 받았는데 본문 읽기에 실패하거나 대기시간을 넘겨도 인증 오류를 통신시간초과로 바꿔 자동 재호출하지 않습니다. 응답·오류 객체에는 허용된 숫자 메타데이터만 추가하며 외부 원문·메시지·URL·키는 복사하거나 기록하지 않습니다.

## 적용과 다음 확인

ZIP의 `Arrow-Trajectory-Simulation-main` 폴더를 **전체 교체해 Vercel에 재배포**합니다. `server/weather/kma.js`, `api/weather.js`도 함께 수정됐으므로 화면 파일만 교체하면 새 진단이 나오지 않습니다. 시작 안내에서 **버전 5.56**을 확인하세요. 배포를 대신 실행한 것은 아닙니다.

같은 사이트로 접속하면 기존 개인 키·출처·설정을 유지합니다. **활터 선택 → 기상청 API허브 → 새로고침** 후 최대 약 25초 기다립니다. 개인 키를 다시 입력해야 하는 변경은 아닙니다. 사이트 데이터를 지우면 저장한 프로필과 사진이 사라질 수 있으므로 먼저 지우지 마세요.

오류가 계속되면 **화면의 HTTP/KMA 숫자 코드와 앱 접속 주소**를 알려 주세요. 인증키나 요청 본문은 보내지 마세요. 새 진단에 **KMA 32**가 있다면 이 앱에서는 휴대전화가 아니라 **Vercel 서버의 외부 호출 IP** 등록 문제를 확인해야 합니다. 서버의 실제 IP 제한 여부나 Vercel 요금제별 네트워크 조건을 이번 작업에서 확인한 것은 아닙니다.

승인을 확인할 때는 단기예보 분류 이름뿐 아니라 실제 호출 경로인 `typ02/openApi/VilageFcstInfoService_2.0/getVilageFcst`의 이용 권한과 현재 키의 이용기간을 확인합니다.[1] 코드의 호출 경로와 `authKey` 매개변수는 공식 명세와 일치하며 임의로 다른 API로 바꾸지 않았습니다.

## 검증 범위

`verification/kma-auth-diagnostics.cjs`는 가짜 인증키·모의 기상청 응답·실제 로컬 HTTP·Node VM으로 새 오류 전달과 표시를 검사합니다. 새 진단 검사 28개 외에 기존 기상청 모듈 30개, 개인 키 클라이언트 28개, 기존 날씨 클라이언트 18개, 개인 키 HTTP 35개, 기존 HTTP 11개, 지연 정책 11개, 실제 5초 지연 정상 응답 2개와 배경 변환 16개를 검사합니다. 지연 정책에는 HTTP 400/401/403/404/429 본문이 멈춰도 확인한 오류와 재시도 여부를 유지하는 경우를 포함합니다. 총 179개 검사를 통과했으며 집계와 소스 해시는 `verification/v5.56-verification-summary.json`에 기록했습니다. 오래된 브라우저·위성지도 검사 보고서는 해당 이전 버전의 기록이며 이번 버전에서 다시 수행한 브라우저 검사가 아닙니다.

**실제 사용자의 키 인증·실제 Vercel 배포·휴대전화 UI는 미검증**입니다. 모의 검사를 통과했다고 실제 날씨 조회가 성공했다고 간주할 수 없습니다. 실제 계정이나 키 권한을 변경하지 않았습니다.

```sh
node verification/kma-auth-diagnostics.cjs
node --test verification/kma-unit.cjs
node verification/weather-client-unit.cjs
node verification/personal-kma-client.cjs
node verification/weather-api-integration.cjs
node verification/kma-personal-api.cjs
node verification/kma-timeout-regression.cjs
node verification/kma-slow-response.cjs
node verification/transforms.cjs
```

## References

[1]: https://apihub.kma.go.kr/specs/09-forecast-warning/01-short-term-forecast/04-village-forecast-query/03-short-term-forecast.yml "기상청 API허브 단기예보 공식 명세와 오류 코드"
