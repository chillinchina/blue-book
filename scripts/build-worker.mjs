import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(root, "apps/server/src");
const outDir = path.join(root, "apps/web/dist-worker/worker");
const outFile = path.join(outDir, "index.js");
const sqlAsmPath = path.join(root, "node_modules/sql.js/dist/sql-asm.js");

// Swap Node-only modules for their Cloudflare Worker versions.
const swaps = new Map([
  ["db", "worker/db.ts"],
  ["crypto", "worker/crypto.ts"],
  ["ai/pdf", "worker/pdf.ts"],
  ["ai/localOcr", "worker/localOcr.ts"],
  ["platform/audioStore", "platform/audioStore.worker.ts"],
  ["platform/ankiStore", "platform/ankiStore.worker.ts"],
]);
const swapTargets = new Map(
  [...swaps].map(([from, to]) => [path.resolve(srcDir, `${from}.ts`), path.resolve(srcDir, to)]),
);

// The Sites platform uploads exactly the manifest's modules. A single bundled ESM
// module keeps the Worker inside the 100-module and 10 MiB compressed limits.
const workerAliasPlugin = {
  name: "bluebook-worker-aliases",
  setup(buildApi) {
    // Workers block runtime WebAssembly compilation, so sql.js runs from its
    // pure-JS asm.js build. The API is the same.
    buildApi.onResolve({ filter: /^sql\.js$/ }, () => ({ path: sqlAsmPath }));
    buildApi.onResolve({ filter: /^\.{1,2}\// }, (args) => {
      if (!args.importer) return null;
      const base = path.resolve(path.dirname(args.importer), args.path);
      for (const candidate of [base, `${base}.ts`, path.join(base, "index.ts")]) {
        const target = swapTargets.get(candidate);
        if (target) return { path: target };
      }
      return null;
    });
  },
};

// sql.js checks `self.location.href` in its Worker branch and treats the
// Node-compat `process` as Node. Workerd has no location global, and Node file
// paths do not exist there, so force the Worker branch and drop Node detection.
const workerShimPlugin = {
  name: "bluebook-worker-shims",
  setup(buildApi) {
    buildApi.onLoad({ filter: /[\\/]sql\.js[\\/]dist[\\/]sql-asm\.js$/ }, async (args) => {
      let source = await fs.promises.readFile(args.path, "utf8");
      const locationPatches = source.split("self.location.href").length - 1;
      source = source.split("self.location.href").join('(globalThis.location?.href || "file:///worker.js")');
      let nodePatches = 0;
      source = source.replace(
        /ENVIRONMENT_IS_NODE|ca\s*=\s*globalThis\.process\?\.versions\?\.node\s*&&\s*globalThis\.process\?\.type\s*!=\s*"renderer"/g,
        (match) => {
          if (match === "ENVIRONMENT_IS_NODE") return match;
          nodePatches += 1;
          return "ca=false";
        },
      );
      if (locationPatches !== 1 || nodePatches !== 1) {
        throw new Error(
          `sql.js Worker shim did not match the expected source (location=${locationPatches}, node=${nodePatches}). Pin sql.js or update scripts/build-worker.mjs.`,
        );
      }
      return { contents: source, loader: "js" };
    });
  },
};

if (!fs.existsSync(sqlAsmPath)) {
  console.error(`Missing ${sqlAsmPath}. Run npm install first.`);
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(srcDir, "worker.ts")],
  outfile: outFile,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "es2022",
  conditions: ["workerd", "worker", "browser"],
  mainFields: ["browser", "module", "main"],
  external: ["cloudflare:node", "cloudflare:workers"],
  loader: { ".sql": "text" },
  define: {
    "process.env.NODE_ENV": '"production"',
  },
  banner: {
    js: 'import { createRequire as __bluebookCreateRequire } from "node:module"; const require = __bluebookCreateRequire(import.meta.url || "file:///worker.js");',
  },
  plugins: [workerAliasPlugin, workerShimPlugin],
  logLevel: "warning",
});

const bytes = fs.statSync(outFile).size;
const gzipBytes = zlib.gzipSync(fs.readFileSync(outFile)).length;
const mib = (value) => `${(value / (1024 * 1024)).toFixed(2)} MiB`;
console.log(`Worker bundle: ${mib(bytes)} (${mib(gzipBytes)} gzip) -> ${path.relative(root, outFile)}`);
if (gzipBytes > 10 * 1024 * 1024) {
  console.error("Worker bundle is larger than the 10 MiB compressed Sites limit.");
  process.exit(1);
}
if (bytes > 32 * 1024 * 1024) {
  console.error("Worker bundle is larger than the 32 MiB inline Sites limit.");
  process.exit(1);
}
