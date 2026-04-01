/**
 * map-codebase.ts — Standalone codebase mapper (Sprint 8 validation)
 *
 * Uses TypeScript Compiler API (same as code_entity_indexer.ts) to extract
 * all entities from the OneBrain codebase and output structured JSON.
 *
 * No external dependencies required (no Qdrant, no API keys, no Redis).
 *
 * Usage: npx tsx scripts/map-codebase.ts
 * Output: .dyad/code-map/entities.json
 */

import * as ts from "typescript";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

// ─── Config ──────────────────────────────────────────────────────────────────

const ROOT_DIR = path.resolve(__dirname, "..");
const SRC_DIR = path.join(ROOT_DIR, "src");
const OUTPUT_DIR = path.join(ROOT_DIR, ".dyad", "code-map");
const OUTPUT_FILE = path.join(OUTPUT_DIR, "entities.json");
const STATS_FILE = path.join(OUTPUT_DIR, "stats.json");

const PARSEABLE_EXTENSIONS = new Set([".ts", ".tsx"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "out", ".dyad", "__mocks__"]);

// ─── Types ───────────────────────────────────────────────────────────────────

interface CodeEntity {
  file: string;
  name: string;
  type: "function" | "class" | "interface" | "type" | "enum" | "variable";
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

// ─── File walker ─────────────────────────────────────────────────────────────

function walkSourceFiles(dir: string, results: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkSourceFiles(path.join(dir, entry.name), results);
    } else if (entry.isFile() && PARSEABLE_EXTENSIONS.has(path.extname(entry.name))) {
      results.push(path.join(dir, entry.name));
    }
  }
}

// ─── AST extraction (same logic as code_entity_indexer.ts) ───────────────────

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

function estimateComplexity(root: ts.Node): number {
  let controlFlow = 0;
  let totalNodes = 0;

  function walk(node: ts.Node): void {
    totalNodes++;
    switch (node.kind) {
      case ts.SyntaxKind.IfStatement:
      case ts.SyntaxKind.ForStatement:
      case ts.SyntaxKind.ForInStatement:
      case ts.SyntaxKind.ForOfStatement:
      case ts.SyntaxKind.WhileStatement:
      case ts.SyntaxKind.DoStatement:
      case ts.SyntaxKind.SwitchStatement:
      case ts.SyntaxKind.CatchClause:
      case ts.SyntaxKind.ConditionalExpression:
        controlFlow++;
        break;
      case ts.SyntaxKind.BinaryExpression: {
        const bin = node as ts.BinaryExpression;
        if (
          bin.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
          bin.operatorToken.kind === ts.SyntaxKind.BarBarToken
        ) {
          controlFlow++;
        }
        break;
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(root);

  if (totalNodes === 0) return 0;
  return Math.min(1.0, (controlFlow / totalNodes) / 0.2);
}

function extractEntities(relativePath: string, sourceText: string): CodeEntity[] {
  const sourceFile = ts.createSourceFile(relativePath, sourceText, ts.ScriptTarget.Latest, true);
  const entities: CodeEntity[] = [];
  const imports: string[] = [];

  // Collect imports
  ts.forEachChild(sourceFile, (node) => {
    if (ts.isImportDeclaration(node) && node.moduleSpecifier) {
      imports.push((node.moduleSpecifier as ts.StringLiteral).text);
    }
  });

  function visit(node: ts.Node): void {
    const startLine = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    const endLine = sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
    const lineCount = endLine - startLine + 1;
    const exported = hasExportModifier(node);

    // Functions
    if (ts.isFunctionDeclaration(node) && node.name) {
      const name = node.name.text;
      const params = node.parameters.map((p) => p.name.getText(sourceFile));
      const returnType = node.type ? node.type.getText(sourceFile) : "void";
      entities.push({
        file: relativePath, name, type: "function", exported, startLine, endLine, lineCount,
        parameters: params, dependencies: imports,
        complexity: estimateComplexity(node),
        signature: `function ${name}(${params.join(", ")}): ${returnType}`,
      });
    }

    // Arrow functions
    if (ts.isVariableStatement(node) && node.declarationList.declarations.length === 1) {
      const decl = node.declarationList.declarations[0];
      if (decl.name && ts.isIdentifier(decl.name) && decl.initializer) {
        if (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) {
          const name = decl.name.text;
          const params = decl.initializer.parameters.map((p) => p.name.getText(sourceFile));
          entities.push({
            file: relativePath, name, type: "function", exported, startLine, endLine, lineCount,
            parameters: params, dependencies: imports,
            complexity: estimateComplexity(decl.initializer),
            signature: `const ${name} = (${params.join(", ")}) => ...`,
          });
        }
      }
    }

    // Classes
    if (ts.isClassDeclaration(node) && node.name) {
      const name = node.name.text;
      const methods = node.members
        .filter(ts.isMethodDeclaration)
        .map((m) => (m.name as ts.Identifier)?.text)
        .filter(Boolean);
      entities.push({
        file: relativePath, name, type: "class", exported, startLine, endLine, lineCount,
        parameters: methods, dependencies: imports,
        complexity: estimateComplexity(node),
        signature: `class ${name} { ${methods.join(", ")} }`,
      });
    }

    // Interfaces
    if (ts.isInterfaceDeclaration(node) && node.name) {
      const name = node.name.text;
      const members = node.members.map((m) => (m.name as ts.Identifier)?.text).filter(Boolean);
      entities.push({
        file: relativePath, name, type: "interface", exported, startLine, endLine, lineCount,
        parameters: members, dependencies: imports, complexity: 0,
        signature: `interface ${name} { ${members.join("; ")} }`,
      });
    }

    // Type aliases
    if (ts.isTypeAliasDeclaration(node) && node.name) {
      entities.push({
        file: relativePath, name: node.name.text, type: "type", exported,
        startLine, endLine, lineCount, parameters: [], dependencies: imports,
        complexity: 0, signature: `type ${node.name.text}`,
      });
    }

    // Enums
    if (ts.isEnumDeclaration(node) && node.name) {
      const name = node.name.text;
      const members = node.members.map((m) => (m.name as ts.Identifier)?.text).filter(Boolean);
      entities.push({
        file: relativePath, name, type: "enum", exported, startLine, endLine, lineCount,
        parameters: members, dependencies: imports, complexity: 0,
        signature: `enum ${name} { ${members.join(", ")} }`,
      });
    }

    ts.forEachChild(node, visit);
  }

  ts.forEachChild(sourceFile, visit);
  return entities;
}

// ─── Main ────────────────────────────────────────────────────────────────────

function main(): void {
  console.log(`\n📁 Scanning ${SRC_DIR}...\n`);

  const files: string[] = [];
  walkSourceFiles(SRC_DIR, files);
  console.log(`Found ${files.length} TypeScript files\n`);

  const headSha = (() => {
    try {
      return execSync("git rev-parse HEAD", { cwd: ROOT_DIR, encoding: "utf-8" }).trim();
    } catch { return "unknown"; }
  })();

  const fileMaps: FileMap[] = [];
  let totalEntities = 0;
  let totalFunctions = 0;
  let totalClasses = 0;
  let totalInterfaces = 0;
  let totalTypes = 0;
  let totalEnums = 0;
  let errors = 0;

  for (const absPath of files) {
    const relative = path.relative(ROOT_DIR, absPath);
    try {
      const content = fs.readFileSync(absPath, "utf-8");
      const hash = createHash("md5").update(content).digest("hex");
      const lineCount = content.split("\n").length;
      const entities = extractEntities(relative, content);

      const importCount = (content.match(/^import\s/gm) || []).length;
      const exportCount = entities.filter((e) => e.exported).length;

      fileMaps.push({ file: relative, hash, entities, importCount, exportCount, lineCount });

      totalEntities += entities.length;
      totalFunctions += entities.filter((e) => e.type === "function").length;
      totalClasses += entities.filter((e) => e.type === "class").length;
      totalInterfaces += entities.filter((e) => e.type === "interface").length;
      totalTypes += entities.filter((e) => e.type === "type").length;
      totalEnums += entities.filter((e) => e.type === "enum").length;
    } catch (err) {
      errors++;
      console.error(`  ❌ ${relative}: ${err}`);
    }
  }

  // Sort by entity count (most entities first)
  fileMaps.sort((a, b) => b.entities.length - a.entities.length);

  // Complexity analysis
  const allEntities = fileMaps.flatMap((f) => f.entities);
  const highComplexity = allEntities.filter((e) => e.complexity >= 0.7 && e.type === "function");
  const exported = allEntities.filter((e) => e.exported);

  // Dependency graph summary
  const depCounts = new Map<string, number>();
  for (const entity of allEntities) {
    for (const dep of entity.dependencies) {
      depCounts.set(dep, (depCounts.get(dep) || 0) + 1);
    }
  }
  const topDeps = [...depCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);

  // Stats
  const stats = {
    headSha,
    timestamp: new Date().toISOString(),
    files: files.length,
    errors,
    totalEntities,
    byType: {
      functions: totalFunctions,
      classes: totalClasses,
      interfaces: totalInterfaces,
      types: totalTypes,
      enums: totalEnums,
    },
    exported: exported.length,
    highComplexityFunctions: highComplexity.length,
    topHighComplexity: highComplexity
      .sort((a, b) => b.complexity - a.complexity)
      .slice(0, 10)
      .map((e) => ({
        name: e.name,
        file: e.file,
        complexity: parseFloat(e.complexity.toFixed(3)),
        lines: e.lineCount,
      })),
    topDependencies: topDeps.map(([dep, count]) => ({ dep, count })),
    topFilesByEntities: fileMaps.slice(0, 15).map((f) => ({
      file: f.file,
      entities: f.entities.length,
      lines: f.lineCount,
    })),
  };

  // Write output
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(fileMaps, null, 2), "utf-8");
  fs.writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2), "utf-8");

  // Print summary
  console.log(`\n${"═".repeat(60)}`);
  console.log(`  OneBrain Codebase Map — ${headSha.slice(0, 8)}`);
  console.log(`${"═".repeat(60)}\n`);
  console.log(`  Files scanned:    ${files.length}`);
  console.log(`  Parse errors:     ${errors}`);
  console.log(`  Total entities:   ${totalEntities}`);
  console.log(`    Functions:      ${totalFunctions}`);
  console.log(`    Classes:        ${totalClasses}`);
  console.log(`    Interfaces:     ${totalInterfaces}`);
  console.log(`    Types:          ${totalTypes}`);
  console.log(`    Enums:          ${totalEnums}`);
  console.log(`  Exported:         ${exported.length}`);
  console.log(`  High complexity:  ${highComplexity.length} functions (≥ 0.7)\n`);

  if (highComplexity.length > 0) {
    console.log(`  🔥 Top complex functions:`);
    for (const e of stats.topHighComplexity) {
      console.log(`     ${e.complexity.toFixed(2)} | ${e.name} (${e.file}:${e.lines} lines)`);
    }
  }

  console.log(`\n  📦 Top dependencies:`);
  for (const { dep, count } of stats.topDependencies.slice(0, 10)) {
    console.log(`     ${String(count).padStart(4)} | ${dep}`);
  }

  console.log(`\n  Output: ${OUTPUT_FILE}`);
  console.log(`  Stats:  ${STATS_FILE}\n`);
}

main();
