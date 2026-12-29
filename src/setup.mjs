import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { detectProviders } from "./providers.mjs";

const commands = ["orchestrate", "swarm", "status", "config", "goal"];
const source = (path) => fileURLToPath(new URL(path, import.meta.url));
// Claude Code는 /bm:<이름> 명령. Codex와 AGY는 namespace가 없어 bm-<이름> Skill이며 ~/.agents/skills를 함께 읽는다.
function installFiles(provider) {
  if (provider === "claude") return commands.map((name) => [source(`../user-commands/bm/${name}.md`), join(homedir(), ".claude", "commands", "bm", `${name}.md`)]);
  return [...commands.map((name) => `bm-${name}/SKILL.md`), "bm-orchestrate/references/acceleration-routing.md"]
    .map((path) => [source(`../user-skills/${path}`), join(homedir(), ".agents", "skills", ...path.split("/"))]);
}
export function setup({ apply = false, remove = false } = {}) {
  const providers = detectProviders().filter((provider) => provider.installed);
  if (!providers.length) { console.log("설치된 Codex/Claude/AGY CLI를 찾지 못했습니다."); return; }
  console.log("Brain & Muscle 첫 실행 미리보기:");
  // Codex와 AGY는 대상 경로가 같으므로 target 기준으로 한 번만 처리한다.
  const files = new Map(providers.flatMap((provider) => installFiles(provider.id).map(([from, to]) => [to, [from, provider.id === "claude" ? "claude" : "codex·agy"]])));
  for (const [target, [from, id]] of files) {
    const exists = existsSync(target); const same = exists && readFileSync(target).equals(readFileSync(from));
    console.log(`- ${id}: Skill ${remove ? (exists ? "제거 검토" : "없음") : exists ? (same ? "유지" : "유지(B&M 원본과 내용이 다름)") : "생성"} -> ${target}`);
    if (apply && !remove && !exists) { mkdirSync(dirname(target), { recursive: true, mode: 0o700 }); copyFileSync(from, target); }
    if (remove && same) unlinkSync(target);
  }
  if (remove) console.log("내용이 B&M 원본과 같은 Skill만 제거했습니다. 수정된 파일과 hook 신뢰 설정은 변경하지 않았습니다.");
  else if (apply) console.log("새 Skill만 설치했습니다. 기존 파일과 hook 신뢰 설정은 변경하지 않았습니다.");
  else console.log("미리보기만 수행했습니다. 적용하려면 `bm setup --apply`를 사용하세요.");
}
