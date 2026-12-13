import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, isAbsolute, join, resolve } from "node:path";
import { build, Platform, Arch } from "electron-builder";
import { createManifest, desktopLayout, verifyBundle } from "../dist/bundle.js";

const require = createRequire(import.meta.url);
const metadata = require("../package.json");
const env = process.env;
delete env.STEP_5_API;
const { arch, platform } = process;
const layout = desktopLayout(platform, arch);
const planned = env.MISAKA_DESKTOP_LAYOUT && JSON.parse(env.MISAKA_DESKTOP_LAYOUT);
if ((process.argv[2] && process.argv[2] !== platform)
    || (planned && Object.entries(layout).some(([key, value]) => planned[key] !== value))) {
  throw new Error("The desktop plan must match the native build host");
}
const windows = platform === "win32";
const mac = platform === "darwin";
const agent = env.MISAKA_BUNDLE_DIR;
const web = resolve("../web/dist");
const output = env.MISAKA_OUTPUT_DIR;
if (!agent || !isAbsolute(agent) || !output || !isAbsolute(output)) {
  throw new Error("MISAKA_BUNDLE_DIR and MISAKA_OUTPUT_DIR must be absolute paths");
}
const version = env.MISAKA_AGENT_VERSION;
const guiCommit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
if (env.MISAKA_GUI_COMMIT && env.MISAKA_GUI_COMMIT !== guiCommit) {
  throw new Error("GUI revision differs from expected commit");
}
const manifest = createManifest({
  agent, web, guiVersion: metadata.version, guiCommit,
  agentVersion: version, agentCommit: env.MISAKA_AGENT_COMMIT
});
const target = join(output, `Misaka-Desktop-${version}-windows-x64-Setup.exe`);
if (existsSync(output) && readdirSync(output).length) throw new Error("Choose an empty output directory to preserve previous builds");
const encoded = JSON.stringify(manifest, null, 2) + "\n";
const slot = createHash("sha256").update(encoded).digest("hex").slice(0, 12);
mkdirSync(output, { recursive: true });
writeFileSync("dist/bundle.json", encoded, "utf8");

const config = {
  extends: resolve("electron-builder.yml"),
  extraMetadata: { version, misakaGuiVersion: metadata.version },
  directories: { output },
  artifactName: `Misaka-Desktop-${version}-${mac ? "macos-arm64" : "linux-x64"}.\${ext}`,
  // Copy before signing and before generating the DMG, deb and AppImage. File
  // globs for extraResources can silently omit modules or bundle notices.
  afterPack({ appOutDir, packager }) {
    const resources = packager.getResourcesDir(appOutDir);
    if (planned && resolve(resources) !== resolve(output, planned.unpacked, planned.resources)) {
      throw new Error("Unexpected native output layout");
    }
    rmSync(join(resources, "default_app.asar"), { force: true });
    for (const [from, to] of [[agent, "agent"], [web, "web"]]) {
      cpSync(from, join(resources, to), { recursive: true, errorOnExist: true, force: false });
    }
    for (const name of ["LICENSE", "NOTICE", "docs/provenance.md", "THIRD_PARTY_NOTICES.md"]) {
      cpSync(resolve("../..", name), join(resources, "notices", basename(name)));
    }
    verifyBundle({ manifest, resources, guiVersion: metadata.version, platform, arch });
  }
};
if (windows) delete config.artifactName;
// Optional air-gapped build. A cache hit must match the pinned Electron npm package.
if (env.MISAKA_ELECTRON_ZIP) {
  const name = `electron-v${metadata.devDependencies.electron}-${platform}-${arch}.zip`;
  const archive = env.MISAKA_ELECTRON_ZIP;
  const expected = require("electron/checksums.json")[name];
  if (basename(archive) !== name || createHash("sha256").update(readFileSync(archive)).digest("hex") !== expected) {
    throw new Error("Electron checksum mismatch");
  }
  config.electronDist = archive;
}
process.env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
const targets = windows ? Platform.WINDOWS.createTarget("dir", Arch.x64)
  : mac ? Platform.MAC.createTarget("dmg", Arch.arm64) : Platform.LINUX.createTarget(["deb", "AppImage"], Arch.x64);
await build({ config, targets, publish: "never" });
if (windows) {
  const payload = join(output, "win-unpacked");
  const compiler = env.MISAKA_NSIS_COMPILER ?? "makensis";
  if (compiler !== "makensis" && (!isAbsolute(compiler) || basename(compiler).toLowerCase() !== "makensis.exe")) {
    throw new Error("Invalid NSIS compiler path");
  }
  execFileSync(compiler, [
    "/V2", "/INPUTCHARSET", "UTF8",
    ...(env.MISAKA_COMPRESSION === "lzma" ? ["/DRELEASE_COMPRESSION"] : []),
    "/DAPP_VERSION=" + version, "/DSLOT=" + slot,
    "/DPAYLOAD=" + payload, "/DOUTPUT=" + target, "build/installer.nsi"
  ], { stdio: "inherit" });
}
writeFileSync(join(output, "bundle.json"), encoded, { flag: "wx" });
console.log(`Internal build (${layout.signature}): ${output}`);
