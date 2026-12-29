// 같은 코딩 작업을 단일 모델과 orchestrate(구현 sonnet + 정리된 변경분 검토 opus)로 실행해 비용·시간·정답률을 비교한다.
// 실제 모델을 여러 번 호출하므로 사용량이 많이 든다.
// 사용법: node benchmarks/orchestrate-compare.mjs [반복 수=3] [결과 JSONL 경로] [과제,과제] [방식,방식]
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildRunArgs, eventsFromChild } from "../src/adapters.mjs";
import { orchestrateOnHost } from "../src/orchestrate-host.mjs";
import { swarmOnHost } from "../src/swarm.mjs";
import { complexTask } from "./complex-task.mjs";

const n = Number(process.argv[2] || 3); const log = process.argv[3];
const TIMEOUT = 30 * 60_000;
// BM_BENCH_HOST=agy면 AGY에서 Google Orchestrator까지 함께 비교하고, 비용 대신 5시간 한도 사용률을 기록한다.
const AGY = process.env.BM_BENCH_HOST === "agy"; const host = AGY ? "agy" : "claude";
const roles = AGY ? { brain: { model: "gemini-4-neon-low" }, muscle: { model: "gemini-4-hydrogen-medium" } } : { brain: { model: "opus", effort: null }, muscle: { model: "sonnet", effort: null } };

const tasks = {
  "new-module": {
    files: {},
    goal: `Create src/expr.mjs exporting evaluate(source, vars = {}) and class ExprError extends Error. Also create README.md documenting it. No dependencies; do not use eval or Function.
Grammar and rules:
- Numbers: 12, 3.5, .5, 1e3. Strings: single or double quoted, with \\\\ \\' \\" \\n escapes. Literals: true, false, null.
- Identifiers [A-Za-z_][A-Za-z0-9_]* read from vars, with member access a.b.c. Only own properties count. A missing variable or member throws ExprError.
- Operators from lowest to highest precedence: ternary ?: (right associative), ||, &&, == !=, < <= > >=, + -, * / %, unary ! and -, ** (right associative, binds tighter than unary minus on its left, so -2 ** 2 is -4, and 2 ** -1 is 0.5).
- == and != compare strictly without coercion. && and || short-circuit and return true or false. The ternary evaluates only the chosen branch.
- + adds two numbers or joins two strings; any other combination throws ExprError. Other arithmetic requires numbers. < <= > >= need two numbers or two strings. Division or modulo by zero throws ExprError.
- Functions: min(...), max(...) with at least one number, round(x, digits = 0) rounding half away from zero (round(1.005, 2) is 1.01, round(-2.5) is -3), len(string), upper(string), if(cond, a, b) evaluating only the chosen branch. An unknown function or wrong argument count throws ExprError.
- Every ExprError has a numeric property position: the 0-based index in source of the token that caused it. An unexpected end of input uses source.length.`,
    check: `import { evaluate as e, ExprError } from "./src/expr.mjs";
const err=(s,p,v)=>{try{e(s,v)}catch(x){return x instanceof ExprError&&(p===undefined||x.position===p)}return false};
export default [()=>e("1+2*3")===7,()=>e("(1+2)*3")===9,()=>e("-2 ** 2")===-4,()=>e("2 ** -1")===0.5,()=>e("2 ** 3 ** 2")===512,()=>e("10-4-3")===3,()=>e(".5+1e3")===1000.5,()=>e("'a'+\\"b\\"")==="ab",()=>e("'it\\\\'s'")==="it's",()=>e("a.b.c",{a:{b:{c:5}}})===5,()=>err("a.b",undefined,{a:{}}),()=>err("toString"),()=>err("a.constructor",undefined,{a:{}}),()=>e("1=='1'")===false,()=>e("1&&2")===true,()=>e("0||null")===false,()=>e("false&&missing")===false,()=>e("true||missing")===true,()=>e("true?1:missing")===1,()=>e("false?1:true?2:3")===2,()=>err("1+'a'"),()=>err("1/0"),()=>err("5%0"),()=>e("'a'<'b'")===true,()=>err("1<'b'"),()=>e("round(1.005,2)")===1.01,()=>e("round(-2.5)")===-3,()=>e("max(1,5,3)-min(4,2)")===3,()=>err("max()"),()=>e("if(true,1,missing)")===1,()=>e("upper('ab')+'c'")==="ABc",()=>e("len('abc')")===3,()=>err("nope(1)",0),()=>err("len()"),()=>err("1 +",3),()=>err("2 * foo",4),()=>err("1 2",2),()=>err("(1",2),()=>e("!true==false")===true,()=>e("7%4+1")===4];`,
  },
  "change-existing": {
    files: {
      "src/money.mjs": `export const cents = (value) => Math.round(value * 100);\nexport const format = (value) => (value / 100).toFixed(2);\n`,
      "src/catalog.mjs": `const items = new Map([["pen", { price: 199, category: "office" }], ["desk", { price: 24900, category: "furniture" }], ["lamp", { price: 3550, category: "furniture" }], ["book", { price: 1299, category: "books" }]]);\nexport function find(sku) {\n  const item = items.get(sku);\n  if (!item) throw new Error(\`unknown sku: \${sku}\`);\n  return item;\n}\n`,
      "src/order.mjs": `import { find } from "./catalog.mjs";\n\n// All amounts are integer cents.\nexport function createOrder(lines) {\n  return { lines: lines.map(({ sku, qty }) => ({ sku, qty, unit: find(sku).price })) };\n}\n\nexport function total(order) {\n  return order.lines.reduce((sum, line) => sum + line.unit * line.qty, 0);\n}\n`,
      "src/receipt.mjs": `import { format } from "./money.mjs";\nimport { total } from "./order.mjs";\n\nexport function receipt(order) {\n  const rows = order.lines.map((line) => \`\${line.sku} x\${line.qty} \${format(line.unit * line.qty)}\`);\n  return [...rows, \`TOTAL \${format(total(order))}\`].join("\\n");\n}\n`,
    },
    goal: `Extend this small order library. All amounts stay integer cents. Keep the existing exports and their behavior for orders without coupons, tax or refunds.
1. createOrder(lines, options = {}) accepts options.coupons and options.taxRate (a fraction such as 0.1, default 0). It throws an Error when qty is not a positive integer, or taxRate is not between 0 and 1. Lines with the same sku are merged at the position of the first one.
2. Coupons: { type: "percent", value, category? } and { type: "fixed", value, minSubtotal? }. Percent coupons apply first, in the given order, each to the already discounted amount of matching lines (all lines when category is absent); round each line's discount half up to a cent. Then fixed coupons (value in cents) apply in order, only when the original subtotal is at least minSubtotal, and never take the total below 0. Spread a fixed discount over lines in proportion to their current amount, rounding down, and give leftover cents one by one to the earliest lines that still have an amount left. An unknown coupon type throws an Error in createOrder.
3. Export breakdown(order) from src/order.mjs returning { subtotal, discount, tax, total, lines: [{ sku, qty, net, tax }] }. net is the line amount after discounts. Tax is computed per line on net, rounded half up. total is net plus tax over all lines. total(order) returns breakdown(order).total.
4. Export refund(order, sku, qty) from src/order.mjs returning the refunded cents (net plus tax) for those units, and recording it on the order. Refunding in several steps must add up exactly to the line's net plus tax: each refund equals round-down(lineTotal * refundedQtyAfter / qty) minus round-down(lineTotal * refundedQtyBefore / qty). Refunding more than remains, an unknown line, or a qty that is not a positive integer throws an Error and records nothing. breakdown and total do not change after refunds.
5. receipt(order) adds "DISCOUNT -x.xx" and "TAX x.xx" rows before TOTAL, each only when not zero. Item rows still show the amounts before discounts.`,
    check: `import { createOrder as c, total, breakdown as b, refund as r } from "./src/order.mjs"; import { receipt } from "./src/receipt.mjs";
const bad=(f)=>{try{f()}catch(x){return x instanceof Error}return false};const L=(...a)=>a.map(([sku,qty])=>({sku,qty}));
export default [()=>total(c(L(["pen",2],["book",1])))===1697,()=>receipt(c(L(["pen",2])))==="pen x2 3.98\\nTOTAL 3.98",()=>bad(()=>c(L(["pen",0]))),()=>bad(()=>c(L(["pen",1.5]))),()=>bad(()=>c(L(["pen",1]),{taxRate:2})),()=>bad(()=>c(L(["pen",1]),{coupons:[{type:"x",value:1}]})),()=>{const o=c(L(["pen",1],["book",1],["pen",2]));return b(o).lines.length===2&&b(o).lines[0].sku==="pen"&&b(o).lines[0].qty===3},
()=>b(c(L(["pen",1]),{coupons:[{type:"percent",value:50}]})).lines[0].net===99,()=>b(c(L(["desk",1],["pen",1]),{coupons:[{type:"percent",value:10,category:"furniture"}]})).total===22609,()=>b(c(L(["desk",1]),{coupons:[{type:"percent",value:10},{type:"percent",value:10}]})).total===20169,
()=>b(c(L(["pen",1]),{coupons:[{type:"fixed",value:500}]})).total===0,()=>b(c(L(["pen",1]),{coupons:[{type:"fixed",value:100,minSubtotal:200}]})).total===199,()=>b(c(L(["pen",1]),{coupons:[{type:"fixed",value:100,minSubtotal:199}]})).total===99,()=>b(c(L(["desk",1]),{coupons:[{type:"fixed",value:100,minSubtotal:24900},{type:"percent",value:50}]})).total===12350,
()=>{const x=b(c(L(["pen",1],["book",1],["lamp",1]),{coupons:[{type:"fixed",value:100}]}));return x.lines.map(l=>l.net).join()==="195,1273,3480"&&x.discount===100},()=>{const x=b(c(L(["pen",1],["book",1]),{taxRate:0.1}));return x.lines[0].tax===20&&x.lines[1].tax===130&&x.tax===150&&x.total===1648},()=>{const x=b(c(L(["pen",1],["book",1]),{taxRate:0.1}));return x.subtotal===1498&&x.discount===0},
()=>{const o=c(L(["pen",3]),{taxRate:0.1});return r(o,"pen",1)===219&&r(o,"pen",1)===219&&r(o,"pen",1)===219},()=>{const o=c(L(["pen",3]),{coupons:[{type:"fixed",value:97}]});return [1,1,1].map(q=>r(o,"pen",q)).join()==="166,167,167"},()=>{const o=c(L(["pen",2]));r(o,"pen",1);return bad(()=>r(o,"pen",2))&&r(o,"pen",1)===199},()=>bad(()=>r(c(L(["pen",1])),"book",1)),()=>bad(()=>r(c(L(["pen",1])),"pen",0)),()=>{const o=c(L(["pen",2]));r(o,"pen",1);return total(o)===398},
()=>receipt(c(L(["pen",1]),{coupons:[{type:"fixed",value:100}],taxRate:0.1}))==="pen x1 1.99\\nDISCOUNT -1.00\\nTAX 0.10\\nTOTAL 1.09",()=>receipt(c(L(["pen",1]),{taxRate:0.1}))==="pen x1 1.99\\nTAX 0.20\\nTOTAL 2.19"];`,
  },
};
tasks["complex-feature"] = complexTask;
// 서로 독립인 기능 3개를 한 번에 요청하는 monorepo 작업. swarm이 겨냥하는, 나눌 수 있는 큰 작업이다.
const parts = { expr: tasks["new-module"], order: tasks["change-existing"], taskboard: complexTask };
const inPackages = (build) => Object.assign({}, ...Object.entries(parts).map(([name, part]) => build(name, part)));
tasks.monorepo = {
  files: { "package.json": '{ "private": true, "type": "module", "scripts": { "test": "node --test" } }\n', ...inPackages((name, part) => Object.fromEntries(Object.entries({ "package.json": '{"type":"module"}\n', ...part.files }).map(([path, text]) => [`packages/${name}/${path}`, text]))) },
  goal: `This monorepo needs three independent features. Paths inside each section are relative to that package. Work in all three packages.\n\n${Object.entries(parts).map(([name, part]) => `## packages/${name}\n${part.goal}`).join("\n\n")}`,
  parts: Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, part.check])),
};
for (const task of Object.values(tasks)) task.goal += "\n\nAdd tests for the new behavior. `npm test` at the repository root must pass.";
if (process.argv[4]) for (const name of Object.keys(tasks)) if (!process.argv[4].split(",").includes(name)) delete tasks[name];
const arms = AGY ? { "carbon only": "gemini-4-carbon-low", "google orchestrator": "gemini-pro-orchestrator", "hydrogen only": "gemini-4-hydrogen-medium", orchestrate: null, swarm: null } : { "opus only": "opus", "sonnet only": "sonnet", orchestrate: null, swarm: null };
if (process.argv[5]) for (const name of Object.keys(arms)) if (!process.argv[5].split(",").includes(name)) delete arms[name];

function agyRun(args, cwd, signal, prompt = null) {
  return new Promise((done) => {
    const child = spawn("agy", args, { cwd, signal, stdio: [prompt === null ? "ignore" : "pipe", "pipe", "pipe"], windowsHide: true, env: { ...process.env, BM_INTERNAL_RUN_ID: "bench" } });
    if (prompt !== null) { child.stdin.on("error", () => {}); child.stdin.end(`${JSON.stringify({ event: "user", message: { content: prompt } })}\n`); }
    let out = ""; let err = ""; child.stdout.setEncoding("utf8"); child.stdout.on("data", (text) => { out += text; }); child.stderr.on("data", (text) => { err += text; });
    child.once("error", (error) => done({ code: null, out, err: String(error) })); child.once("close", (code) => done({ code, out, err }));
  });
}
// Gemini 한도의 남은 비율(%). 정수로만 나오므로 과제 하나의 차이는 거칠다.
async function agyQuota() {
  const { out } = await agyRun(["-p", "/usage"], tmpdir());
  const left = (label) => Number(out.match(new RegExp(`Gemini Models\\s+${label} Limit Remaining\\s+(\\d+)%`))?.[1] ?? NaN);
  return { week: left("Weekly"), fiveHour: left("Five Hour") };
}
function agyAdapter(calls) {
  return { provider: "agy", run: async function* (request, signal) {
    const { code, out, err } = await agyRun(buildRunArgs({ ...request, provider: "agy", prompt: "" }), request.cwd, signal, request.prompt);
    let value; try { value = JSON.parse(out.trim().split("\n").findLast((line) => line.includes('"event":"result"'))).result; } catch {}
    if (code !== 0 || value?.status !== "SUCCESS") { yield { type: "output", stream: "stderr", data: `${err}${out}`.slice(-2000) }; yield { type: "failed", errorKind: "unknown" }; return; }
    const u = value.usage; calls.push({ model: request.model, cost: 0, input: u.input_tokens + u.cache_read_tokens, cached: u.cache_read_tokens, output: u.output_tokens, models: [request.model] });
    yield { type: "output", stream: "stdout", data: value.response }; yield { type: "completed" };
  } };
}

function meteredAdapter(calls) {
  const { CLAUDECODE, CLAUDE_CODE_SESSION_ID, CLAUDE_CODE_ENTRYPOINT, BM_PROJECT_DIR, ...env } = process.env;
  return { provider: "claude", run: async function* (request, signal) {
    // 개인 설정·플러그인이 결과에 섞이지 않게 모든 방식에 같은 격리 옵션을 주고, 테스트 실행도 똑같이 허용한다.
    const child = spawn("claude", ["--setting-sources", "project", "--strict-mcp-config", "--allowedTools=Bash(npm test:*)", ...buildRunArgs({ ...request, provider: "claude", prompt: "" })], { cwd: request.cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: { ...env, BM_INTERNAL_RUN_ID: request.runId || "bench" } });
    child.stdin.on("error", () => {}); child.stdin.end(request.prompt);
    for await (const event of eventsFromChild(child, "claude", signal)) {
      if (event.type === "output" && event.data.startsWith("{")) {
        const value = JSON.parse(event.data);
        if (value.type === "result") { const u = value.usage; calls.push({ model: request.model, cost: value.total_cost_usd, input: u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens, output: u.output_tokens, models: Object.keys(value.modelUsage || {}) }); }
      }
      yield event;
    }
  } };
}

function grade(cwd, check) {
  writeFileSync(join(cwd, "bm-check.mjs"), check);
  writeFileSync(join(cwd, "bm-grade.mjs"), `const {default:t}=await import("./bm-check.mjs");const failed=[];t.forEach((f,i)=>{let ok=false;try{ok=f()===true}catch{}if(!ok)failed.push(i)});console.log(JSON.stringify({total:t.length,failed}))`);
  const result = spawnSync(process.execPath, ["bm-grade.mjs"], { cwd, encoding: "utf8", timeout: 40_000 });
  try { return JSON.parse(result.stdout.trim().split("\n").at(-1)); } catch { return { total: null, failed: ["load"], error: String(result.stderr).slice(0, 300) }; }
}

async function once(taskName, arm, round) {
  const task = tasks[taskName]; const cwd = mkdtempSync(join(tmpdir(), "bm-orch-")); const calls = []; const quotaBefore = AGY ? await agyQuota() : null; const started = Date.now(); let status; let extra = {};
  try {
    for (const [name, text] of Object.entries({ "package.json": '{ "type": "module", "scripts": { "test": "node --test" } }\n', ".bm/config.json": JSON.stringify({ orchestrator: { review: { enabled: true, maxReworks: 1 }, hosts: { [host]: roles } } }), ...task.files })) { mkdirSync(dirname(join(cwd, name)), { recursive: true }); writeFileSync(join(cwd, name), text); }
    const adapter = AGY ? agyAdapter(calls) : meteredAdapter(calls);
    if (arms[arm]) for await (const event of adapter.run({ model: arms[arm], cwd, prompt: task.goal, permissionPolicy: "workspace-write" }, AbortSignal.timeout(TIMEOUT))) status = event.type;
    else { const run = await (arm === "swarm" ? swarmOnHost : orchestrateOnHost)({ goal: task.goal, host, root: cwd, check: { command: "npm", args: ["test"] }, adapters: { [host]: adapter }, signal: AbortSignal.timeout(TIMEOUT) }); status = run.status; extra = { stages: run.stages, reviewRound: run.reviewRound, workers: run.workers, outside: run.outside, error: run.error }; }
  } catch (error) { status = `error: ${error.message.slice(0, 300)}`; }
  const seconds = (Date.now() - started) / 1000; const score = task.parts
    ? Object.entries(task.parts).map(([name, check]) => ({ name, ...grade(join(cwd, "packages", name), check) })).reduce((all, part) => ({ total: all.total + (part.total || 0), failed: [...all.failed, ...part.failed.map((id) => `${part.name}:${id}`)] }), { total: 0, failed: [] })
    : grade(cwd, task.check);
  try { rmSync(cwd, { recursive: true, force: true, maxRetries: 5 }); } catch {}
  const sum = (key) => calls.reduce((total, call) => total + call[key], 0);
  const quotaAfter = AGY ? await agyQuota() : null;
  const row = { task: taskName, arm, round, status, seconds, quotaBefore, quotaAfter, cost: sum("cost"), input: sum("input"), output: sum("output"), score, ...extra, calls };
  if (log) appendFileSync(log, `${JSON.stringify(row)}\n`);
  console.error(`${taskName} | ${arm} #${round} | ${status} | ${AGY ? `5h ${quotaBefore.fiveHour}→${quotaAfter.fiveHour}% week ${quotaAfter.week}%` : `$${row.cost.toFixed(3)}`} | ${seconds.toFixed(0)}s | failed ${score.failed.length}/${score.total}`);
  return row;
}

const rows = [];
// 동시에 돌리면 서로 시간에 영향을 주므로 하나씩 실행하고, 회차마다 순서를 바꾼다.
for (let round = 1; round <= n; round += 1) for (const task of Object.keys(tasks)) {
  const names = Object.keys(arms);
  for (let i = 0; i < names.length; i += 1) {
    const row = await once(task, names[(i + round) % names.length], round); rows.push(row);
    if (row.quotaAfter && !(row.quotaAfter.fiveHour > 12 && row.quotaAfter.week > 40)) { console.error("AGY 한도가 부족해 멈춥니다."); process.exit(3); }
  }
}
const median = (values) => { const s = [...values].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
console.log("| Task | Setup | Cost (median) | Seconds (median) | Input tokens (median) | Output tokens (median) | Checks passed | Perfect runs |\n|---|---|---:|---:|---:|---:|---:|---:|");
for (const task of Object.keys(tasks)) for (const arm of Object.keys(arms)) {
  const group = rows.filter((row) => row.task === task && row.arm === arm); const total = Math.max(...group.map((row) => row.score.total || 0));
  const passed = group.reduce((sum, row) => sum + (row.score.total ? row.score.total - row.score.failed.length : 0), 0);
  console.log(`| ${task} | ${arm} | $${median(group.map((r) => r.cost)).toFixed(3)} | ${median(group.map((r) => r.seconds)).toFixed(0)} | ${median(group.map((r) => r.input))} | ${median(group.map((r) => r.output))} | ${passed}/${total * group.length} | ${group.filter((r) => r.score.total && !r.score.failed.length).length}/${group.length} |`);
}
