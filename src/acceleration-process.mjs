import { spawn } from "node:child_process";

function redact(text) {
  return String(text || "")
    .replace(/(["']?)(api[_-]?key|token|password|secret)\1(\s*[:=]\s*)(["']?)([^"',;\s}]+)\4/gi, "$1$2$3$4[REDACTED]$4")
    .replace(/(api[_-]?key|token|password|secret)(\s*[:=]\s*)([^\s,;]+)/gi, "$1$2[REDACTED]");
}

export function runCommand(command, { cwd, timeoutSec = 30, signal, maxChars = 8800 } = {}) {
  if (!command || typeof command !== "object" || typeof command.command !== "string" || !command.command.trim()) throw new Error("검사 명령은 command가 필요합니다.");
  if (command.args !== undefined && (!Array.isArray(command.args) || command.args.some((arg) => typeof arg !== "string"))) throw new Error("검사 명령 args는 문자열 배열이어야 합니다.");
  return new Promise((resolve, reject) => {
    const child = spawn(command.command, command.args || [], { cwd, shell: false, windowsHide: true, signal });
    let stdout = ""; let stderr = ""; let settled = false;
    const timer = setTimeout(() => { if (!settled) child.kill(); }, Math.max(1, timeoutSec) * 1000);
    const finish = (value) => { if (settled) return; settled = true; clearTimeout(timer); resolve(value); };
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.once("error", (error) => { if (error.name === "AbortError") return finish({ status: "cancelled", code: null, stdout: "", stderr: redact(error.message) }); reject(error); });
    child.once("close", (code, closeSignal) => {
      const status = closeSignal ? "cancelled" : code === 0 ? "passed" : "failed";
      const output = redact(`${stdout}${stderr}`);
      finish({ status, code, signal: closeSignal, output: output.length > maxChars ? `${output.slice(0, maxChars)}\n[BM] output clipped` : output });
    });
  });
}

export async function runCommands(commands, options = {}) {
  const concurrency = Math.min(Math.max(Number(options.concurrency) || 1, 1), 8);
  const results = new Array(commands.length); let cursor = 0;
  const worker = async () => { while (cursor < commands.length) { const index = cursor; cursor += 1; results[index] = await runCommand(commands[index], options); } };
  await Promise.all(new Array(Math.min(concurrency, commands.length)).fill(null).map(() => worker()));
  return results;
}
