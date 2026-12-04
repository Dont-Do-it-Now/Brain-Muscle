// Claude Code adapter (04_EXECUTION.md)
// 플랫폼 중립: BM_MODEL 환경변수로 모델 ID 수신
import type { Adapter, AdapterCapabilities, TaskContract, TaskResult, ResolvedModel } from "./adapter.js";
import type { Mode } from "./policy.js";
import { isModelAllowed, getPolicy } from "./policy.js";
import { detectModel, tierFromId, isKnown } from "./registry.js";
import type { RegistryModelMetadata } from "./registry.js";

export class ClaudeCodeAdapter implements Adapter {
  constructor(private readonly metadata: readonly RegistryModelMetadata[] = []) {}

  capabilities(): AdapterCapabilities {
    return {
      // ClaudeCodeAdapter.execute()는 독립 CLI 실행을 지원하지 않으므로
      // 호스트 Agent tool의 지원 여부를 이 어댑터 capability로 과장하지 않는다.
      nativeModelSpec: false,
      nativeEffortSpec: false,
      cancel: false,
      observe: false,
      resumeActive: false,
    };
  }

  resolve(requested: string, mode: Mode): ResolvedModel | null {
    if (!isKnown(requested, this.metadata, "anthropic")) return null;
    if (!isModelAllowed(mode, requested)) return null;
    const metadata = this.metadata.find((entry) => entry.modelId === requested && entry.provider === "anthropic");
    return {
      id: requested,
      source: "registry",
      effortSupported: Array.isArray(metadata?.supportedEfforts) && metadata.supportedEfforts.length > 0,
    };
  }

  async execute(_task: TaskContract, model: ResolvedModel, _effort: string | null): Promise<TaskResult> {
    throw new Error(
      `ClaudeCodeAdapter.execute는 Claude Code 세션 내 훅 경유로만 지원됩니다. ` +
        `독립 프로세스 직접 호출 미지원. 모델: ${model.id}`
    );
  }

  async cancel(_taskId: string): Promise<void> {
    throw new Error("cancel: Claude Code P0 미검증 — unsupported");
  }

  async *observe(_taskId: string): AsyncIterable<string> {
    throw new Error("observe: Claude Code P0 미검증 — unsupported");
  }

  async resumeActive(): Promise<string[]> {
    return [];
  }
}

// 현재 BM_MODEL의 tier가 preferTier와 일치하고 모드에서 허용되면 반환
export function pickModel(
  mode: Mode,
  preferTier: string,
  metadata: readonly RegistryModelMetadata[] = [],
): string | null {
  const id = detectModel();
  if (!id) return null;
  if (!isKnown(id, metadata, "anthropic")) return null;
  if (tierFromId(id) !== preferTier) return null;
  if (!isModelAllowed(mode, id)) return null;
  return id;
}
