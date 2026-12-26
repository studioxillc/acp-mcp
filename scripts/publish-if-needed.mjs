import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Authenticate via npm Trusted Publishing (GitHub OIDC); no stored NPM_TOKEN.
const homeNpmrc = join(homedir(), ".npmrc");
if (existsSync(homeNpmrc)) rmSync(homeNpmrc);
if (existsSync(".npmrc") && readFileSync(".npmrc", "utf8").includes("_authToken")) {
  console.error("Project .npmrc contains an auth token; remove it so OIDC Trusted Publishing is used.");
  process.exit(1);
}

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const spec = `${pkg.name}@${pkg.version}`;

let published = "";
try {
  published = execFileSync("npm", ["view", spec, "version"], { encoding: "utf8" }).trim();
} catch {
  published = "";
}

if (published) {
  console.log(`${spec} is already published; skipping npm publish.`);
  process.exit(0);
}

console.log(`Publishing ${spec} to npm via Trusted Publishing...`);
execFileSync("npm", ["publish", "--access", "public"], { stdio: "inherit" });
