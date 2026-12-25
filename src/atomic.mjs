import { chmodSync, renameSync, rmSync, writeFileSync } from "node:fs";

let sequence = 0;
// 임시 파일에 쓴 뒤 바꿔치기한다. Windows에서는 백신·다른 reader 때문에 rename이 잠깐 실패할 수 있어 다시 시도한다.
export function replaceFile(path, content, mode = 0o600) {
  const temp = `${path}.${process.pid}.${sequence += 1}.tmp`;
  try {
    writeFileSync(temp, content, { mode });
    try { chmodSync(temp, mode); } catch {}
    renameRetry(temp, path);
  } catch (error) { rmSync(temp, { force: true }); throw error; }
  return path;
}
export function renameRetry(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    try { return renameSync(from, to); }
    catch (error) {
      if (attempt >= 6 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 * 2 ** attempt);
    }
  }
}
