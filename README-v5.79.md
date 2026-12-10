# 활터에 있소 v5.79 — AWS 응답 형식 호환 보강

AWS 매분자료 응답의 공식 헤더인 `YYMMDDHHMI`를 `TM`의 별칭으로 인식하도록 수정했습니다. `disp=1` CSV뿐 아니라 쉼표가 없는 고정폭·공백 구분 응답도 파싱하므로 `AWS 조회 실패 (응답형식 오류)` 발생 가능성을 줄였습니다.

기상청 공식 AWS 매분자료 명세: https://apihub.kma.go.kr/specs/01-surface-obs/02-aws/01-aws-minute-data/01-aws-minute-data.yml

AWS 파서 8개, 날씨 클라이언트 21개, 전체 JavaScript 구문 검사를 통과했습니다.
