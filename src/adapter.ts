// Adapter 추상 계약 (04_EXECUTION.md)
import type { Mode } from "./policy.js";

export interface AdapterCapabilities {
  // 이 어댑터의 execute() 경로가 실제로 전달할 수 있는지 나타낸다.
  // 호스트 UI/Agent tool이 지원한다는 사실만으로 true로 올리지 않는다.
  nativeModelSpec: boolean;
  nativeEffortSpec: boolean;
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
  // 설계 문서의 context/permissions 인자는 현재 런타임 계약에 아직 포함되지 않았다.
  // 호스트별 전달 경로가 검증되기 전까지는 이 현재 시그니처를 유지한다.
  execute(task: TaskContract, model: ResolvedModel, effort: string | null): Promise<TaskResult>;
  cancel(taskId: string): Promise<void>;
  observe(taskId: string): AsyncIterable<string>;
  resumeActive(): Promise<string[]>; // 살아 있는 task ID 목록
}
