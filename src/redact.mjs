const NAME = "api[_-]?key|access[_-]?key|token|password|passwd|secret";
const QUOTED = new RegExp(`(["']?)(${NAME})\\1(\\s*[:=]\\s*)(["']?)([^"',;\\s}]+)\\4`, "gi");
const PLAIN = new RegExp(`(${NAME})(\\s*[:=]\\s*)(?!["']?\\[REDACTED\\](?:["'\\s,;]|$))([^\\s,;]+)`, "gi");
const KNOWN = /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{22,}|glpat-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|npm_[A-Za-z0-9]{36}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,})/g;
const URL_AUTH = /(https?:\/\/)[^:\s/@]+:[^@\s/]+@/gi;

// 알려진 형태의 비밀값만 가린다. 모든 비밀을 찾는다고 보장하지 않는다.
export function redact(text) {
  return String(text || "")
    .replace(URL_AUTH, "$1[REDACTED]@")
    .replace(QUOTED, "$1$2$1$3$4[REDACTED]$4")
    .replace(PLAIN, "$1$2[REDACTED]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi, "$1[REDACTED]")
    .replace(KNOWN, "[REDACTED]");
}
