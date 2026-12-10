# 활터에 있소 v5.69 — GPS 기반 AWS 실시간 풍향·풍속 보간

기상청 API허브 방재기상관측(AWS) 매분자료 `nph-aws2_min`을 탄도 계산의 실시간 바람 입력에 연결했습니다.

## 적용 내용

- 공식 기상청 날씨누리 AWS 공개 목록에서 SA·SS·SG 720개 관측소의 지점번호·위도·경도·해발고도를 `data/kma-aws-stations.json`으로 내장했습니다.
- 선택 활터의 GPS와 브라우저 현재 위치 GPS에서 가장 가까운 유효 AWS 관측소 3개를 찾습니다.
- `WS1 < 0`, `WD1 < 0` 등 결측 관측소를 제외하고 GPS 고도가 있으면 관측소와 300m 이상 차이 나는 관측소를 제외합니다.
- 풍향·풍속을 동서·남북 벡터로 분해한 뒤 거리 제곱 역가중(IDW)으로 합성합니다.
- 합성된 풍향·풍속, 기온 `TA`, 습도 `HM`, 현지기압 `PA`를 기존 탄도 입력에 반영합니다.
- AWS 자료가 일시적으로 실패하면 기존 KMA 실황 자료를 유지하며, 화면 출처에는 AWS 1분자료·최근접 3개소 IDW 여부를 표시합니다.
- 기존 디자인, 자동조준, 배경 정렬, 프로필, 예보 갱신 및 기존 KMA API 경로는 유지합니다.

기상청 API허브에서 `nph-aws2_min` 활용신청이 승인되어야 AWS 자료가 수신됩니다. 개인 키 또는 기존 서버 환경변수 `KMA_API_KEY`를 사용하며 인증키를 브라우저 응답에 노출하지 않습니다.

공식 API 명세: https://apihub.kma.go.kr/specs/01-surface-obs/02-aws/01-aws-minute-data/01-aws-minute-data.yml
관측소 원천: https://www.weather.go.kr/w/weather/land/aws-obs.do
