import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { loadConfig, readScopedConfig, writeConfig } from "./config.mjs";
export async function runTui() {
  const config = loadConfig();
  const rl = readline.createInterface({ input, output });
  const language = config.language === "auto" ? (process.env.LANG?.toLowerCase().startsWith("ko") ? "ko" : "en") : config.language;
  const text = language === "ko"
    ? { title: "Brain & Muscle 설정", current: "현재 최적화 강도", resume: "자동 재개", mode: "최적화 강도 1~5 (Enter=유지): ", askResume: "자동 재개를 켤까요? (y/n, Enter=유지): ", saved: "설정을 저장했습니다." }
    : { title: "Brain & Muscle settings", current: "Optimization mode", resume: "Auto resume", mode: "Optimization mode 1-5 (Enter=keep): ", askResume: "Enable auto resume? (y/n, Enter=keep): ", saved: "Settings saved." };
  console.log(`${text.title}\n`);
  console.log(`${text.current}: ${config.mode}, ${text.resume}: ${config.resume.enabled ? "ON" : "OFF"}`);
  const project = readScopedConfig("project"); const mode = await rl.question(text.mode);
  if (/^[1-5]$/.test(mode)) project.mode = Number(mode);
  const resume = await rl.question(text.askResume);
  if (/^[yn]$/i.test(resume)) project.resume = { ...(config.resume || {}), ...(project.resume || {}), enabled: resume.toLowerCase() === "y" };
  writeConfig(project); rl.close(); console.log(text.saved);
}
