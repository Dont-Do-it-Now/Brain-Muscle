import { describe, it, expect } from "@jest/globals";
import { LocalAdapter } from "../src/adapter-local.js";

const loopbackEndpoint = { baseUrl: "http://127.0.0.1:11434", modelId: "llama3", allowRemote: false };
const remoteEndpoint = { baseUrl: "http://192.168.1.100:11434", modelId: "llama3", allowRemote: false };

describe("LocalAdapter.capabilities", () => {
  it("모두 false", () => {
    const cap = new LocalAdapter(loopbackEndpoint).capabilities();
    expect(cap.nativeModelSpec).toBe(false);
    expect(cap.cancel).toBe(false);
  });
});

describe("LocalAdapter.resolve", () => {
  it("모드 1에서 local → 허용", () => {
    const r = new LocalAdapter(loopbackEndpoint).resolve("local", 1);
    expect(r?.id).toBe("llama3");
  });

  it("모드 2에서 local → null (차단)", () => {
    expect(new LocalAdapter(loopbackEndpoint).resolve("local", 2)).toBeNull();
  });

  it("일치하지 않는 모델 ID → null", () => {
    expect(new LocalAdapter(loopbackEndpoint).resolve("other-model", 1)).toBeNull();
  });
});

describe("LocalAdapter.execute — 원격 endpoint 거부", () => {
  it("allowRemote false + 원격 URL → 즉시 실패", async () => {
    const adapter = new LocalAdapter(remoteEndpoint);
    const r = adapter.resolve("local", 1)!;
    // resolve도 null 반환 (모드 1에서만 local 허용이지만, 모델 ID 불일치로 null)
    // execute 직접 테스트를 위해 임시 resolve 구성
    const fakeModel = { id: "llama3", source: "registry" as const, effortSupported: false };
    await expect(
      adapter.execute(
        { id: "t1", goal: "test", fileScope: [], permissions: "read",
          requirements: [], verifyCommand: null, budgetUsd: null, resultSchema: {} },
        fakeModel,
        null
      )
    ).rejects.toThrow("원격 endpoint 거부");
  });
});

describe("LocalAdapter.execute — 연결 실패", () => {
  it("loopback 연결 불가 → failed 결과 반환 (throw 아님)", async () => {
    // 실제 연결 없는 loopback 포트
    const adapter = new LocalAdapter({ ...loopbackEndpoint, baseUrl: "http://127.0.0.1:19999" });
    const fakeModel = { id: "llama3", source: "registry" as const, effortSupported: false };
    const result = await adapter.execute(
      { id: "t1", goal: "test", fileScope: [], permissions: "read",
        requirements: [], verifyCommand: null, budgetUsd: null, resultSchema: {} },
      fakeModel,
      null
    );
    expect(result.status).toBe("failed");
    expect(result.failures.length).toBeGreaterThan(0);
  }, 5000);
});
