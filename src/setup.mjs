import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { detectProviders } from "./providers.mjs";

const commands = ["orchestrate", "swarm", "status", "config", "goal", "grill"];
const source = (path) => fileURLToPath(new URL(path, import.meta.url));
// Claude Code는 /bm:<이름> 명령. Codex와 AGY는 namespace가 없어 bm-<이름> Skill이며 ~/.agents/skills를 함께 읽는다.
function installFiles(provider, home = homedir()) {
  if (provider === "claude") return commands.map((name) => [source(`../user-commands/bm/${name}.md`), join(home, ".claude", "commands", "bm", `${name}.md`)]);
  return [...commands.map((name) => `bm-${name}/SKILL.md`), "bm-orchestrate/references/acceleration-routing.md"]
    .map((path) => [source(`../user-skills/${path}`), join(home, ".agents", "skills", ...path.split("/"))]);
}
export function inspectSetup({ providers = detectProviders().filter((p) => p.installed), home = homedir() } = {}) {
  const entries = new Map();
  for (const provider of providers) {
    const label = provider.id === "claude" ? "claude" : "codex·agy";
    for (const [from, to] of installFiles(provider.id, home)) {
      if (entries.has(to)) continue;
      const exists = existsSync(to);
      const same = exists && readFileSync(to).equals(readFileSync(from));
      entries.set(to, { target: to, from, provider: label, exists, same, status: !exists ? "missing" : same ? "up_to_date" : "outdated" });
    }
  }
  const items = [...entries.values()];
  return {
    items,
    missingCount: items.filter((item) => item.status === "missing").length,
    outdatedCount: items.filter((item) => item.status === "outdated").length,
    upToDateCount: items.filter((item) => item.status === "up_to_date").length,
  };
}
export function setup({ apply = false, update = false, remove = false, providers, home = homedir() } = {}) {
  const installed = providers || detectProviders().filter((provider) => provider.installed);
  if (!installed.length) { console.log("설치된 Codex/Claude/AGY CLI를 찾지 못했습니다."); return { missingCount: 0, outdatedCount: 0, updated: 0, created: 0, removed: 0 }; }
  const plan = inspectSetup({ providers: installed, home });
  console.log("Brain & Muscle Skill 설치 상태:");
  let created = 0; let updated = 0; let removed = 0;
  for (const item of plan.items) {
    const label = remove
      ? (item.exists ? (item.same ? "제거" : "유지(수정됨)") : "없음")
      : item.status === "missing" ? "생성"
        : item.status === "up_to_date" ? "유지"
          : update ? "업데이트(.bak 백업)" : "유지(구버전/수정됨 -> --update로 갱신)";
    console.log(`- ${item.provider}: ${label} -> ${item.target}`);
    if (apply && !remove && item.status === "missing") {
      mkdirSync(dirname(item.target), { recursive: true, mode: 0o700 });
      copyFileSync(item.from, item.target);
      created += 1;
    } else if (update && !remove && item.status === "outdated") {
      copyFileSync(item.target, `${item.target}.bak`);
      copyFileSync(item.from, item.target);
      updated += 1;
    } else if (remove && item.same) {
      unlinkSync(item.target);
      removed += 1;
    }
  }
  if (remove) console.log("내용이 B&M 원본과 같은 Skill만 제거했습니다. 수정된 파일과 hook 신뢰 설정은 변경하지 않았습니다.");
  else if (update) console.log(`새 Skill ${created}개 설치, 기존 Skill ${updated}개 업데이트(.bak 백업 생성). hook 신뢰 설정은 변경하지 않았습니다.`);
  else if (apply) console.log(`새 Skill ${created}개 설치 완료.${plan.outdatedCount ? ` 구버전/수정된 Skill ${plan.outdatedCount}개는 \`bm setup --update\`로 백업 후 갱신할 수 있습니다.` : ""}`);
  else console.log(`미리보기(신규 ${plan.missingCount}, 갱신 대상 ${plan.outdatedCount}, 최신 ${plan.upToDateCount}). 설치: \`bm setup --apply\`, 갱신: \`bm setup --update\``);
  return { ...plan, created, updated, removed };
}
