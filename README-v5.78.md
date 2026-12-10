# 활터에 있소 v5.78 — AWS 최신 확정분 조회 보정

## 변경 사항

- AWS 매분자료 `nph-aws2_min` 요청의 `tm2`를 현재 시각보다 2분 앞선 KST 시각으로 보정했습니다. AWS가 아직 게시하지 않은 현재 분을 요청해 `aws_no_observations`가 발생하는 간헐적 실패를 줄이고, 실제 수신된 AWS 관측시각을 자료시각으로 계속 표시합니다.
- 공식 명세의 `disp=1` CSV 응답과 `TM`, `STN`, `WD1`, `WS1`, `TA`, `HM`, `PA` 필드를 유지합니다.
- HTTP 오류뿐 아니라 HTTP 200으로 반환된 JSON 오류 본문에서 401/403 인증·권한 오류도 감지합니다. 인증키·원문 응답은 노출하지 않습니다.

## 공식 대조

- AWS 매분자료 명세: https://apihub.kma.go.kr/specs/01-surface-obs/02-aws/01-aws-minute-data/01-aws-minute-data.yml
- 요청 경로: `/api/typ01/cgi-bin/url/nph-aws2_min`

## 검증

자동 단위·통합 회귀, JavaScript 구문 검사 및 ZIP 무결성 검사를 v5.78 산출물에 대해 다시 수행합니다. 실제 KMA 인증키와 Vercel 운영환경 호출은 포함하지 않습니다.
