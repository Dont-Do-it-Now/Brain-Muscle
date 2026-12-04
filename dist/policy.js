// 모델 라우팅 정책 (03_ROUTING_POLICY.md)
import { tierFromId } from "./registry.js";
export const POLICIES = {
    1: {
        mode: 1,
        label: "Maximum Saving",
        allowedTiers: ["local", "haiku"],
        claudeEffort: "low",
        description: "추가 개입과 호출을 가장 적극적으로 줄임",
    },
    2: {
        mode: 2,
        label: "Economy",
        allowedTiers: ["haiku", "sonnet"],
        claudeEffort: "low",
        description: "비용과 품질의 균형을 위해 개입을 줄임",
    },
    3: {
        mode: 3,
        label: "Balanced",
        allowedTiers: ["haiku", "sonnet", "opus"],
        claudeEffort: "medium",
        description: "기본 개입 강도. 메인 모델과 effort를 임의로 바꾸지 않음",
    },
    4: {
        mode: 4,
        label: "Quality",
        allowedTiers: ["sonnet", "opus"],
        claudeEffort: "high",
        description: "품질 우선. 복잡한 판단은 메인 모델에 유지",
    },
    5: {
        mode: 5,
        label: "Maximum Quality",
        allowedTiers: ["sonnet", "opus"],
        claudeEffort: "high",
        description: "메인 모델 유지 우선. 자동 승격하지 않음",
    },
};
export function getPolicy(mode) {
    return POLICIES[mode];
}
export function isModelAllowed(mode, modelId) {
    const tier = tierFromId(modelId);
    return getPolicy(mode).allowedTiers.includes(tier);
}
export function parseMode(raw) {
    const n = parseInt(raw, 10);
    if (n >= 1 && n <= 5)
        return n;
    return null;
}
export function simpleModeToPolicy(simple) {
    return simple === "low" ? 2 : simple === "high" ? 4 : 3;
}
