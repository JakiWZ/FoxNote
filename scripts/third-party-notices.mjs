// Writes dist/THIRD-PARTY-NOTICES.txt: the licences of everything the installers
// carry (npm packages, Rust crates, llama.cpp). MIT, BSD, Apache, MPL and OFL all
// ask for them. Being in dist, it is inside the app on every system (Settings → Info).
// Runs at the end of `npm run build`.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const LICENCE_FILE = /^(licen[cs]es?|copying|notice|copyright|unlicense|ofl)([.\-_].*)?$/i;
// Replaced by src/lib/elkStub.ts at build time (see vite.config.ts).
const NOT_SHIPPED = new Set(["elkjs"]);

const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const licenceTexts = (dir) =>
  readdirSync(dir)
    .filter((f) => LICENCE_FILE.test(f) && statSync(join(dir, f)).isFile())
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf8").replaceAll("\r\n", "\n").trim());

function npmPackages() {
  const { packages } = json(join(ROOT, "package-lock.json"));
  return Object.entries(packages)
    .filter(([path, p]) => path && !p.dev && !p.devOptional && existsSync(join(ROOT, path)))
    .map(([path]) => {
      const dir = join(ROOT, path);
      const { name, version, license, repository } = json(join(dir, "package.json"));
      const url = typeof repository === "string" ? repository : repository?.url;
      return { name, version, licence: license, url, texts: licenceTexts(dir) };
    })
    .filter((p) => !NOT_SHIPPED.has(p.name));
}

function crates() {
  const host = execFileSync("rustc", ["--print", "host-tuple"], { encoding: "utf8" }).trim();
  const meta = JSON.parse(
    execFileSync(
      "cargo",
      ["metadata", "--format-version", "1", "--locked", "--filter-platform", host,
        "--manifest-path", join(ROOT, "src-tauri/Cargo.toml")],
      { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] }
    )
  );
  // Only what is linked in: no dev or build dependencies.
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const linked = new Set();
  const visit = (id) => {
    if (linked.has(id)) return;
    linked.add(id);
    for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) visit(d.pkg);
  };
  visit(meta.resolve.root);
  return meta.packages
    .filter((p) => linked.has(p.id) && p.source) // no source: our own crates
    .map((p) => ({
      name: p.name, version: p.version, licence: p.license, url: p.repository,
      texts: licenceTexts(join(p.manifest_path, "..")),
    }));
}

/** The engine's own licence and those of the libraries in its source tree. */
function engine() {
  const script = readFileSync(join(ROOT, "scripts/build-llama-server.sh"), "utf8");
  const tag = script.match(/^TAG=(\S+)$/m)[1];
  const src = join(ROOT, "src-tauri/target", `llama.cpp-${tag}`);
  if (!existsSync(src)) {
    // The CI checks build with an empty file in place of the engine.
    const bin = join(ROOT, "src-tauri/binaries");
    const real = existsSync(bin) && readdirSync(bin).some((f) => statSync(join(bin, f)).size > 0);
    if (real) throw new Error(`${src} is missing: the engine's licences cannot be included`);
    return [];
  }
  const texts = ["", "licenses", "vendor", "ui"].flatMap((part) => {
    const dir = join(src, part);
    if (!existsSync(dir)) return [];
    const dirs = part === "vendor" || part === "ui"
      ? readdirSync(dir, { recursive: true, withFileTypes: true })
          .filter((e) => e.isDirectory() && !join(e.parentPath, e.name).includes("node_modules"))
          .map((e) => join(e.parentPath, e.name))
      : [dir];
    return dirs.flatMap(licenceTexts);
  });
  return [{ name: "llama.cpp", version: tag, licence: "MIT", url: "https://github.com/ggml-org/llama.cpp", texts }];
}

const all = [...engine(), ...npmPackages(), ...crates()].sort((a, b) => (a.name < b.name ? -1 : 1));
// The same text (Apache-2.0, above all) is printed once, under every package that has it.
const byText = new Map();
for (const p of all) for (const t of new Set(p.texts)) byText.set(t, [...(byText.get(t) ?? []), p]);

const label = (p) => `${p.name} ${p.version}`;
const rule = "=".repeat(78);
const out = [
  "FoxNote includes the software listed here. Each one keeps its own licence.",
  "",
  ...all.map((p) => `${label(p)} | ${p.licence ?? "see its text below"} | ${p.url ?? ""}`.trimEnd()),
  "",
  ...[...byText].flatMap(([text, packages]) => [rule, packages.map(label).join(", "), rule, "", text, ""]),
].join("\n");
writeFileSync(join(ROOT, "dist/THIRD-PARTY-NOTICES.txt"), out);
const bare = all.filter((p) => !p.texts.length);
console.log(`third-party notices: ${all.length} packages, ${byText.size} texts, ${Math.round(out.length / 1024)} KB`);
if (bare.length) console.log(`no licence file in the package: ${bare.map((p) => `${label(p)} (${p.licence})`).join(", ")}`);
