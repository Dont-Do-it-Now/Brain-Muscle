import { describe, it, expect, afterEach } from "@jest/globals";
import { ClaudeCodeAdapter, pickModel } from "../src/adapter-claude.js";
import { KNOWN_MODELS } from "../src/policy.js";
import type { RegistryModelMetadata } from "../src/registry.js";

// 실제 호스트 조회 결과가 아닌, 명시적 metadata 주입 계약을 검증하는 합성 fixture다.
function declaredMetadataFixture(modelId: string, overrides: Partial<RegistryModelMetadata> = {}): RegistryModelMetadata {
  return {
    provider: "anthropic",
    modelId,
    lifecycle: "active",
    source: "https://synthetic.invalid/host-catalog",
    sourceKind: "host-catalog",
    lastCheckedAt: new Date().toISOString(),
    confidence: "host-catalog",
    ...overrides,
  };
}

const registryMetadata = [
  declaredMetadataFixture(KNOWN_MODELS.haiku),
  declaredMetadataFixture(KNOWN_MODELS.sonnet),
  declaredMetadataFixture(KNOWN_MODELS.opus),
];
const adapter = new ClaudeCodeAdapter(registryMetadata);
const initialBmModel = process.env.BM_MODEL;

describe("ClaudeCodeAdapter.capabilities", () => {
  it("독립 실행 경로에서 native model/effort를 주장하지 않음", () => {
    const cap = adapter.capabilities();
    expect(cap.nativeModelSpec).toBe(false);
    expect(cap.nativeEffortSpec).toBe(false);
  });

  it("cancel/observe/resumeActive 미지원", () => {
    const cap = adapter.capabilities();
    expect(cap.cancel).toBe(false);
    expect(cap.observe).toBe(false);
    expect(cap.resumeActive).toBe(false);
  });
});

describe("ClaudeCodeAdapter.resolve", () => {
	 it("명시 metadata가 없으면 null", () => {
	   expect(new ClaudeCodeAdapter().resolve(KNOWN_MODELS.sonnet, 3)).toBeNull();
	 });

	 it("타 provider metadata는 거부", () => {
	   const metadata = [declaredMetadataFixture(KNOWN_MODELS.sonnet, { provider: "openai" })];
	   expect(new ClaudeCodeAdapter(metadata).resolve(KNOWN_MODELS.sonnet, 3)).toBeNull();
	 });

	 it("오래된 metadata는 거부", () => {
	   const metadata = [declaredMetadataFixture(KNOWN_MODELS.sonnet, {
	     lastCheckedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
	   })];
	   expect(new ClaudeCodeAdapter(metadata).resolve(KNOWN_MODELS.sonnet, 3)).toBeNull();
	 });

	 it("출처와 신뢰도가 불일치한 metadata는 거부", () => {
	   const metadata = [declaredMetadataFixture(KNOWN_MODELS.sonnet, { confidence: "official-lifecycle-only" })];
	   expect(new ClaudeCodeAdapter(metadata).resolve(KNOWN_MODELS.sonnet, 3)).toBeNull();
	 });

	 it("빈 source metadata는 거부", () => {
	   const metadata = [declaredMetadataFixture(KNOWN_MODELS.sonnet, { source: "" })];
	   expect(new ClaudeCodeAdapter(metadata).resolve(KNOWN_MODELS.sonnet, 3)).toBeNull();
	 });

	 it("미래 시각 metadata는 거부", () => {
	   const metadata = [declaredMetadataFixture(KNOWN_MODELS.sonnet, {
	     lastCheckedAt: new Date(Date.now() + 60 * 1000).toISOString(),
	   })];
	   expect(new ClaudeCodeAdapter(metadata).resolve(KNOWN_MODELS.sonnet, 3)).toBeNull();
	 });

  it("unknown 모델 → null", () => {
    expect(adapter.resolve("unknown-xyz", 3)).toBeNull();
  });

  it("모드 2에서 Opus → null (차단)", () => {
    expect(adapter.resolve(KNOWN_MODELS.opus, 2)).toBeNull();
  });

  it("모드 3에서 Sonnet → 허용", () => {
    const r = adapter.resolve(KNOWN_MODELS.sonnet, 3);
    expect(r?.id).toBe(KNOWN_MODELS.sonnet);
    expect(r?.source).toBe("registry");
  });

  it("모드 1에서 Haiku → 허용", () => {
    const r = adapter.resolve(KNOWN_MODELS.haiku, 1);
    expect(r?.id).toBe(KNOWN_MODELS.haiku);
  });
});

describe("ClaudeCodeAdapter.execute", () => {
  it("독립 프로세스 실행 → throw", async () => {
    const r = adapter.resolve(KNOWN_MODELS.sonnet, 3)!;
    await expect(
      adapter.execute(
        { id: "t1", goal: "test", fileScope: [], permissions: "read",
          requirements: [], verifyCommand: null, budgetUsd: null, resultSchema: {} },
        r,
        "medium"
      )
    ).rejects.toThrow("훅 경유로만 지원");
  });
});

describe("ClaudeCodeAdapter.resumeActive", () => {
  it("빈 배열 반환", async () => {
    expect(await adapter.resumeActive()).toEqual([]);
  });
});

describe("pickModel", () => {
	 afterEach(() => {
	   if (initialBmModel === undefined) delete process.env.BM_MODEL;
	   else process.env.BM_MODEL = initialBmModel;
	 });

  it("BM_MODEL=sonnet, 모드 2 → Sonnet ID 반환", () => {
    process.env.BM_MODEL = KNOWN_MODELS.sonnet;
    expect(pickModel(2, "sonnet", registryMetadata)).toBe(KNOWN_MODELS.sonnet);
  });

  it("BM_MODEL=opus, 모드 1 → null (차단)", () => {
    process.env.BM_MODEL = KNOWN_MODELS.opus;
    expect(pickModel(1, "opus", registryMetadata)).toBeNull();
  });

  it("BM_MODEL=opus, 모드 3 → Opus ID 반환", () => {
    process.env.BM_MODEL = KNOWN_MODELS.opus;
    expect(pickModel(3, "opus", registryMetadata)).toBe(KNOWN_MODELS.opus);
  });

  it("BM_MODEL 없음 → null", () => {
    expect(pickModel(3, "sonnet", registryMetadata)).toBeNull();
  });

	 it("metadata가 없으면 BM_MODEL도 선택하지 않음", () => {
	   process.env.BM_MODEL = KNOWN_MODELS.sonnet;
	   expect(pickModel(3, "sonnet")).toBeNull();
	 });
});
