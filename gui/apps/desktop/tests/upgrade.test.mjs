import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { migrateProfile, openVersion } from "../dist/upgrade.js";
import { childEnvironment } from "../dist/service-process.js";
import { test } from "node:test";
import assert from "node:assert/strict";
const installer = readFileSync(new URL("../build/installer.nsi", import.meta.url), "utf8");

function profileFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "旧版 用户 "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "MisakaHome");
  mkdirSync(home);
  const save = (dir, text) => writeFileSync(join(dir, "author.md"), text);
  const load = dir => readFileSync(join(dir, "author.md"), "utf8");
  save(home, "原稿");
  const current = "a".repeat(64);
  const next = "b".repeat(64);
  const handlers = {
    async migrate(source, candidate) {
      assert.notEqual(source, candidate);
      assert.notEqual(home, candidate);
      assert.equal(load(candidate), load(source));
    },
    async start() { return load(home); },
    async confirmRestore() { return false; }
  };
  return { root, home, save, load, handlers, current, next };
}

test("failed migration or startup restores the prior profile without writing to it", async t => {
  const { home, save, load, handlers, current, next } = profileFixture(t);
  assert.equal(await openVersion(home, current, handlers), "原稿");
  for (const failure of ["migrate", "start"]) {
    await assert.rejects(openVersion(home, next, {
      ...handlers,
      async migrate(source, candidate) {
        await handlers.migrate(source, candidate);
        save(candidate, "半完成");
        if (failure === "migrate") throw new Error("migration");
      },
      async start() { assert.equal(load(home), "半完成"); throw new Error("startup"); }
    }));
    assert.equal(load(home), "原稿");
    assert.equal(await openVersion(home, current, { ...handlers, migrate: assert.fail }), "原稿");
  }
});

test("an explicit rollback pairs an older build with its own data and retains newer drafts", async t => {
  const { home, save, load, handlers, current, next } = profileFixture(t);
  await openVersion(home, current, handlers);
  save(home, "正式原稿");
  await openVersion(home, next, handlers);
  save(home, "新版草稿");
  await assert.rejects(openVersion(home, current, handlers));
  assert.equal(load(home), "新版草稿");
  const restoring = { ...handlers, async confirmRestore() { return true; } };
  assert.equal(await openVersion(home, current, restoring), "正式原稿");
  assert.equal(await openVersion(home, next, restoring), "新版草稿");
});

test("an interrupted directory swap is unwound before opening a profile", async t => {
  const { root, home, save, handlers, current, next } = profileFixture(t);
  await openVersion(home, current, handlers);
  save(home, "旧文件");
  const archive = join(root, "profile-backups"), name = "1234567890123-12345678-1234-1234-1234-123456789012-" + current;
  const { renameSync } = await import("node:fs");
  renameSync(home, join(archive, name));
  writeFileSync(join(root, "profile-switch.json"), JSON.stringify({ name, next }));
  assert.equal(await openVersion(home, current, handlers), "旧文件");
  assert.equal(existsSync(join(root, "profile-switch.json")), false);
  writeFileSync(join(root, "profile-switch.json"), JSON.stringify({ name: "../outside", next }));
  await assert.rejects(openVersion(home, current, handlers));
  assert.ok(readdirSync(home).includes("author.md"));
});

test("real SQLite migration preserves receipts, project identity and unchanged external grants", {
  skip: !process.env.MISAKA_DEV_AGENT_DIR && "Native migration needs a local agent interpreter."
}, async t => {
  const { home, handlers, current, next } = profileFixture(t);
  const cwd = process.env.MISAKA_DEV_AGENT_DIR;
  const program = join(cwd, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const bundle = { cwd, program };
  const run = script => execFileSync(program, ["-I", "-B", "-c", script], {
    cwd, env: childEnvironment(bundle, home, process.env, true)
  }).toString().trim();
  run(`
from pathlib import Path
from misaka.config import home
from misaka.serve import workspaces
root = home.path("desktop")
project = root / "projects" / "中文项目"
project.mkdir(parents=True)
with workspaces.catalog(root) as db:
    db.execute("INSERT INTO projects VALUES('id','name','key','date',?,?)",
               (str(project), workspaces._identity(project)))
    db.execute("INSERT INTO projects VALUES('other','outside','out','date',?,'unchanged')",
               (str(home.home().parent / 'other'),))
    db.execute("CREATE TABLE markers (status TEXT)")
    db.execute("INSERT INTO markers VALUES ('unknown')")
`);
  const ops = { ...handlers, migrate: (from, candidate) => migrateProfile(bundle, home, from, candidate) };
  await openVersion(home, current, ops);
  await openVersion(home, next, ops);
  assert.equal(run(`
from misaka.config import home
from misaka.serve import workspaces
root = home.path("desktop")
assert workspaces.workspace_path(root, "id").name == "中文项目"
with workspaces.catalog(root) as db:
    assert db.execute("SELECT identity FROM projects WHERE id='other'").fetchone()[0] == "unchanged"
    print(db.execute("SELECT status FROM markers").fetchone()[0])
`), "unknown");
  const catalog = join(home, "state/desktop/workspaces.db");
  writeFileSync(catalog, "broken");
  await assert.rejects(openVersion(home, "c".repeat(64), ops), /migration/);
  assert.equal(readFileSync(catalog, "utf8"), "broken");
});

test("installer stages a distinct version and requires a successful health check before activation", () => {
  assert.match(installer, /RequestExecutionLevel user/);
  assert.match(installer, /\$LOCALAPPDATA\\Programs\\Misaka\\\$\{SLOT\}/);
  const probe = installer.indexOf("--misaka-verify-install");
  const activate = installer.indexOf('Rename "$INSTDIR" "${LOCATION}"');
  assert.ok(activate > probe && activate < installer.indexOf("CreateShortCut"));
  const firstLink = installer.indexOf("CreateShortCut");
  const register = installer.indexOf("WriteRegStr");
  assert.ok(probe > 0 && Math.min(firstLink, register) > probe);
  assert.match(installer.slice(probe, firstLink), /IfErrors/);
  assert.match(installer.slice(probe, firstLink), /Abort/);
  const activation = installer.slice(installer.indexOf("tryActivate:"), firstLink);
  assert.match(activation, /IntOp \$3 \$3 - 1/);
  assert.match(activation, /IfFileExists .* failed/);
  assert.match(activation, /IfErrors 0 activated/);
  assert.doesNotMatch(activation, /ExecWait/);
  assert.match(installer.slice(probe, firstLink), /StrCpy \$2 43/);
});

test("uninstaller removes app files only and leaves profiles and user projects alone", () => {
  const uninstall = installer.split('Section "Uninstall"')[1];
  assert.match(uninstall, /RMDir \/r "\$INSTDIR"/);
  assert.doesNotMatch(uninstall, /APPDATA|MISAKA_HOME|PROFILE|DOCUMENTS|\.misaka/i);
  assert.equal(uninstall.match(/RMDir \/r/g)?.length, 1);
});
