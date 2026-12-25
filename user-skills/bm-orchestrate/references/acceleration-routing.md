# Brain-Muscle acceleration routing

공통 가속 도구는 provider의 모델·effort·quota·resume 정책을 바꾸지 않는다.

- 파일 1~2개를 읽는 단순 작업은 host의 native read 도구를 우선한다.
- 독립 검색이 2개 이상이면 `batch_search`를 제안한다.
- 큰 파일의 구조를 먼저 파악해야 하면 `quick_outline`, 필요한 본문만 필요하면 `read_slices`를 제안한다.
- 두 개 이상의 hunk 또는 파일을 수정하면 `apply_edits`를 제안한다. 사용자의 기존 승인·권한 절차를 우회하지 않는다.
- 독립적인 검사 명령이 2개 이상이면 `run_checks`를 제안한다.
- host가 tool injection을 보장하지 않으면 도구 사용은 권장이며 강제가 아니다.
- 결과가 길어질 경우 원문을 임의로 버리지 말고 출력 상한과 복구 가능한 context 정책을 따른다.
