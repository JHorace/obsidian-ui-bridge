// Builds main.js for Obsidian, or with --tests the test bundles (with a stand-in for the
// "obsidian" module, which exists only inside the app).
import { build } from "esbuild";
import { readdirSync, rmSync } from "node:fs";

if (process.argv.includes("--tests")) {
  rmSync("build", { recursive: true, force: true });
  await build({
    entryPoints: readdirSync("test").filter((f) => f.endsWith(".test.ts")).map((f) => `test/${f}`),
    outdir: "build",
    outExtension: { ".js": ".mjs" },
    bundle: true,
    platform: "node",
    format: "esm",
    external: ["ws"],
    alias: { obsidian: "./test/obsidian-stub.ts" },
  });
} else {
  await build({
    entryPoints: ["src/main.ts"],
    outfile: "main.js",
    bundle: true,
    format: "cjs",
    target: "es2022",
    external: ["obsidian"],
  });
}
