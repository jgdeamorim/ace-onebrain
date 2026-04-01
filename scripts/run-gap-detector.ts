/**
 * run-gap-detector.ts — Offline Gap Detection on JSON code map
 *
 * Reads .dyad/code-map/entities.json and runs gap detection rules:
 *   1. Orphaned exports (exported but never imported)
 *   2. God files (>30 entities or >1500 lines)
 *   3. Circular dependencies between domains
 *   4. High complexity (recalibrated threshold 0.4 — M47 correction)
 *   5. IO deps without retry/error handling
 *   6. Missing test files
 *   7. Domain contamination (frontend deps in engine files)
 *
 * Usage: npx tsx scripts/run-gap-detector.ts
 * Output: .dyad/code-map/gaps.json
 */

import fs from "node:fs";
import path from "node:path";

// ─── Config ──────────────────────────────────────────────────────────────────

const ROOT_DIR = path.resolve(__dirname, "..");
const ENTITIES_FILE = path.join(ROOT_DIR, ".dyad", "code-map", "entities.json");
const GAPS_FILE = path.join(ROOT_DIR, ".dyad", "code-map", "gaps.json");

// M47 correction: threshold 0.7 → 0.4
const COMPLEXITY_THRESHOLD = 0.4;
const GOD_FILE_ENTITY_THRESHOLD = 30;
const GOD_FILE_LINE_THRESHOLD = 1500;

// Domain classification
const ENGINE_PATTERNS = [
  "src/pro/main/",
  "src/ipc/",
  "src/main/",
  "src/db/",
  "src/lib/",
];

const UI_PATTERNS = [
  "src/components/",
  "src/atoms/",
  "src/hooks/",
  "src/pages/",
];

const FRONTEND_DEPS = new Set([
  "react", "react-dom", "lucide-react", "jotai", "framer-motion",
  "@tanstack/react-query", "react-i18next", "sonner", "cmdk",
  "react-hook-form", "@radix-ui",
]);

const IO_DEPS = new Set([
  "redis", "ioredis", "node-fetch", "axios", "http", "https", "net",
  "@ai-sdk/openai", "@ai-sdk/anthropic", "ai",
]);

const RETRY_PATTERNS = ["retry", "backoff", "exponential", "maxRetries", "maxAttempts"];
const ERROR_PATTERNS = ["try", "catch", "finally", ".catch(", "onError"];

// ─── Types ───────────────────────────────────────────────────────────────────

interface CodeEntity {
  file: string;
  name: string;
  type: string;
  exported: boolean;
  startLine: number;
  endLine: number;
  lineCount: number;
  parameters: string[];
  dependencies: string[];
  complexity: number;
  signature: string;
}

interface FileMap {
  file: string;
  hash: string;
  entities: CodeEntity[];
  importCount: number;
  exportCount: number;
  lineCount: number;
}

interface Gap {
  id: string;
  file: string;
  entity?: string;
  type: string;
  description: string;
  confidence: number;
  evidence: string;
  domain: "engine" | "ui" | "shared";
}

// ─── Domain classifier ───────────────────────────────────────────────────────

function classifyDomain(filePath: string): "engine" | "ui" | "shared" {
  if (ENGINE_PATTERNS.some((p) => filePath.startsWith(p))) return "engine";
  if (UI_PATTERNS.some((p) => filePath.startsWith(p))) return "ui";
  return "shared";
}

// ─── Main ────────────────────────────────────────────────────────────────────

function main(): void {
  if (!fs.existsSync(ENTITIES_FILE)) {
    console.error("❌ entities.json not found. Run map-codebase.ts first.");
    process.exit(1);
  }

  const fileMaps: FileMap[] = JSON.parse(fs.readFileSync(ENTITIES_FILE, "utf-8"));
  const allEntities = fileMaps.flatMap((f) => f.entities);
  const gaps: Gap[] = [];

  console.log(`\n📊 Analyzing ${fileMaps.length} files, ${allEntities.length} entities...\n`);

  // ── Build import graph ──────────────────────────────────────────────────

  // Collect all imported names across all files
  const importedNames = new Set<string>();
  const fileContents = new Map<string, string>();

  for (const fm of fileMaps) {
    const absPath = path.join(ROOT_DIR, fm.file);
    try {
      const content = fs.readFileSync(absPath, "utf-8");
      fileContents.set(fm.file, content);

      // Extract imported identifiers
      const importMatches = content.matchAll(/import\s*\{([^}]+)\}/g);
      for (const m of importMatches) {
        const names = m[1].split(",").map((n) => n.trim().split(/\s+as\s+/)[0].trim());
        for (const name of names) {
          if (name) importedNames.add(name);
        }
      }
      const defaultMatches = content.matchAll(/import\s+(\w+)\s+from/g);
      for (const m of defaultMatches) {
        if (m[1]) importedNames.add(m[1]);
      }
    } catch {
      // skip
    }
  }

  // ── Rule 1: Orphaned exports ────────────────────────────────────────────

  let orphanCount = 0;
  for (const entity of allEntities) {
    if (
      entity.exported &&
      !importedNames.has(entity.name) &&
      !entity.file.includes("__tests__") &&
      !entity.file.includes(".test.") &&
      !entity.file.includes(".spec.") &&
      !entity.file.includes("index.ts") &&  // re-exports
      entity.type === "function"
    ) {
      gaps.push({
        id: `orphan-${entity.file}-${entity.name}`,
        file: entity.file,
        entity: entity.name,
        type: "orphaned_export",
        description: `Exported function "${entity.name}" is not imported by any other file.`,
        confidence: 0.60,
        evidence: `exported=true, not found in import statements`,
        domain: classifyDomain(entity.file),
      });
      orphanCount++;
    }
  }

  // ── Rule 2: God files ──────────────────────────────────────────────────

  let godFileCount = 0;
  for (const fm of fileMaps) {
    if (fm.entities.length >= GOD_FILE_ENTITY_THRESHOLD || fm.lineCount >= GOD_FILE_LINE_THRESHOLD) {
      gaps.push({
        id: `godfile-${fm.file}`,
        file: fm.file,
        type: "god_file",
        description:
          `File has ${fm.entities.length} entities and ${fm.lineCount} lines. ` +
          `Exceeds thresholds (${GOD_FILE_ENTITY_THRESHOLD} entities / ${GOD_FILE_LINE_THRESHOLD} lines).`,
        confidence: 0.85,
        evidence: `entities=${fm.entities.length}, lines=${fm.lineCount}`,
        domain: classifyDomain(fm.file),
      });
      godFileCount++;
    }
  }

  // ── Rule 3: Circular dependencies between domains ──────────────────────

  const engineFiles = new Set(fileMaps.filter((f) => classifyDomain(f.file) === "engine").map((f) => f.file));
  const uiFiles = new Set(fileMaps.filter((f) => classifyDomain(f.file) === "ui").map((f) => f.file));

  let circularCount = 0;
  for (const fm of fileMaps) {
    const domain = classifyDomain(fm.file);
    const content = fileContents.get(fm.file) || "";

    // Engine files importing from UI
    if (domain === "engine") {
      const uiImports = fm.entities[0]?.dependencies.filter((d) =>
        d.startsWith("@/components/") || d.startsWith("@/atoms/") || d.startsWith("@/hooks/")
      ) || [];

      if (uiImports.length > 0) {
        gaps.push({
          id: `circular-${fm.file}`,
          file: fm.file,
          type: "circular_dependency",
          description:
            `Engine file imports from UI layer: ${uiImports.join(", ")}. ` +
            `This creates coupling that prevents independent engine evolution.`,
          confidence: 0.90,
          evidence: `engine→ui imports: ${uiImports.join(", ")}`,
          domain: "engine",
        });
        circularCount++;
      }
    }
  }

  // ── Rule 4: High complexity (M47 recalibrated: 0.4) ───────────────────

  let complexCount = 0;
  for (const entity of allEntities) {
    if (entity.complexity >= COMPLEXITY_THRESHOLD && entity.type === "function") {
      gaps.push({
        id: `complexity-${entity.file}-${entity.name}`,
        file: entity.file,
        entity: entity.name,
        type: "high_complexity",
        description:
          `Function "${entity.name}" has complexity ${entity.complexity.toFixed(3)} ` +
          `(threshold: ${COMPLEXITY_THRESHOLD}). Consider decomposition.`,
        confidence: 0.70 + entity.complexity * 0.25,
        evidence: `complexity=${entity.complexity.toFixed(3)}, lines=${entity.lineCount}`,
        domain: classifyDomain(entity.file),
      });
      complexCount++;
    }
  }

  // ── Rule 5: IO deps without retry/error handling ───────────────────────

  let ioGapCount = 0;
  for (const fm of fileMaps) {
    const deps = fm.entities[0]?.dependencies || [];
    const hasIoDep = deps.some((d) => {
      for (const io of IO_DEPS) {
        if (d.includes(io)) return true;
      }
      return false;
    });

    if (!hasIoDep) continue;

    const content = fileContents.get(fm.file) || "";
    const lower = content.toLowerCase();

    const hasRetry = RETRY_PATTERNS.some((p) => lower.includes(p));
    const hasErrorHandling = ERROR_PATTERNS.some((p) => lower.includes(p));

    if (!hasRetry) {
      gaps.push({
        id: `io-no-retry-${fm.file}`,
        file: fm.file,
        type: "missing_retry",
        description: `File imports IO modules but has no retry/backoff pattern.`,
        confidence: 0.80,
        evidence: `IO deps without retry patterns`,
        domain: classifyDomain(fm.file),
      });
      ioGapCount++;
    }

    if (!hasErrorHandling) {
      gaps.push({
        id: `io-no-error-${fm.file}`,
        file: fm.file,
        type: "no_error_handling",
        description: `File imports IO modules but has no error handling (try/catch/.catch).`,
        confidence: 0.85,
        evidence: `IO deps without error handling`,
        domain: classifyDomain(fm.file),
      });
    }
  }

  // ── Rule 6: Missing test files ─────────────────────────────────────────

  let missingTestCount = 0;
  const testFiles = new Set(
    fileMaps
      .filter((f) => f.file.includes("__tests__") || f.file.includes(".test.") || f.file.includes(".spec."))
      .map((f) => {
        const base = path.basename(f.file).replace(/\.(test|spec)\.(ts|tsx)$/, "");
        return base;
      }),
  );

  for (const fm of fileMaps) {
    if (fm.file.includes("__tests__") || fm.file.includes(".test.") || fm.file.includes(".spec.")) continue;
    if (classifyDomain(fm.file) !== "engine") continue;
    if (fm.entities.length < 3) continue; // skip trivial files

    const base = path.basename(fm.file, path.extname(fm.file));
    if (!testFiles.has(base)) {
      gaps.push({
        id: `no-test-${fm.file}`,
        file: fm.file,
        type: "missing_test",
        description: `Engine file with ${fm.entities.length} entities has no test file.`,
        confidence: 0.65,
        evidence: `No matching __tests__/${base}.test.ts found`,
        domain: "engine",
      });
      missingTestCount++;
    }
  }

  // ── Rule 7: Domain contamination (frontend deps in engine) ─────────────

  let contaminationCount = 0;
  for (const fm of fileMaps) {
    if (classifyDomain(fm.file) !== "engine") continue;

    const deps = fm.entities[0]?.dependencies || [];
    const frontendDeps = deps.filter((d) => {
      for (const fd of FRONTEND_DEPS) {
        if (d === fd || d.startsWith(`${fd}/`)) return true;
      }
      return false;
    });

    if (frontendDeps.length > 0) {
      gaps.push({
        id: `contamination-${fm.file}`,
        file: fm.file,
        type: "domain_contamination",
        description:
          `Engine file imports frontend deps: ${frontendDeps.join(", ")}. ` +
          `This couples the autonomous engine to the UI layer.`,
        confidence: 0.75,
        evidence: `frontend deps in engine: ${frontendDeps.join(", ")}`,
        domain: "engine",
      });
      contaminationCount++;
    }
  }

  // ── Sort by confidence descending ──────────────────────────────────────

  gaps.sort((a, b) => b.confidence - a.confidence);

  // ── Domain stats ───────────────────────────────────────────────────────

  const engineEntities = allEntities.filter((e) => classifyDomain(e.file) === "engine");
  const uiEntities = allEntities.filter((e) => classifyDomain(e.file) === "ui");
  const sharedEntities = allEntities.filter((e) => classifyDomain(e.file) === "shared");

  const engineGaps = gaps.filter((g) => g.domain === "engine");
  const uiGaps = gaps.filter((g) => g.domain === "ui");

  // ── Output ─────────────────────────────────────────────────────────────

  const output = {
    timestamp: new Date().toISOString(),
    totalGaps: gaps.length,
    byType: {
      orphaned_export: orphanCount,
      god_file: godFileCount,
      circular_dependency: circularCount,
      high_complexity: complexCount,
      missing_retry: ioGapCount,
      missing_test: missingTestCount,
      domain_contamination: contaminationCount,
    },
    byDomain: {
      engine: { entities: engineEntities.length, gaps: engineGaps.length },
      ui: { entities: uiEntities.length, gaps: uiGaps.length },
      shared: { entities: sharedEntities.length, gaps: gaps.length - engineGaps.length - uiGaps.length },
    },
    critical: gaps.filter((g) => g.confidence >= 0.85),
    high: gaps.filter((g) => g.confidence >= 0.70 && g.confidence < 0.85),
    medium: gaps.filter((g) => g.confidence < 0.70),
    gaps,
  };

  fs.writeFileSync(GAPS_FILE, JSON.stringify(output, null, 2), "utf-8");

  // ── Print ──────────────────────────────────────────────────────────────

  console.log(`${"═".repeat(60)}`);
  console.log(`  Gap Detection Report`);
  console.log(`${"═".repeat(60)}\n`);

  console.log(`  Total gaps: ${gaps.length}`);
  console.log(`    🔴 Critical (≥0.85): ${output.critical.length}`);
  console.log(`    🟠 High (≥0.70):     ${output.high.length}`);
  console.log(`    🟡 Medium (<0.70):   ${output.medium.length}\n`);

  console.log(`  By type:`);
  console.log(`    Orphaned exports:     ${orphanCount}`);
  console.log(`    God files:            ${godFileCount}`);
  console.log(`    Circular deps:        ${circularCount}`);
  console.log(`    High complexity:      ${complexCount}`);
  console.log(`    Missing retry:        ${ioGapCount}`);
  console.log(`    Missing tests:        ${missingTestCount}`);
  console.log(`    Domain contamination: ${contaminationCount}\n`);

  console.log(`  By domain:`);
  console.log(`    Engine: ${engineEntities.length} entities, ${engineGaps.length} gaps`);
  console.log(`    UI:     ${uiEntities.length} entities, ${uiGaps.length} gaps`);
  console.log(`    Shared: ${sharedEntities.length} entities\n`);

  // Top critical gaps
  if (output.critical.length > 0) {
    console.log(`  🔴 Critical gaps:`);
    for (const g of output.critical.slice(0, 15)) {
      console.log(`     [${g.type}] ${g.file}${g.entity ? `:${g.entity}` : ""} — ${g.confidence.toFixed(2)}`);
    }
    console.log();
  }

  // God files
  const godFiles = gaps.filter((g) => g.type === "god_file");
  if (godFiles.length > 0) {
    console.log(`  📦 God files:`);
    for (const g of godFiles) {
      console.log(`     ${g.file} — ${g.evidence}`);
    }
    console.log();
  }

  console.log(`  Output: ${GAPS_FILE}\n`);
}

main();
