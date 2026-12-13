import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Codec = Pick<Electron.SafeStorage, "encryptString" | "decryptString">;
export function protectedStorage(storage: Electron.SafeStorage, platform: string): Codec | null {
  try {
    if (!storage.isEncryptionAvailable()) return null;
    if (platform === "linux" && !["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"]
      .includes(storage.getSelectedStorageBackend())) return null;
    return storage;
  } catch { return null; }
}
type Rows = Record<string, string>;
const maxBytes = 4 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const id = (s: unknown) => typeof s === "string" && /^[a-zA-Z0-9_-]{1,256}$/.test(s) && s.length !== 43;
const secret = /(?:\bBearer\s+\S+|\bsk-[\w-]{12,}|\b(?:STEP_5_API|api[_-]?key|authorization|managerToken)\s*["']?\s*[:=]|(?:^|[^\w-])[\w-]{43}(?![\w-]))/i;

function valid(key: string, value: string): boolean {
  if (typeof key !== "string" || key.length > 540 || typeof value !== "string"
    || value.length > 32000 || secret.test(value)) return false;
  if (key === "misaka:theme") return !value || /^(?:(?:codex|forest|claude)-)?(?:light|dark)$/.test(value);
  if (key === "misaka:density") return !value || ["compact", "standard", "comfortable"].includes(value);
  if (key === "misaka:sidebar") return !value || value === "open" || value === "closed";
  if (key === "misaka:workspace") return !value || id(value);
  if (key === "misaka:view") {
    if (!value) return true;
    const data = JSON.parse(value);
    return data && Object.keys(data).length === 2 && ["session", "study", "desk"].includes(data.kind) && id(data.id);
  }
  const parts = key.split(":");
  if (parts.length === 3 && parts[0] === "misaka" && parts[1] === "archive" && id(parts[2])) {
    if (!value) return true;
    const sessions = JSON.parse(value);
    return Array.isArray(sessions) && sessions.length <= 512 && sessions.every(id);
  }
  if ((parts.length === 2 && ["pending", "research"].includes(parts[0]!))
    || (parts.length === 3 && parts[0] === "research" && parts[1] === "run")) {
    return id(parts.at(-1)) && (!value || uuid.test(value));
  }
  if (parts.length !== 4 || !id(parts[1]) || !(
    (parts[2] === "home" && parts[3] === "") ||
    ((parts[2] === "session" || parts[2] === "study") && id(parts[3]))
  )) return false;
  if (parts[0] === "draft" || (parts[0] === "queue" && parts[2] === "session")) return true;
  if (parts[0] !== "choice" && !(parts[0] === "queuechoice" && parts[2] === "session")) return false;
  if (!value) return true;
  const data = JSON.parse(value);
  return data && Object.keys(data).every(k => k === "mode" || k === "sourceIds")
    && (data.mode === undefined || ["extract", "input", "research"].includes(data.mode))
    && Array.isArray(data.sourceIds) && data.sourceIds.length <= 12 && data.sourceIds.every(id);
}

export function workspaceFile(directory: string, home: string) {
  const canonical = realpathSync.native(home);
  const profile = process.platform === "win32" ? canonical.toLowerCase() : canonical;
  const hash = createHash("sha256").update(profile).digest("hex");
  return join(directory, "workspace-" + hash + ".bin");
}

// No paths or storage namespace are chosen by the renderer. One shell owns
// the file and processes changes serially. On Windows SafeStorage uses DPAPI.
export class DesktopState {
  private readonly file: string;
  private rows: Rows = {};
  constructor(directory: string, home: string, private codec?: Codec | null) {
    this.file = workspaceFile(directory, home);
    if (codec === null) return; // Packaged, but no secure key store. Never downgrade an existing file.
    try {
      const stat = lstatSync(this.file);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 2 * maxBytes) return;
      const bytes = readFileSync(this.file);
      const raw = JSON.parse(codec ? codec.decryptString(bytes) : bytes.toString("utf8"));
      const entries = Object.entries<string>(raw);
      if (entries.length <= 512 && entries.every(([k, v]) => valid(k, v))) this.rows = Object.fromEntries(entries);
    } catch { /* A missing, incompatible or corrupt cache must not block startup. */ }
  }

  load(): Rows { return { ...this.rows }; }

  save(key: string, value: string) {
    const invalid = new Error("此项无法保存在本机草稿中。");
    try { if (!valid(key, value)) throw invalid; } catch { throw invalid; }
    const next = this.load();
    if (value) next[key] = value;
    else delete next[key];
    const text = JSON.stringify(next);
    if (Object.keys(next).length > 512 || Buffer.byteLength(text) > maxBytes) throw invalid;
    if (this.codec === null) { this.rows = next; return; }
    const temp = this.file + "." + randomUUID() + ".tmp";
    try {
      const bytes = this.codec ? this.codec.encryptString(text) : Buffer.from(text);
      writeFileSync(temp, bytes, { flag: "wx", mode: 0o600, flush: true });
      renameSync(temp, this.file);
      this.rows = next;
    } catch {
      try { rmSync(temp, { force: true }); } catch {}
      throw new Error("无法保存本机草稿。");
    }
  }
}
