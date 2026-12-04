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
        actualModel: null,
        actualEffort: null,
      };
    }

    let data: unknown;
    try {
      data = await response.json() as unknown;
    } catch (e) {
      return {
        taskId: task.id,
        status: "failed",
        changedFiles: [],
        testsPassed: null,
        failures: [`로컬 LLM 응답 JSON 파싱 실패: ${(e as Error).message}`],
        rationale: "로컬 LLM 응답 metadata 확인 불가",
        incomplete: [task.goal],
        actualModel: null,
        actualEffort: null,
      };
    }
    const isRecord = (value: unknown): value is Record<string, unknown> =>
      typeof value === "object" && value !== null && !Array.isArray(value);
    const responseFailure = (reason: string): TaskResult => ({
      taskId: task.id,
      status: "failed",
      changedFiles: [],
      testsPassed: null,
      failures: [reason],
      rationale: "로컬 LLM 작업 결과를 사용할 수 없음",
      incomplete: [task.goal],
      actualModel: null,
      actualEffort: null,
    });
    const choices = isRecord(data) ? data.choices : null;
    const first = Array.isArray(choices) ? choices[0] : null;
    const message = isRecord(first) ? first.message : null;
    if (!isRecord(message)) return responseFailure("로컬 LLM 응답의 choices[0].message가 없습니다");
    if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
      return responseFailure("로컬 LLM tool call 응답은 현재 adapter에서 지원하지 않습니다");
    }
    if (typeof message.content !== "string") {
      return responseFailure("로컬 LLM 응답의 message.content 형식이 올바르지 않습니다");
    }
    if (!message.content.trim()) {
      return responseFailure("로컬 LLM 응답은 유효하지만 작업 결과 텍스트가 비어 있습니다");
    }
    const content = message.content;
    const actualModel = isRecord(data) && typeof data.model === "string" && data.model.trim()
      ? data.model.trim()
      : null;

    return {
      taskId: task.id,
      status: "completed",
      changedFiles: [],
      testsPassed: null, // 로컬 LLM은 검증 명령 실행 별도 처리
      failures: [],
      rationale: content,
      incomplete: [],
      actualModel,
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
