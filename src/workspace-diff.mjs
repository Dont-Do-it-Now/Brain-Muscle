import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TREE = /^[0-9a-f]{40,64}$/;
const IGNORE = "node_modules/\n.venv/\n__pycache__/\ndist/\nbuild/\ntarget/\n.next/\n.nuxt/\n.turbo/\n.pytest_cache/\n";

function git(root, args, env = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("GIT_")));
  const result = spawnSync("git", ["-c", "core.quotepath=false", "-c", "core.safecrlf=false", ...args], { cwd: root, env: { ...clean, ...env }, encoding: "utf8", windowsHide: true, timeout: 60000, maxBuffer: 64 * 1024 * 1024 });
  return result.status === 0 ? result.stdout : null;
}
function writeTree(root, env) {
  if (git(root, ["add", "-A", "--", ".", ":(exclude).bm", ":(exclude).omc"], env) === null) return null;
  const tree = git(root, ["write-tree"], env)?.trim();
  return TREE.test(tree || "") ? tree : null;
}

// 작업 전 상태를 임시 저장소에 기록한다. 사용자의 index, 커밋, 객체 저장소는 바꾸지 않는다.
// git이 없거나 실패하면 null이고, 검토자는 workspace를 직접 읽는다.
export function snapshotWorkspace(root) {
  const dir = mkdtempSync(join(tmpdir(), "bm-base-"));
  const paths = git(root, ["rev-parse", "--path-format=absolute", "--git-path", "index", "--git-path", "objects"])?.trim().split(/\r?\n/);
  let env;
  if (paths?.length === 2) {
    env = { GIT_INDEX_FILE: join(dir, "index"), GIT_OBJECT_DIRECTORY: join(dir, "objects"), GIT_ALTERNATE_OBJECT_DIRECTORIES: paths[1] };
    mkdirSync(env.GIT_OBJECT_DIRECTORY);
    if (existsSync(paths[0])) copyFileSync(paths[0], env.GIT_INDEX_FILE);
  } else {
    if (git(dir, ["init", "-q", "--bare", "repo"]) === null) { rmSync(dir, { recursive: true, force: true }); return null; }
    env = { GIT_DIR: join(dir, "repo"), GIT_WORK_TREE: root };
    mkdirSync(join(dir, "repo", "info"), { recursive: true });
    writeFileSync(join(dir, "repo", "info", "exclude"), IGNORE);
  }
  const tree = writeTree(root, env);
  if (!tree) { rmSync(dir, { recursive: true, force: true }); return null; }
  return { dir, env, tree };
}

// 기록한 시점 이후의 변경분. 코드는 요약하지 않으며, 너무 길면 파일 목록과 앞부분만 준다.
export function diffWorkspace(root, base, maxChars) {
  if (!base || !existsSync(base.dir)) return null;
  const tree = writeTree(root, base.env);
  if (!tree) return null;
  const diff = (...args) => git(root, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", ...args, base.tree, tree, "--", "."], base.env);
  const text = diff("-U15");
  if (text === null) return null;
  if (text.length <= maxChars) return text || "(바뀐 파일 없음)";
  return `${diff("--stat") || ""}\n${text.slice(0, maxChars)}\n(변경분이 길어 여기서 잘랐습니다. 나머지는 파일을 직접 읽으세요.)`;
}

export function dropSnapshot(base) { if (base?.dir) rmSync(base.dir, { recursive: true, force: true, maxRetries: 3 }); }
