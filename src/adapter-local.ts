// Local LLM adapter (04_EXECUTION.md, P5)
// Ollama / LM Studio / llama.cpp OpenAI 호환 endpoint
// 기본 loopback만. 원격 endpoint는 명시 동의. 자동 다운로드 금지.
import type { Adapter, AdapterCapabilities, TaskContract, TaskResult, ResolvedModel } from "./adapter.js";
import type { Mode } from "./policy.js";
import { isModelAllowed } from "./policy.js";

export interface LocalEndpoint {
  baseUrl: string;    // 기본값: http://127.0.0.1:11434 (Ollama)
  modelId: string;    // 로컬 모델 식별자
  allowRemote: boolean; // 원격 endpoint 명시 동의 필요
}

const LOOPBACK_HOSTS = ["127.0.0.1", "localhost", "::1"];

function isLoopback(url: string): boolean {
  try {
    const u = new URL(url);
    return LOOPBACK_HOSTS.some((h) => u.hostname === h);
  } catch {
    return false;
  }
}

export class LocalAdapter implements Adapter {
  constructor(private endpoint: LocalEndpoint) {}

  capabilities(): AdapterCapabilities {
    return {
      nativeModelSpec: false,  // 로컬 모델 지정은 endpoint 설정으로
      nativeEffortSpec: false,
      cancel: false,
      observe: false,
      resumeActive: false,
    };
  }

  resolve(requested: string, mode: Mode): ResolvedModel | null {
    // 로컬 모델은 "local" tier만 모드 1에서 허용
    if (!isModelAllowed(mode, "local")) return null;
    if (requested !== "local" && requested !== this.endpoint.modelId) return null;
    return { id: this.endpoint.modelId, source: "registry", effortSupported: false };
  }

  private validateEndpoint(): void {
    if (!this.endpoint.allowRemote && !isLoopback(this.endpoint.baseUrl)) {
      throw new Error(
        `원격 endpoint 거부: ${this.endpoint.baseUrl} — allowRemote: true 명시 동의 필요`
      );
    }
  }

  async execute(task: TaskContract, model: ResolvedModel, _effort: string | null): Promise<TaskResult> {
    this.validateEndpoint();

    // OpenAI 호환 /v1/chat/completions 호출
    const url = `${this.endpoint.baseUrl}/v1/chat/completions`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: model.id,
          messages: [{ role: "user", content: task.goal }],
          stream: false,
        }),
      });
    } catch (e) {
      return {
        taskId: task.id,
        status: "failed",
        changedFiles: [],
        testsPassed: null,
        failures: [`로컬 LLM 연결 실패: ${(e as Error).message}`],
        rationale: "local unavailable — fallback 또는 중단 필요",
        incomplete: [task.goal],
        actualModel: null,
        actualEffort: null,
      };
    }

    if (!response.ok) {
      return {
        taskId: task.id,
        status: "failed",
        changedFiles: [],
        testsPassed: null,
        failures: [`HTTP ${response.status}`],
        rationale: "로컬 LLM 오류 응답",
        incomplete: [task.goal],
        actualModel: model.id,
        actualEffort: null,
      };
    }

    const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content ?? "";

    return {
      taskId: task.id,
      status: "completed",
      changedFiles: [],
      testsPassed: null, // 로컬 LLM은 검증 명령 실행 별도 처리
      failures: [],
      rationale: content,
      incomplete: [],
      actualModel: model.id,
      actualEffort: null,
    };
  }

  async cancel(_taskId: string): Promise<void> {
    throw new Error("cancel: local adapter 미지원");
  }

  async *observe(_taskId: string): AsyncIterable<string> {
    throw new Error("observe: local adapter 미지원");
  }

  async resumeActive(): Promise<string[]> {
    return [];
  }
}

// Ollama 연결 가능 여부 확인 (tool calling 검증 미포함 — P5 smoke test 별도)
export async function probeOllama(baseUrl = "http://127.0.0.1:11434"): Promise<boolean> {
  if (!isLoopback(baseUrl)) return false;
  try {
    const r = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(2000) });
    return r.ok;
  } catch {
    return false;
  }
}
