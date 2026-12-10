# v5.70 AWS 우선 갱신 검증

- AWS `nph-aws2_min` 요청이 KMA 4.1보다 먼저 실행되는지 확인: 통과
- AWS 관측시각 `TM`이 화면용 KST ISO 시각으로 반환되는지 확인: 통과
- AWS 풍향·풍속과 관측시각 우선 적용: 통과
- AWS 환경값 결측 시 KMA 4.1 보완: 통과
- AWS 실패 시 기존 KMA 실황 fallback: 통과
- 전체 날씨·KMA·AWS·자동조준 회귀: 110개 통과
- JavaScript 구문 검사: 통과
