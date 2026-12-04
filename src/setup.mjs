import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { detectProviders } from "./providers.mjs";

const skillSource = fileURLToPath(new URL("../skills/bm-config/SKILL.md", import.meta.url));
function skillTarget(provider) {
  return provider === "codex"
    ? join(homedir(), ".codex", "skills", "brain-muscle", "SKILL.md")
    : join(homedir(), ".claude", "skills", "brain-muscle", "SKILL.md");
}
export function setup({ apply = false, remove = false } = {}) {
  const providers = detectProviders().filter((provider) => provider.installed);
  if (!providers.length) { console.log("설치된 Codex/Claude CLI를 찾지 못했습니다."); return; }
  console.log("Brain & Muscle 첫 실행 미리보기:");
  for (const provider of providers) {
    const target = skillTarget(provider.id);
    const exists = existsSync(target);
    console.log(`- ${provider.id}: Skill ${remove ? (exists ? "제거 검토" : "없음") : exists ? "유지" : "생성"} -> ${target}`);
    if (apply && !remove && !exists) { mkdirSync(dirname(target), { recursive: true, mode: 0o700 }); copyFileSync(skillSource, target); }
    if (remove && exists && readFileSync(target).equals(readFileSync(skillSource))) unlinkSync(target);
  }
  if (remove) console.log("내용이 B&M 원본과 같은 Skill만 제거했습니다. 수정된 파일과 hook 신뢰 설정은 변경하지 않았습니다.");
  else if (apply) console.log("새 Skill만 설치했습니다. 기존 파일과 hook 신뢰 설정은 변경하지 않았습니다.");
  else console.log("미리보기만 수행했습니다. 적용하려면 `bm setup --apply`를 사용하세요.");
}
