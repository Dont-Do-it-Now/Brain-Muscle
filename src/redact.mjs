const NAME = "api[_-]?key|access[_-]?key|token|password|passwd|secret";
// Match complete quoted values, including escaped delimiters and spaces.
// The alternatives consume either an escape or one non-quote/non-backslash
// character. A truncated quoted value consumes the remaining text before any
// unquoted single-token match; an unknown boundary must not expose its tail.
const ASSIGNMENT = new RegExp(String.raw`(["']?)(${NAME})\1(\s*[:=]\s*)("(?:\\[\s\S]|[^"\\])+"|'(?:\\[\s\S]|[^'\\])+'|"(?:\\[\s\S]|[^"\\])*(?:\\)?(?![\s\S])|'(?:\\[\s\S]|[^'\\])*(?:\\)?(?![\s\S])|[^"',;\s}]+)`, "gi");
const PLAIN = new RegExp(`(${NAME})(\\s*[:=]\\s*)(?!["']?\\[REDACTED\\](?:["'\\s,;]|$))([^\\s,;]+)`, "gi");
const KNOWN = /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{22,}|glpat-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|npm_[A-Za-z0-9]{36}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,})/g;
const URL_AUTH = /((?:https?|postgres(?:ql)?|mysql|mariadb|rediss?|mongodb(?:\+srv)?|amqps?):\/\/)[^:\s/@]+:[^@\s/]+@/gi;

// Authorization schemes in explicit header fields, including short Bearer values.
const AUTH_HEADER = /((?:^|[\s{,'"])[\x27"]?(?:proxy-)?authorization[\x27"]?[ \t]*[:=][ \t]*[\x27"]?(?:basic|bearer)[ \t]+)[A-Za-z0-9._~+/-]+=*/gim;

// Cookie values can include several unrelated credentials and attributes.
// Redact the complete explicit header, rather than guessing cookie names.
// Keep JSON and shell quoting intact; do not match X-Cookie or prose.
const COOKIE_JSON = /((?:"(?:set-)?cookie"|'(?:set-)?cookie')[ \t]*:[ \t]*)("(?:\\[\s\S]|[^"\\])+"|'(?:\\[\s\S]|[^'\\])+')/gi;
const COOKIE_JSON_ARRAY = /("(?:set-)?cookie"[ \t]*:[ \t]*)(\[\s*(?:"(?:\\[\s\S]|[^"\\])*"\s*,\s*)*"(?:\\[\s\S]|[^"\\])*"\s*\])/gi;
const COOKIE_RAW = /(^[ \t]*(?:[<>][ \t]*)?(?:set-)?cookie[ \t]*:[ \t]*)\S[^\r\n]*/gim;
const COOKIE_SHELL = /((?:^|[ \t])(?:-H|--header)(?:[ \t]+|=))("(?:set-)?cookie[ \t]*:[ \t]*(?:\\[\s\S]|[^"\\])+"|'(?:set-)?cookie[ \t]*:[ \t]*(?:\\[\s\S]|[^'\\])+')/gim;
// Tool output can stop mid-header. Scan only explicit cookie boundaries; if
// a quoted value/array runs to EOF, redact its entire unknowable remainder.
const COOKIE_BOUNDARY = /(?:"(?:set-)?cookie"|'(?:set-)?cookie')[ \t]*:[ \t]*(["'\[])|(?:^|[ \t])(?:-H|--header)(?:[ \t]+|=)(["'])(?:set-)?cookie[ \t]*:[ \t]*/gim;
function quotedEnd(text, start, quote) {
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === quote) return i + 1;
  }
  return -1;
}
function incompleteCookieArray(text, start) {
  let at = start;
  const skipSpace = () => { while (at < text.length && /\s/.test(text[at])) at += 1; };
  for (;;) {
    skipSpace();
    if (at === text.length) return true;
    if (text[at] === "]") return false;
    if (text[at] !== '"') return false;
    at = quotedEnd(text, at + 1, '"');
    if (at < 0) return true;
    skipSpace();
    if (at === text.length) return true;
    if (text[at] !== ",") return false;
    at += 1;
  }
}
function redactTruncatedCookies(text) {
  for (const match of text.matchAll(COOKIE_BOUNDARY)) {
    const marker = match[1] || match[2];
    const start = match.index + match[0].length;
    if (marker === "[") {
      if (incompleteCookieArray(text, start)) return text.slice(0, start) + '"[REDACTED]"]';
    } else if (quotedEnd(text, start, marker) < 0) {
      return text.slice(0, start) + '[REDACTED]' + marker;
    }
  }
  return text;
}
function redactCookies(text) {
  if (!/cookie/i.test(text)) return text;
  return redactTruncatedCookies(text
    .replace(COOKIE_JSON_ARRAY, (_, prefix, values) =>
      prefix + values.replace(/"(?:\\[\s\S]|[^"\\])+"/g, '"[REDACTED]"'))
    .replace(COOKIE_JSON, (_, prefix, value) => `${prefix}${value[0]}[REDACTED]${value[0]}`)
    .replace(COOKIE_SHELL, (_, prefix, value) => {
      const colon = value.indexOf(":");
      const header = /^.*?:[ \t]*/.exec(value.slice(0, -1))?.[0] || value.slice(0, colon + 1);
      return `${prefix}${header}[REDACTED]${value[0]}`;
    })
    .replace(COOKIE_RAW, "$1[REDACTED]"));
}

// 알려진 형태의 비밀값만 가린다. 모든 비밀을 찾는다고 보장하지 않는다.
export function redact(text) {
  return redactCookies(String(text || ""))
    .replace(URL_AUTH, "$1[REDACTED]@")
    .replace(AUTH_HEADER, "$1[REDACTED]")
    .replace(ASSIGNMENT, (_, keyQuote, name, separator, value) => {
      const quote = value[0] === '"' || value[0] === "'" ? value[0] : "";
      return `${keyQuote}${name}${keyQuote}${separator}${quote}[REDACTED]${quote}`;
    })
    .replace(PLAIN, "$1$2[REDACTED]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi, "$1[REDACTED]")
    .replace(KNOWN, "[REDACTED]");
}
