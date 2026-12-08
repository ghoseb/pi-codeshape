// Release: bump the package version, regenerate CHANGELOG.md with git-cliff,
// commit both, and tag the commit. Pushing and publishing stay manual.
//
//   pnpm release [--dry-run] [patch | minor | major | <x.y.z>]
//
// Without a version, git-cliff picks the next one from the conventional
// commits since the last tag (a feature bumps minor, a fix patch, a breaking
// change major). Before the first tag, the default is the version in
// package.json, so the first release tags what is already there.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const positional = args.filter((arg) => arg !== "--dry-run");
if (positional.length > 1) {
  fail("usage: pnpm release [--dry-run] [patch | minor | major | <x.y.z>]");
}
const requested = positional[0];

function run(command: string, commandArgs: ReadonlyArray<string>, inherit = false): string {
  const output: string | null = execFileSync(command, commandArgs, {
    encoding: "utf8",
    stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
  });
  return (output ?? "").trim();
}

function fail(message: string): never {
  process.stderr.write(`release: ${message}\n`);
  process.exit(1);
}

function writeOut(message: string): void {
  process.stdout.write(`${message}\n`);
}

type Version = readonly [number, number, number];

function parse(version: string): Version | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) {
    return undefined;
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compare(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function format(version: Version): string {
  return version.join(".");
}

function isPackageJson(value: unknown): value is { version: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "version" in value &&
    typeof value.version === "string"
  );
}

const packageFile = "package.json";
const rawPkg: unknown = JSON.parse(readFileSync(packageFile, "utf8"));
if (!isPackageJson(rawPkg)) {
  fail("package.json must be a JSON object with a string version");
}
const pkg = rawPkg;
const currentVersionStr = pkg.version;
const current =
  parse(currentVersionStr) ?? fail(`package.json version ${currentVersionStr} is not x.y.z`);

const tagNames = run("git", ["tag", "--list", "v*"])
  .split("\n")
  .filter((tagName) => tagName.length > 0);
const parsedTags: Array<Version> = [];
for (const tagName of tagNames) {
  const parsed = parse(tagName);
  if (parsed !== undefined) {
    parsedTags.push(parsed);
  }
}
parsedTags.sort(compare);
const latestTag = parsedTags.at(-1);

function nextVersion(): Version {
  const base = latestTag ?? current;
  switch (requested) {
    case undefined: {
      if (latestTag === undefined) {
        return current;
      }
      const bumped = parse(run("pnpm", ["exec", "git-cliff", "--bumped-version"]));
      return bumped ?? fail("git-cliff did not return a version");
    }
    case "patch": {
      return [base[0], base[1], base[2] + 1];
    }
    case "minor": {
      return [base[0], base[1] + 1, 0];
    }
    case "major": {
      return [base[0] + 1, 0, 0];
    }
    default: {
      return parse(requested) ?? fail(`${requested} is not patch, minor, major or x.y.z`);
    }
  }
}

const next = nextVersion();
const tag = `v${format(next)}`;

if (tagNames.includes(tag)) {
  fail(`tag ${tag} already exists`);
}
if (latestTag !== undefined && compare(next, latestTag) <= 0) {
  fail(`${tag} is not after the latest tag v${format(latestTag)}`);
}
if (compare(next, current) < 0) {
  fail(`${tag} is before the package version ${currentVersionStr}`);
}

if (dryRun) {
  writeOut(`release: would release ${tag} (package.json ${currentVersionStr})\n`);
  writeOut(run("pnpm", ["exec", "git-cliff", "--unreleased", "--tag", tag, "--strip", "header"]));
  process.exit(0);
}

if (run("git", ["status", "--porcelain"]) !== "") {
  fail("the working tree has changes; commit or stash them first");
}
const branch = run("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
if (branch !== "main") {
  fail(`releases are made from main, not ${branch}`);
}

writeOut(`release: checking before ${tag}`);
run("pnpm", ["run", "check"], true);

if (compare(next, current) !== 0) {
  pkg.version = format(next);
  writeFileSync(packageFile, `${JSON.stringify(pkg, null, 2)}\n`);
}
run("pnpm", ["exec", "git-cliff", "--tag", tag, "--output", "CHANGELOG.md"]);
run("pnpm", ["exec", "oxfmt", "CHANGELOG.md", packageFile]);

run("git", ["add", "CHANGELOG.md", packageFile]);
run("git", ["commit", "--quiet", "-m", `chore(release): ${tag}`]);
run("git", ["tag", "--annotate", tag, "-m", `pi-codeshape ${tag}`]);

writeOut(`release: committed and tagged ${tag}. To publish:
  git push --follow-tags origin main
  pnpm publish`);
