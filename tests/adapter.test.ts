import { describe, it, expect, afterEach } from "@jest/globals";
import { ClaudeCodeAdapter, pickModel } from "../src/adapter-claude.js";
import { KNOWN_MODELS } from "../src/policy.js";

const adapter = new ClaudeCodeAdapter();

describe("ClaudeCodeAdapter.capabilities", () => {
  it("native model/effort spec 지원", () => {
    const cap = adapter.capabilities();
    expect(cap.nativeModelSpec).toBe(true);
    expect(cap.nativeEffortSpec).toBe(true);
  });

  it("cancel/observe/resumeActive 미지원", () => {
    const cap = adapter.capabilities();
    expect(cap.cancel).toBe(false);
    expect(cap.observe).toBe(false);
    expect(cap.resumeActive).toBe(false);
  });
});

describe("ClaudeCodeAdapter.resolve", () => {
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
  afterEach(() => { delete process.env.BM_MODEL; });

  it("BM_MODEL=sonnet, 모드 2 → Sonnet ID 반환", () => {
    process.env.BM_MODEL = KNOWN_MODELS.sonnet;
    expect(pickModel(2, "sonnet")).toBe(KNOWN_MODELS.sonnet);
  });

  it("BM_MODEL=opus, 모드 1 → null (차단)", () => {
    process.env.BM_MODEL = KNOWN_MODELS.opus;
    expect(pickModel(1, "opus")).toBeNull();
  });

  it("BM_MODEL=opus, 모드 3 → Opus ID 반환", () => {
    process.env.BM_MODEL = KNOWN_MODELS.opus;
    expect(pickModel(3, "opus")).toBe(KNOWN_MODELS.opus);
  });

  it("BM_MODEL 없음 → null", () => {
    expect(pickModel(3, "sonnet")).toBeNull();
  });
});
