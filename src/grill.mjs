import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { replaceFile } from "./atomic.mjs";
import { storeOriginal } from "./context.mjs";
import { redact } from "./redact.mjs";

export const GRILL_SCHEMA = "bm.grill.session.v1";

export const GRILL_PROFILES = Object.freeze({
  quick: Object.freeze({ targetAmbiguity: 0.30, maxRounds: 3, maxQuestionsPerRound: 3 }),
  standard: Object.freeze({ targetAmbiguity: 0.20, maxRounds: 7, maxQuestionsPerRound: 4 }),
  deep: Object.freeze({ targetAmbiguity: 0.15, maxRounds: 12, maxQuestionsPerRound: 4 }),
});

export const DIMENSION_WEIGHTS = Object.freeze({
  goal: 0.25,
  constraints: 0.20,
  success_criteria: 0.20,
  edge_cases: 0.20,
  non_goals: 0.15,
});

const VALID_GROUNDING = new Set(["file", "requirement", "config", "user_answer"]);
const VALID_IMPACT = new Set(["high", "medium", "low"]);
const VALID_DOOR = new Set(["one_way", "two_way"]);

const SPECULATIVE_TERMS = [
  "kubernetes", "k8s", "microservice", "microservices", "마이크로서비스",
  "blockchain", "web3", "블록체인",
  "multi-region", "멀티리전", "sharding", "샤딩",
  "kafka", "federation", "graphql",
  "zero-downtime", "무중단 배포",
  "100m users", "1억", "억 단위",
  "multi-tenant", "멀티테넌트",
  "saml", "ldap", "sso", "i18n", "다국어",
];

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

function estimateTextTokens(text) {
  const bytes = Buffer.byteLength(String(text || ""), "utf8");
  return bytes ? Math.max(1, Math.ceil(bytes / 3.5)) : 0;
}

function boundText(text, maxChars, root, refs) {
  const str = redact(String(text || "").trim());
  if (str.length <= maxChars) return str;
  const saved = storeOriginal(str, root);
  if (refs) refs.push(saved.reference);
  return `${str.slice(0, maxChars - 1).trimEnd()}… [복구: ${saved.reference}]`;
}

function assertInsideRoot(root, targetPath) {
  const base = resolve(root);
  const resolved = resolve(targetPath);
  const rel = relative(base, resolved);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`export 경로는 프로젝트 내부여야 합니다: ${targetPath}`);
  }
  return resolved;
}

function sanitizeId(id) {
  const clean = String(id || "").trim().replace(/[^a-zA-Z0-9_-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return clean || `grill-${Date.now()}-${randomBytes(2).toString("hex")}`;
}

export function grillDir(root) {
  return join(root, ".bm", "grill");
}

function sessionPath(root, id) {
  return join(grillDir(root), `${sanitizeId(id)}.json`);
}

function latestPath(root) {
  return join(grillDir(root), "latest.json");
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function saveSession(root, state) {
  const dir = grillDir(root);
  ensureDir(dir);
  const path = sessionPath(root, state.id);
  const content = JSON.stringify(state, null, 2) + "\n";
  replaceFile(path, content);
  replaceFile(latestPath(root), JSON.stringify({ id: state.id, path, updated_at: state.updated_at }, null, 2) + "\n");
  return { path, state };
}

export function resolveSessionId(root, id) {
  if (id) return sanitizeId(id);
  const lp = latestPath(root);
  if (!existsSync(lp)) throw new Error("진행 중인 grill 세션이 없습니다. `bm grill init --goal \"<목표>\"`로 시작하세요.");
  const latest = JSON.parse(readFileSync(lp, "utf8"));
  if (!latest?.id) throw new Error("최신 grill 세션 정보를 읽을 수 없습니다.");
  return sanitizeId(latest.id);
}

export function loadGrillSession(root, id) {
  const resolvedId = resolveSessionId(root, id);
  const path = sessionPath(root, resolvedId);
  if (!existsSync(path)) throw new Error(`grill 세션을 찾을 수 없습니다: ${resolvedId}`);
  return { path, state: JSON.parse(readFileSync(path, "utf8")) };
}

export function computeAmbiguity(scores = {}) {
  let clarity = 0;
  const normalized = {};
  for (const [dim, weight] of Object.entries(DIMENSION_WEIGHTS)) {
    const score = clamp01(scores[dim] ?? 0);
    normalized[dim] = round4(score);
    clarity += weight * score;
  }
  return {
    scores: normalized,
    clarity: round4(clarity),
    ambiguity: round4(Math.max(0, 1 - clarity)),
  };
}

function normalizeText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text) {
  return new Set(normalizeText(text).split(" ").filter((token) => token.length >= 2));
}

function jaccardSimilarity(a, b) {
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  return intersection / (setA.size + setB.size - intersection);
}

function isDuplicateQuestion(text, existingTexts) {
  const norm = normalizeText(text);
  if (!norm) return false;
  for (const prev of existingTexts) {
    if (normalizeText(prev) === norm) return true;
    if (jaccardSimilarity(norm, prev) >= 0.85) return true;
  }
  return false;
}

function containsTerm(text, term) {
  if (/^[a-z0-9 -]+$/i.test(term)) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`, "i").test(text);
  }
  return text.toLowerCase().includes(term.toLowerCase());
}

function findSpeculativeTerm(question, evidence, contextText = "") {
  const qText = String(question || "");
  const allowedText = `${String(evidence || "")} ${String(contextText || "")}`;
  for (const term of SPECULATIVE_TERMS) {
    if (containsTerm(qText, term) && !containsTerm(allowedText, term)) {
      return term;
    }
  }
  return null;
}

function priorityScore(item) {
  const doorWeight = item.door === "one_way" ? 10 : 0;
  const impactWeight = item.impact === "high" ? 3 : item.impact === "medium" ? 2 : 1;
  return doorWeight + impactWeight;
}

/**
 * 후보 질문 배열에 근거 검증·YAGNI/헛소리 필터·중복 차단·Two-Way Door 자동 기본값·라운드 상한을 적용한다.
 */
export function filterQuestions(state, candidates = [], { yagniFilter = true } = {}) {
  const profile = GRILL_PROFILES[state?.profile] || GRILL_PROFILES.standard;
  const maxPerRound = profile.maxQuestionsPerRound;
  const existingTexts = [
    ...(state?.askedQuestions || []).map((q) => (typeof q === "string" ? q : q.question)),
    ...(state?.decisions || []).map((d) => `${d.topic || ""} ${d.decision || ""}`),
  ];
  const accepted = [];
  const rejected = [];
  const autoDefaults = [];
  const parkedCandidates = [];

  const normalizedItems = Array.isArray(candidates) ? candidates : [];
  for (const raw of normalizedItems) {
    const question = String(raw?.question || "").trim();
    const evidence = String(raw?.evidence || "").trim();
    const groundedBy = String(raw?.groundedBy || "").trim();
    const recommended = String(raw?.recommended || "").trim();
    const impact = VALID_IMPACT.has(raw?.impact) ? raw.impact : "medium";
    const door = VALID_DOOR.has(raw?.door) ? raw.door : "two_way";
    const dimension = Object.hasOwn(DIMENSION_WEIGHTS, raw?.dimension) ? raw.dimension : "goal";

    const item = {
      dimension,
      question,
      evidence,
      groundedBy,
      recommended,
      impact,
      door,
      ...(raw?.category ? { category: String(raw.category).trim() } : {}),
    };

    if (question.length < 10) {
      rejected.push({ ...item, reason: "missing_or_too_short_question" });
      continue;
    }
    if (evidence.length < 4) {
      rejected.push({ ...item, reason: "missing_evidence" });
      continue;
    }
    if (!VALID_GROUNDING.has(groundedBy)) {
      rejected.push({ ...item, reason: "invalid_grounding" });
      continue;
    }
    if (recommended.length < 2) {
      rejected.push({ ...item, reason: "missing_recommendation" });
      continue;
    }
    if (yagniFilter) {
      const decisionsContext = (state?.decisions || []).map((d) => `${d.topic || ""} ${d.decision || ""} ${d.evidence || ""}`).join(" ");
      const speculative = findSpeculativeTerm(question, evidence, `${state?.goal || ""} ${decisionsContext}`);
      if (speculative) {
        rejected.push({ ...item, reason: "speculative_overengineering", matchedTerm: speculative });
        parkedCandidates.push({ idea: question, reason: `YAGNI 필터(${speculative})` });
        continue;
      }
    }
    if (isDuplicateQuestion(question, [...existingTexts, ...accepted.map((q) => q.question)])) {
      rejected.push({ ...item, reason: "duplicate_question" });
      continue;
    }
    if (impact === "low" && door === "two_way") {
      autoDefaults.push({ ...item, reason: "low_impact_two_way_door" });
      continue;
    }
    accepted.push(item);
  }

  accepted.sort((a, b) => priorityScore(b) - priorityScore(a));
  const selected = accepted.slice(0, maxPerRound);
  const deferred = accepted.slice(maxPerRound);

  return {
    maxQuestionsPerRound: maxPerRound,
    accepted: selected,
    deferred,
    autoDefaults,
    rejected,
    parkedCandidates,
  };
}

export function initGrill(root, { goal, profile = "standard", id = "", scores = {} } = {}) {
  const cleanGoal = String(goal || "").trim();
  if (!cleanGoal) throw new Error("--goal이 필요합니다.");
  const selectedProfile = Object.hasOwn(GRILL_PROFILES, profile) ? profile : "standard";
  const cfg = GRILL_PROFILES[selectedProfile];
  const sessionId = sanitizeId(id || `grill-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${randomBytes(2).toString("hex")}`);
  const initial = computeAmbiguity({
    goal: 0.2,
    constraints: 0,
    success_criteria: 0,
    edge_cases: 0,
    non_goals: 0,
    ...scores,
  });
  const now = new Date().toISOString();
  const state = {
    schema: GRILL_SCHEMA,
    id: sessionId,
    goal: cleanGoal,
    profile: selectedProfile,
    targetAmbiguity: cfg.targetAmbiguity,
    maxRounds: cfg.maxRounds,
    maxQuestionsPerRound: cfg.maxQuestionsPerRound,
    round: 0,
    status: "in_progress",
    noProgressStreak: 0,
    scores: initial.scores,
    clarity: initial.clarity,
    ambiguity: initial.ambiguity,
    askedQuestions: [],
    decisions: [],
    nonGoals: [],
    openRisks: [],
    parkedIdeas: [],
    history: [],
    created_at: now,
    updated_at: now,
  };
  return saveSession(root, state);
}

export function readGrillStatus(root, id) {
  const { path, state } = loadGrillSession(root, id);
  return {
    path,
    id: state.id,
    goal: state.goal,
    profile: state.profile,
    status: state.status,
    round: state.round,
    maxRounds: state.maxRounds,
    remainingRounds: Math.max(0, state.maxRounds - state.round),
    clarity: state.clarity,
    ambiguity: state.ambiguity,
    targetAmbiguity: state.targetAmbiguity,
    noProgressStreak: state.noProgressStreak,
    scores: state.scores,
    counts: {
      decisions: state.decisions.length,
      nonGoals: state.nonGoals.length,
      openRisks: state.openRisks.length,
      parkedIdeas: state.parkedIdeas.length,
      askedQuestions: state.askedQuestions.length,
    },
    shouldContinue: state.status === "in_progress",
    updated_at: state.updated_at,
  };
}

function dedupeStrings(base, additions = []) {
  const seen = new Set(base.map((item) => normalizeText(item)));
  const out = [...base];
  for (const raw of additions) {
    const text = String(raw || "").trim();
    if (!text) continue;
    const key = normalizeText(text);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

function dedupeDecisions(base, additions = []) {
  const seen = new Set(base.map((d) => `${normalizeText(d.topic)}|${normalizeText(d.decision)}`));
  const out = [...base];
  for (const raw of additions) {
    const topic = String(raw?.topic || "").trim();
    const decision = String(raw?.decision || "").trim();
    if (!decision) continue;
    const key = `${normalizeText(topic)}|${normalizeText(decision)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      topic: topic || "결정",
      decision,
      ...(raw?.evidence ? { evidence: String(raw.evidence).trim() } : {}),
    });
  }
  return out;
}

export function recordGrillRound(root, payload = {}, id = "") {
  const { state } = loadGrillSession(root, id || payload.id);
  if (state.status === "completed" || state.status === "aborted") {
    throw new Error(`이미 종료된 세션입니다(${state.status}): ${state.id}`);
  }
  const prevAmbiguity = state.ambiguity;
  const mergedScores = { ...state.scores, ...(payload.scores || {}) };
  const computed = computeAmbiguity(mergedScores);
  const delta = round4(prevAmbiguity - computed.ambiguity);

  state.round += 1;
  state.scores = computed.scores;
  state.clarity = computed.clarity;
  state.ambiguity = computed.ambiguity;
  state.noProgressStreak = delta < 0.02 ? state.noProgressStreak + 1 : 0;

  const recoveryRefs = [];
  if (Array.isArray(payload.questions)) {
    for (const q of payload.questions) {
      const text = typeof q === "string" ? q.trim() : String(q?.question || "").trim();
      if (text) state.askedQuestions.push(boundText(text, 240, root, recoveryRefs));
    }
  }
  if (Array.isArray(payload.decisions)) {
    const bounded = payload.decisions.map((d) => ({
      ...d,
      decision: boundText(d?.decision, 240, root, recoveryRefs),
      ...(d?.evidence ? { evidence: boundText(d.evidence, 180, root, recoveryRefs) } : {}),
    }));
    state.decisions = dedupeDecisions(state.decisions, bounded);
  }
  if (Array.isArray(payload.nonGoals)) state.nonGoals = dedupeStrings(state.nonGoals, payload.nonGoals.map((v) => boundText(v, 180, root, recoveryRefs)));
  if (Array.isArray(payload.openRisks)) state.openRisks = dedupeStrings(state.openRisks, payload.openRisks.map((v) => boundText(v, 180, root, recoveryRefs)));
  if (Array.isArray(payload.parkedIdeas)) {
    const ideas = payload.parkedIdeas.map((p) => {
      const text = typeof p === "string" ? p : `${p.idea}${p.reason ? ` (${p.reason})` : ""}`;
      return boundText(text, 180, root, recoveryRefs);
    });
    state.parkedIdeas = dedupeStrings(state.parkedIdeas, ideas);
  }

  state.history.push({
    round: state.round,
    prevAmbiguity,
    ambiguity: state.ambiguity,
    delta,
    note: boundText(payload.note || "", 320, root, recoveryRefs),
    ...(recoveryRefs.length ? { recoveryRefs: [...new Set(recoveryRefs)] } : {}),
    at: new Date().toISOString(),
  });

  if (state.ambiguity <= state.targetAmbiguity) state.status = "ready_to_handoff";
  else if (state.round >= state.maxRounds) state.status = "max_rounds_reached";
  else if (state.noProgressStreak >= 2) state.status = "stalled";
  else state.status = "in_progress";

  state.updated_at = new Date().toISOString();
  return {
    ...saveSession(root, state),
    delta,
    shouldContinue: state.status === "in_progress",
  };
}

export function finishGrill(root, { id = "", status = "completed" } = {}) {
  if (!["completed", "aborted"].includes(status)) {
    throw new Error("finish --status는 completed 또는 aborted만 허용됩니다.");
  }
  const { state } = loadGrillSession(root, id);
  state.status = status;
  state.updated_at = new Date().toISOString();
  return saveSession(root, state);
}

export function listGrills(root) {
  const dir = grillDir(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json") && name !== "latest.json")
    .map((name) => {
      try {
        const s = JSON.parse(readFileSync(join(dir, name), "utf8"));
        return {
          id: s.id,
          goal: s.goal,
          profile: s.profile,
          status: s.status,
          round: s.round,
          maxRounds: s.maxRounds,
          ambiguity: s.ambiguity,
          targetAmbiguity: s.targetAmbiguity,
          updated_at: s.updated_at,
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
}

function stripRecoveryRef(text) {
  return String(text || "").replace(/\s*\[복구:\s*sha256:[a-f0-9]{64}\]/gi, "").trim();
}

export function formatGrillSpec(state, { compact = false } = {}) {
  if (compact) {
    const weakDims = Object.entries(DIMENSION_WEIGHTS)
      .map(([dim, weight]) => ({ dim, score: state.scores?.[dim] ?? 0, weight }))
      .sort((a, b) => a.score - b.score)
      .map((d) => `${d.dim}=${d.score.toFixed(2)}`)
      .join(", ");
    const lines = [
      `[BM Grill Compact] id=${state.id} status=${state.status} round=${state.round}/${state.maxRounds} ambiguity=${state.ambiguity}/${state.targetAmbiguity}`,
      `목표: ${state.goal}`,
      `차원: ${weakDims}`,
    ];
    if (state.decisions.length) {
      lines.push("결정:");
      for (const d of state.decisions) lines.push(`- ${d.topic}: ${stripRecoveryRef(d.decision)}`);
    }
    if (state.nonGoals.length) {
      lines.push("비목표:");
      for (const ng of state.nonGoals) lines.push(`- ${stripRecoveryRef(ng)}`);
    }
    if (state.openRisks.length) {
      lines.push("리스크:");
      for (const r of state.openRisks) lines.push(`- ${stripRecoveryRef(r)}`);
    }
    const last = state.history?.[state.history.length - 1];
    if (last?.note) lines.push(`최근: R${last.round} (Δ${last.delta}) ${stripRecoveryRef(last.note).slice(0, 120)}`);
    return lines.join("\n") + "\n";
  }

  const dimRows = Object.entries(DIMENSION_WEIGHTS).map(([dim, weight]) => {
    const score = state.scores?.[dim] ?? 0;
    return `| \`${dim}\` | ${Math.round(weight * 100)}% | ${score.toFixed(2)} | ${round4(weight * score).toFixed(4)} |`;
  }).join("\n");

  const decisions = state.decisions.length
    ? state.decisions.map((d, i) => `${i + 1}. **${d.topic}**: ${d.decision}${d.evidence ? ` _(근거: ${d.evidence})_` : ""}`).join("\n")
    : "- (아직 확정된 결정 없음)";
  const nonGoals = state.nonGoals.length ? state.nonGoals.map((item) => `- ${item}`).join("\n") : "- (명시된 비목표 없음)";
  const openRisks = state.openRisks.length ? state.openRisks.map((item) => `- ${item}`).join("\n") : "- (남은 리스크 없음)";
  const parkedIdeas = state.parkedIdeas.length ? state.parkedIdeas.map((item) => `- ${item}`).join("\n") : "- (보류된 아이디어 없음)";

  return `# Grill 스펙: ${state.goal}

- 세션 ID: \`${state.id}\`
- 프로필: \`${state.profile}\`
- 상태: \`${state.status}\`
- 라운드: ${state.round} / ${state.maxRounds}
- 최종 모호도: **${state.ambiguity}** (목표 <= ${state.targetAmbiguity}, 명확도 ${state.clarity})
- 업데이트: ${state.updated_at}

## 차원별 점수

| 차원 | 가중치 | 점수 (0–1) | 가중 기여 |
|---|---:|---:|---:|
${dimRows}

## 확정된 결정 (Decisions)

${decisions}

## 비목표 (Non-Goals / No-Gos)

${nonGoals}

## 남은 리스크 및 미확인 가정 (Open Risks)

${openRisks}

## 보류 아이디어 (YAGNI / Parked Ideas)

${parkedIdeas}

## 다음 단계 핸드오프

- \`bm-orchestrate\` 또는 \`bm-goal\` 실행 시 본 문서의 **확정된 결정**과 **비목표**를 제약 조건으로 전달한다.
`;
}

export function buildGrillContext(root, { id = "", storeRecovery = true } = {}) {
  const { state } = loadGrillSession(root, id);
  const rawTranscript = JSON.stringify({
    goal: state.goal,
    profile: state.profile,
    status: state.status,
    round: state.round,
    scores: state.scores,
    askedQuestions: state.askedQuestions,
    decisions: state.decisions,
    nonGoals: state.nonGoals,
    openRisks: state.openRisks,
    parkedIdeas: state.parkedIdeas,
    history: state.history,
  }, null, 2);
  const compactText = formatGrillSpec(state, { compact: true });
  const originalBytes = Buffer.byteLength(rawTranscript, "utf8");
  const compactBytes = Buffer.byteLength(compactText, "utf8");
  const savedBytes = Math.max(0, originalBytes - compactBytes);
  const originalEstimatedTokens = estimateTextTokens(rawTranscript);
  const compactEstimatedTokens = estimateTextTokens(compactText);
  const savedEstimatedTokens = Math.max(0, originalEstimatedTokens - compactEstimatedTokens);
  const recovery = storeRecovery && savedBytes > 0 ? storeOriginal(rawTranscript, root) : null;

  return {
    id: state.id,
    status: state.status,
    round: state.round,
    ambiguity: state.ambiguity,
    targetAmbiguity: state.targetAmbiguity,
    compactText,
    metrics: {
      originalBytes,
      compactBytes,
      savedBytes,
      byteReduction: originalBytes ? round4(savedBytes / originalBytes) : 0,
      originalEstimatedTokens,
      compactEstimatedTokens,
      savedEstimatedTokens,
      estimatedTokenReduction: originalEstimatedTokens ? round4(savedEstimatedTokens / originalEstimatedTokens) : 0,
    },
    ...(recovery ? { recoveryRef: recovery.reference } : {}),
  };
}

export function exportGrillSpec(root, { id = "", out = "", compact = false } = {}) {
  const { state } = loadGrillSession(root, id);
  const target = out
    ? assertInsideRoot(root, isAbsolute(out) ? out : resolve(root, out))
    : join(root, "docs", "specs", `grill-${state.id}${compact ? ".compact" : ""}.md`);
  ensureDir(dirname(target));
  const fullText = redact(formatGrillSpec(state, { compact: false }));
  const outputText = compact ? redact(formatGrillSpec(state, { compact: true })) : fullText;
  replaceFile(target, outputText, 0o644);
  const fullBytes = Buffer.byteLength(fullText, "utf8");
  const outputBytes = Buffer.byteLength(outputText, "utf8");
  return {
    path: target,
    id: state.id,
    status: state.status,
    ambiguity: state.ambiguity,
    compact,
    bytes: outputBytes,
    savedBytes: Math.max(0, fullBytes - outputBytes),
    estimatedTokens: estimateTextTokens(outputText),
  };
}
