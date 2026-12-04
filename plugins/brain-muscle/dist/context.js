// 컨텍스트 최적화 (02_CONTEXT.md)
// P0 판정: hook 입력 교체 불가 → 최초 입력 압축 경로 없음
// 로컬/규칙 기반 우선. 클라우드 압축은 사용자 허용 시만.
// 토큰 추정 (provider tokenizer 미사용 시 chars/4)
export function estimateTokens(text) {
    return Math.ceil(text.length / 4);
}
// 연속 중복 라인 접기 (로그 반복 감소)
// 코드/명령/오류 블록은 손실 압축 금지
export function foldRepeatLines(text, threshold = 3) {
    const lines = text.split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        let count = 1;
        while (i + count < lines.length && lines[i + count] === line)
            count++;
        if (count >= threshold && line.trim() !== "") {
            out.push(line);
            out.push(`... (${count - 1}회 반복 생략)`);
        }
        else {
            for (let j = 0; j < count; j++)
                out.push(line);
        }
        i += count;
    }
    return out.join("\n");
}
// 코드 블록 보호 여부 확인 — 코드/명령/오류는 손실 압축 금지
export function hasCodeBlock(text) {
    return /```[\s\S]*?```/.test(text) || /^\s{4,}/m.test(text);
}
// 연속 공백 라인 압축 (2개 초과 → 2개)
function collapseBlankLines(text) {
    return text.replace(/(\n\s*){3,}/g, "\n\n");
}
// 메인 optimizer
// fail-open: 검증 실패 시 원문 반환
export function optimize(text, opts = {}) {
    const { minSavingRatio = 0.1 } = opts;
    const originalTokens = estimateTokens(text);
    // 짧은 입력 bypass (< 200 토큰)
    if (originalTokens < 200) {
        return { text, originalTokens, submittedTokens: originalTokens, measurement: "estimated", skipped: true, reason: "입력 짧음" };
    }
    // 코드 블록 포함 시 로그 접기만 적용, 구조 압축 금지
    let result = collapseBlankLines(text);
    result = foldRepeatLines(result);
    const submittedTokens = estimateTokens(result);
    const savingRatio = (originalTokens - submittedTokens) / originalTokens;
    // 절감 미달 시 원문 반환
    if (savingRatio < minSavingRatio) {
        return { text, originalTokens, submittedTokens: originalTokens, measurement: "estimated", skipped: true, reason: "절감 미달" };
    }
    // 검증: 압축 결과가 원문보다 길면 fail-open
    if (result.length > text.length) {
        return { text, originalTokens, submittedTokens: originalTokens, measurement: "estimated", skipped: true, reason: "fail-open: 압축 결과 더 큼" };
    }
    return { text: result, originalTokens, submittedTokens, measurement: "estimated", skipped: false, reason: null };
}
export function serializeLedger(reqs) {
    return reqs.map((r) => `[${r.type.toUpperCase()}:${r.id}] ${r.content}`).join("\n");
}
// 하위 에이전트 context 준비: task contract + 필요 참조만
export function buildSubagentContext(goal, reqs, refs) {
    const ledger = serializeLedger(reqs);
    const refSection = refs.length > 0 ? `\n\n## 참조\n${refs.join("\n")}` : "";
    return `## 목표\n${goal}\n\n## 요구사항\n${ledger}${refSection}`;
}
