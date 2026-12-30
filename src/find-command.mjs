import { statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

// where.exe/which 실행(회당 100ms 이상) 대신 PATH를 직접 찾는다. 현재 폴더는 찾지 않는다.
export function findCommand(names, env = process.env) {
  const dirs = String(env.PATH ?? env.Path ?? "").split(delimiter).map((dir) => dir.replace(/^"|"$/g, "")).filter(isAbsolute);
  for (const name of names) for (const dir of dirs) {
    const path = join(dir, name);
    try {
      const stat = statSync(path);
      if (stat.isFile() && (process.platform === "win32" || stat.mode & 0o111)) return path;
    } catch {}
  }
  return null;
}

export function findCli(command) {
  return findCommand(process.platform === "win32" ? [`${command}.ps1`, `${command}.exe`, `${command}.cmd`, command] : [command]);
}
