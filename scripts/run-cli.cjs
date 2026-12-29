#!/usr/bin/env node
// Cross-platform CLI launcher that automatically enables WebCrypto + Web Fetch globals
// if the developer's active system Node is <18, while passing straight through on Node 18+/20+/22+.
const { spawnSync } = require("child_process");
const path = require("path");

const [targetBinRel, ...args] = process.argv.slice(2);
const targetBin = path.resolve(__dirname, "..", targetBinRel);
const compatPath = path
  .resolve(__dirname, "node-compat.cjs")
  .replace(/\\/g, "/");

const major = Number(process.versions.node.split(".")[0] || "20");
const extraOpts = [`--require ${compatPath}`];
if (major < 18) {
  extraOpts.push("--experimental-fetch", "--no-warnings");
}

const existingOpts = process.env.NODE_OPTIONS || "";
const env = {
  ...process.env,
  NODE_OPTIONS: `${existingOpts} ${extraOpts.join(" ")}`.trim(),
};

const result = spawnSync(process.execPath, [targetBin, ...args], {
  stdio: "inherit",
  env,
});

process.exit(result.status ?? 1);
