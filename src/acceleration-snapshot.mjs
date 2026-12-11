import { basename, relative } from "node:path";
import { clipUtf8, walkWorkspace } from "./acceleration-files.mjs";

export function createSessionSnapshot({ cwd = process.cwd(), maxBytes = 1536 } = {}) {
  let files = [];
  try { files = walkWorkspace(cwd, { maxFiles: 250 }); } catch (error) { return { text: "", bytes: 0, skipped: true, evidence: [error.message] }; }
  const paths = files.slice(0, 40).map((path) => relative(cwd, path).replaceAll("\\", "/"));
  const scripts = files.filter((path) => /(^|[\\/])package\.json$/i.test(path)).slice(0, 4).map((path) => relative(cwd, path).replaceAll("\\", "/"));
  const content = [
    "[BM acceleration snapshot]",
    `workspace: ${basename(cwd)}`,
    `files_seen: ${files.length}${files.length >= 250 ? "+" : ""}`,
    scripts.length ? `package_manifests: ${scripts.join(", ")}` : "package_manifests: none",
    "top_paths:",
    ...paths.map((path) => `- ${path}`),
  ].join("\n");
  const clipped = clipUtf8(content, maxBytes);
  return { text: clipped.text, bytes: clipped.bytes, skipped: false, evidence: ["bounded_workspace_metadata", "no_file_contents"] };
}

export function sessionSnapshotOutput(host, snapshot) {
  if (!snapshot?.text) return null;
  if (host === "claude") return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: snapshot.text } };
  if (host === "codex") return { hookSpecificOutput: { hookEventName: "SessionStart", additional_context: snapshot.text } };
  return null;
}
