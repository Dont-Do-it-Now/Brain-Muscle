// Adapter 추상 계약 (04_EXECUTION.md)
import type { Mode } from "./policy.js";

export interface AdapterCapabilities {
  nativeModelSpec: boolean;   // Agent tool model 파라미터 지원
  nativeEffortSpec: boolean;  // Agent tool effort 파라미터 지원
  cancel: boolean;
  observe: boolean;
  resumeActive: boolean;
}

export interface TaskContract {
  id: string;
  goal: string;
  fileScope: string[];         // 읽기/쓰기 허용 경로
  permissions: "read" | "read-write";
  requirements: string[];
  verifyCommand: string | null;
  budgetUsd: number | null;    // null = 구독제, 비용 산정 불가
  resultSchema: Record<string, unknown>;
}

export interface TaskResult {
  taskId: string;
  status: "completed" | "failed" | "cancelled" | "budget_exceeded";
  changedFiles: string[];
  testsPassed: boolean | null;
  failures: string[];
  rationale: string;
  incomplete: string[];
  actualModel: string | null;  // 공식 메타데이터 확인된 경우만
  actualEffort: string | null;
}

export interface ResolvedModel {
  id: string;             // 실제 모델 ID
  source: "registry" | "unknown";
  effortSupported: boolean;
}

export interface Adapter {
  capabilities(): AdapterCapabilities;
  resolve(requested: string, mode: Mode): ResolvedModel | null;
  execute(task: TaskContract, model: ResolvedModel, effort: string | null): Promise<TaskResult>;
  cancel(taskId: string): Promise<void>;
  observe(taskId: string): AsyncIterable<string>;
  resumeActive(): Promise<string[]>; // 살아 있는 task ID 목록
}
