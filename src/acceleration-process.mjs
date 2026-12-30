import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { findCommand } from "./find-command.mjs";
import { redact } from "./redact.mjs";

const WINDOWS = process.platform === "win32";
const MAX_OUTPUT = 4_000_000;

// Windows의 npm·yarn 등은 .cmd라서 shell 없이 바로 실행할 수 없다.
export function spawnTarget(command, args = [], cwd = process.cwd()) {
  if (!WINDOWS) return { command, args, options: {} };
  const hasPath = /[\\/]/.test(command);
  const names = /\.(exe|com|cmd|bat)$/i.test(command) ? [command] : [".exe", ".com", ".cmd", ".bat"].map((ext) => command + ext);
  const path = hasPath ? names.map((name) => resolve(cwd, name)).find((name) => existsSync(name)) : findCommand(names);
  if (!path || !/\.(cmd|bat)$/i.test(path)) return { command: path || command, args, options: {} };
  const tool = path.match(/[\\/](npm|npx)\.cmd$/i)?.[1].toLowerCase();
  const script = tool && join(dirname(path), "node_modules", "npm", "bin", `${tool}-cli.js`);
  if (script && existsSync(script)) return { command: process.execPath, args: [script, ...args], options: {} };
  // cmd.exe가 해석하는 문자는 안전하게 넘길 방법이 shim마다 달라 거부한다.
  const unsafe = args.find((arg) => /["%&|<>^\r\n]/.test(arg));
  if (unsafe !== undefined) throw new Error(`Windows .cmd 명령에는 " % & | < > ^ 문자가 든 인자를 넘길 수 없습니다: ${unsafe.slice(0, 80)}`);
  const line = [path, ...args].map((arg) => `"${arg.replace(/\\+$/, "$&$&")}"`).join(" ");
  return { command: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], options: { windowsVerbatimArguments: true } };
}

// 손자 프로세스까지 끝낸다. POSIX에서는 detached로 띄운 process group을 대상으로 한다.
export function killTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (WINDOWS) {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => child.kill());
    return;
  }
  const kill = (signal) => { try { process.kill(-child.pid, signal); } catch { child.kill(signal); } };
  kill("SIGTERM");
  setTimeout(() => { if (child.exitCode === null && child.signalCode === null) kill("SIGKILL"); }, 3000).unref();
}

// 출력이 아주 길면 앞과 뒤만 남긴다. 한도의 두 배에서 자르므로 chunk마다 복사하지 않는다.
function collector(stream) {
  let text = "";
  const trim = () => `${text.slice(0, MAX_OUTPUT / 2)}\n[BM] ... output truncated ...\n${text.slice(-MAX_OUTPUT / 2)}`;
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => { text += chunk; if (text.length > MAX_OUTPUT * 2) text = trim(); });
  return () => (text.length > MAX_OUTPUT ? trim() : text);
}

// 실행 실패도 결과로 돌려준다. status: passed | failed | timeout | cancelled
export function runCommand(command, { cwd, timeoutSec = 30, signal } = {}) {
  if (!command || typeof command !== "object" || typeof command.command !== "string" || !command.command.trim()) throw new Error("검사 명령은 command가 필요합니다.");
  if (command.args !== undefined && (!Array.isArray(command.args) || command.args.some((arg) => typeof arg !== "string"))) throw new Error("검사 명령 args는 문자열 배열이어야 합니다.");
  return new Promise((done) => {
    if (signal?.aborted) return done({ status: "cancelled", code: null, output: "" });
    let child; let ended = null;
    try {
      const target = spawnTarget(command.command, command.args || [], cwd);
      child = spawn(target.command, target.args, { cwd, shell: false, windowsHide: true, detached: !WINDOWS, stdio: ["ignore", "pipe", "pipe"], ...target.options });
    } catch (error) { return done({ status: "failed", code: null, output: redact(error.message) }); }
    const stdout = collector(child.stdout); const stderr = collector(child.stderr);
    const stop = (reason) => { ended ||= reason; killTree(child); };
    const abort = () => stop("cancelled");
    const safeTimeoutSec = Number.isFinite(Number(timeoutSec)) && Number(timeoutSec) > 0 ? Number(timeoutSec) : 30;
    const timer = setTimeout(() => stop("timeout"), Math.max(1, safeTimeoutSec) * 1000);
    signal?.addEventListener("abort", abort, { once: true });
    const finish = (value) => { clearTimeout(timer); signal?.removeEventListener("abort", abort); done(value); };
    child.once("error", (error) => finish({ status: "failed", code: null, output: redact(error.message) }));
    child.once("close", (code, closeSignal) => finish({ status: ended || (closeSignal ? "cancelled" : code === 0 ? "passed" : "failed"), code, signal: closeSignal, output: redact(`${stdout()}${stderr()}`) }));
  });
}

export async function runCommands(commands, options = {}) {
  const concurrency = Math.min(Math.max(Number(options.concurrency) || 1, 1), 8);
  const results = new Array(commands.length); let cursor = 0;
  const worker = async () => { while (cursor < commands.length) { const index = cursor; cursor += 1; results[index] = await runCommand(commands[index], options); } };
  await Promise.all(Array.from({ length: Math.min(concurrency, commands.length) }, worker));
  return results;
}
