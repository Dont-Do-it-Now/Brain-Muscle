import { closeSync, fchmodSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";

let sequence = 0;
// 임시 파일에 쓴 뒤 바꿔치기한다. Windows에서는 백신·다른 reader 때문에 rename이 잠깐 실패할 수 있어 다시 시도한다.
export function replaceFile(path, content, mode = 0o600) {
  let temp, fd;
  // A previous process may have used the same PID. Claim a free name without
  // truncating existing files or following a pre-existing symlink.
  for (let attempt = 0; ; attempt += 1) {
    temp = `${path}.${process.pid}.${sequence += 1}.tmp`;
    try { fd = openSync(temp, "wx", mode); break; }
    catch (error) { if (error.code !== "EEXIST" || attempt >= 31) throw error; }
  }
  try {
    try {
      writeFileSync(fd, content);
      try { fchmodSync(fd, mode); } catch {}
    } finally { closeSync(fd); }
    renameRetry(temp, path);
  } catch (error) {
    try { rmSync(temp, { force: true }); } catch {}
    throw error;
  }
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
