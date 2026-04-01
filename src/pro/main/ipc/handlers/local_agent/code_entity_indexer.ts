/**
 * code_entity_indexer.ts — AST-based Code Entity Indexer (Sprint 8 / M47 approved)
 *
 * Pipeline: walk src/ → TS Compiler API parse (NOT ts-morph — M47: 5-10x less RAM)
 *           → extract functions, classes, interfaces, types, enums
 *           → embed signatures via text-embedding-3-small → Qdrant upsert.
 *
 * M47 corrections applied:
 *   1. Use TypeScript Compiler API nativa (createSourceFile parser-only, no type-check).
 *   2. Incremental via fileHash — only re-index modified files.
 *   3. Attach head_sha to every entity for temporal consistency (race condition fix).
 *   4. Background job pattern (same as commit_indexer — setTimeout chain, no overlap).
 *   5. Entity signature embedding (not raw code — avoids noise, cheaper).
 */

import log from "electron-log";
import * as ts from "typescript";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { readSettings } from "@/main/settings";
import { getOpenAiApiKey } from "@/lib/schemas";

const logger = log.scope("entity_indexer");

// ─── Constants ────────────────────────────────────────────────────────────────

const QDRANT_BASE = "http://127.0.0.1:6333";
const ENTITIES_COLLECTION = "onebrain_code_entities";

/** Embedding dimension for text-embedding-3-small. */
const VECTOR_SIZE = 1536;

/** Max files to scan per index run. */
const MAX_FILES_PER_RUN = 5000;

/** Background indexer interval — 5 minutes. */
const BACKGROUND_INDEX_INTERVAL_MS = 5 * 60_000;

/** State file for incremental runs. */
const INDEXER_STATE_FILE = ".brain/entity_indexer_state.json";

/** File extensions to parse. */
const PARSEABLE_EXTENSIONS = new Set([".ts", ".tsx"]);

/** Directories to skip. */
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "out",
  ".brain",
  "__mocks__",
]);

// ─── Domain classification (M47 task #31) ─────────────────────────────────────
//
// Engine = autonomous backend (process boundary: Electron main, IPC, db, lib)
// UI     = React renderer (components, atoms, hooks, pages)
// Test   = test files (TIER 0 — gap detector never modifies these)
// Shared = bridges, scripts, config (used by both)
//
// Rules applied at index time so OODA can filter engine gaps without re-parsing.

const ENGINE_PATH_PREFIXES = [
  "src/pro/main/",
  "src/main/",
  "src/ipc/",
  "src/db/",
  "src/lib/",
  "src/errors/",
];

const UI_PATH_PREFIXES = [
  "src/components/",
  "src/atoms/",
  "src/hooks/",
  "src/pages/",
  "src/app/",
  "src/styles/",
];

const TEST_PATH_MARKERS = ["__tests__", ".test.", ".spec.", "__mocks__"];

export type EntityDomain = "engine" | "ui" | "test" | "shared";

/**
 * Classify a source file into an architectural domain.
 * Uses path prefix matching — no imports needed at classification time.
 */
export function classifyEntityDomain(relPath: string): EntityDomain {
  if (TEST_PATH_MARKERS.some((m) => relPath.includes(m))) return "test";
  if (ENGINE_PATH_PREFIXES.some((p) => relPath.startsWith(p))) return "engine";
  if (UI_PATH_PREFIXES.some((p) => relPath.startsWith(p))) return "ui";
  return "shared";
}

// ─── Public types ─────────────────────────────────────────────────────────────

export interface CodeEntity {
  /** Deterministic ID: fileHash:entityName. */
  entityId: string;
  /** Relative path from project root. */
  file: string;
  /** Entity name. */
  name: string;
  /** Entity kind. */
  type: "function" | "class" | "interface" | "type" | "enum" | "variable" | "constant" | "barrel";
  /** Whether the entity is exported. */
  exported: boolean;
  /** 1-indexed start line. */
  startLine: number;
  /** 1-indexed end line. */
  endLine: number;
  /** Line count of the entity. */
  lineCount: number;
  /** Function/method parameters (empty for non-callable). */
  parameters: string[];
  /** Import sources this file depends on. */
  dependencies: string[];
  /** Cyclomatic complexity estimate (0.0–1.0). */
  complexity: number;
  /** Human-readable signature for embedding input. */
  signature: string;
  /** MD5 hash of the source file content. */
  fileHash: string;
  /** git HEAD SHA at index time (M47: temporal consistency). */
  headSha: string;
  /**
   * Architectural domain (M47 task #31).
   * Set at index time from file path — enables OODA to filter engine-only gaps
   * and prevents UI metric pollution from contaminating engine gap analysis.
   */
  domain: EntityDomain;
}

export interface EntitySearchResult {
  entity: CodeEntity;
  cosine: number;
}

// ─── Qdrant HTTP helpers (same pattern as commit_indexer) ─────────────────────

async function qdrant<T>(
  method: string,
  urlPath: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(`${QDRANT_BASE}${urlPath}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) {
    throw new Error(`Qdrant ${method} ${urlPath} → HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

// ─── Collection bootstrap ────────────────────────────────────────────────────

export async function ensureEntityCollection(): Promise<void> {
  try {
    await qdrant("GET", `/collections/${ENTITIES_COLLECTION}`);
  } catch {
    await qdrant("PUT", `/collections/${ENTITIES_COLLECTION}`, {
      vectors: { size: VECTOR_SIZE, distance: "Cosine" },
    });
    logger.info(`entity_indexer: created collection "${ENTITIES_COLLECTION}"`);
  }
}

// ─── UUID helper ─────────────────────────────────────────────────────────────

/** Converts an MD5 hex string (32 chars) to UUID format. */
function hashToUuid(hex32: string): string {
  const s = hex32.slice(0, 32).toLowerCase();
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

/** Deterministic UUID for an entity: MD5(fileHash + ":" + entityName). */
function entityUuid(fileHash: string, entityName: string): string {
  const h = createHash("md5")
    .update(`${fileHash}:${entityName}`)
    .digest("hex");
  return hashToUuid(h);
}

// ─── Indexer state (incremental via fileHash) ────────────────────────────────

interface EntityIndexerState {
  /** Map of relative file path → MD5 hash of content. */
  fileHashes: Record<string, string>;
  /** HEAD SHA at last run. */
  lastHeadSha: string | null;
}

function readState(appPath: string): EntityIndexerState {
  const stateFile = path.join(appPath, INDEXER_STATE_FILE);
  try {
    return JSON.parse(fs.readFileSync(stateFile, "utf-8")) as EntityIndexerState;
  } catch {
    return { fileHashes: {}, lastHeadSha: null };
  }
}

function writeState(appPath: string, state: EntityIndexerState): void {
  const stateFile = path.join(appPath, INDEXER_STATE_FILE);
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), "utf-8");
}

// ─── Git helpers ─────────────────────────────────────────────────────────────

function getHeadSha(appPath: string): string {
  try {
    return execSync(`git -C "${appPath}" rev-parse HEAD`, {
      encoding: "utf-8",
      timeout: 3_000,
    }).trim();
  } catch {
    return "unknown";
  }
}

// ─── File walker ─────────────────────────────────────────────────────────────

function walkSourceFiles(
  dir: string,
  rootDir: string,
  results: string[],
  limit: number,
): void {
  if (results.length >= limit) return;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (results.length >= limit) break;

    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkSourceFiles(path.join(dir, entry.name), rootDir, results, limit);
    } else if (entry.isFile() && PARSEABLE_EXTENSIONS.has(path.extname(entry.name))) {
      results.push(path.relative(rootDir, path.join(dir, entry.name)));
    }
  }
}

// ─── AST extraction (TypeScript Compiler API — parser only) ──────────────────

/**
 * Parses a TypeScript source file and extracts code entities.
 *
 * Uses ts.createSourceFile (parser-only) — no type checker, no project setup.
 * M47: this is 5-10x lighter on memory than ts-morph for read-only AST analysis.
 */
export function extractEntities(
  relativePath: string,
  sourceText: string,
  fileHash: string,
  headSha: string,
): CodeEntity[] {
  const sourceFile = ts.createSourceFile(
    relativePath,
    sourceText,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
  );

  const entities: CodeEntity[] = [];
  const imports: string[] = [];

  // Pass 1: collect imports
  ts.forEachChild(sourceFile, (node) => {
    if (ts.isImportDeclaration(node) && node.moduleSpecifier) {
      const spec = (node.moduleSpecifier as ts.StringLiteral).text;
      imports.push(spec);
    }
  });

  // Pass 2: extract entities
  function visit(node: ts.Node): void {
    const entity = nodeToEntity(node, sourceFile, relativePath, fileHash, headSha, imports);
    if (entity) {
      entities.push(entity);
    }
    ts.forEachChild(node, visit);
  }
  ts.forEachChild(sourceFile, visit);

  return entities;
}

function nodeToEntity(
  node: ts.Node,
  sourceFile: ts.SourceFile,
  file: string,
  fileHash: string,
  headSha: string,
  dependencies: string[],
): CodeEntity | null {
  const startLine = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  const endLine = sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
  const lineCount = endLine - startLine + 1;
  const exported = hasExportModifier(node);
  // M47 task #31: domain set at index time from file path prefix
  const domain = classifyEntityDomain(file);

  // Functions
  if (ts.isFunctionDeclaration(node) && node.name) {
    const name = node.name.text;
    const params = node.parameters.map((p) => p.name.getText(sourceFile));
    const returnType = node.type ? node.type.getText(sourceFile) : "void";
    const complexity = estimateComplexity(node, sourceFile);
    return {
      entityId: entityUuid(fileHash, name),
      file,
      name,
      type: "function",
      exported,
      startLine,
      endLine,
      lineCount,
      parameters: params,
      dependencies,
      complexity,
      signature: `function ${name}(${params.join(", ")}): ${returnType} — ${file}`,
      fileHash,
      headSha,
      domain,
    };
  }

  // Arrow functions / const declarations with arrow
  if (
    ts.isVariableStatement(node) &&
    node.declarationList.declarations.length === 1
  ) {
    const decl = node.declarationList.declarations[0];
    if (decl.name && ts.isIdentifier(decl.name) && decl.initializer) {
      if (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) {
        const name = decl.name.text;
        const fn = decl.initializer;
        const params = fn.parameters.map((p) => p.name.getText(sourceFile));
        const complexity = estimateComplexity(fn, sourceFile);
        return {
          entityId: entityUuid(fileHash, name),
          file,
          name,
          type: "function",
          exported,
          startLine,
          endLine,
          lineCount,
          parameters: params,
          dependencies,
          complexity,
          signature: `const ${name} = (${params.join(", ")}) => ... — ${file}`,
          fileHash,
          headSha,
          domain,
        };
      }
    }
  }

  // Exported constants (non-function)
  if (ts.isVariableStatement(node) && exported) {
    const decl = node.declarationList.declarations[0];
    if (decl && ts.isIdentifier(decl.name)) {
      const name = decl.name.text;
      // Skip if already handled as arrow function above
      if (decl.initializer && (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))) {
        // Already handled above — fall through to return null
      } else {
        return {
          entityId: entityUuid(fileHash, name),
          file,
          name,
          type: "constant",
          exported: true,
          startLine,
          endLine,
          lineCount,
          parameters: [],
          dependencies,
          complexity: 0,
          signature: `const ${name} = ... — ${file}`,
          fileHash,
          headSha,
          domain,
        };
      }
    }
  }

  // Wildcard barrel re-exports: export * from './module'
  if (ts.isExportDeclaration(node) && !node.exportClause && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
    const mod = node.moduleSpecifier.text;
    return {
      entityId: entityUuid(fileHash, `barrel_wildcard:${mod}`),
      file,
      name: `barrel_wildcard:${mod}`,
      type: "barrel",
      exported: true,
      startLine,
      endLine,
      lineCount,
      parameters: [],
      dependencies,
      complexity: 0,
      signature: `export * from '${mod}' — ${file}`,
      fileHash,
      headSha,
      domain,
    };
  }

  // Barrel re-exports: export { Foo, Bar } from './module'
  if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) {
    const names = node.exportClause.elements.map(e => e.name.text);
    const moduleSpecifier = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
      ? node.moduleSpecifier.text : "unknown";
    return {
      entityId: entityUuid(fileHash, `barrel:${names.join(",")}`),
      file,
      name: `barrel:${names.join(",")}`,
      type: "barrel",
      exported: true,
      startLine,
      endLine,
      lineCount,
      parameters: names.map(n => n),
      dependencies,
      complexity: 0,
      signature: `export { ${names.join(", ")} } from '${moduleSpecifier}' — ${file}`,
      fileHash,
      headSha,
      domain,
    };
  }

  // Classes
  if (ts.isClassDeclaration(node) && node.name) {
    const name = node.name.text;
    const methods = node.members
      .filter(ts.isMethodDeclaration)
      .map((m) => (m.name as ts.Identifier)?.text)
      .filter(Boolean);
    const complexity = estimateComplexity(node, sourceFile);
    return {
      entityId: entityUuid(fileHash, name),
      file,
      name,
      type: "class",
      exported,
      startLine,
      endLine,
      lineCount,
      parameters: methods,
      dependencies,
      complexity,
      signature: `class ${name} { ${methods.join(", ")} } — ${file}`,
      fileHash,
      headSha,
      domain,
    };
  }

  // Interfaces
  if (ts.isInterfaceDeclaration(node) && node.name) {
    const name = node.name.text;
    const members = node.members
      .map((m) => (m.name as ts.Identifier)?.text)
      .filter(Boolean);
    return {
      entityId: entityUuid(fileHash, name),
      file,
      name,
      type: "interface",
      exported,
      startLine,
      endLine,
      lineCount,
      parameters: members,
      dependencies,
      complexity: 0,
      signature: `interface ${name} { ${members.join("; ")} } — ${file}`,
      fileHash,
      headSha,
      domain,
    };
  }

  // Type aliases
  if (ts.isTypeAliasDeclaration(node) && node.name) {
    const name = node.name.text;
    return {
      entityId: entityUuid(fileHash, name),
      file,
      name,
      type: "type",
      exported,
      startLine,
      endLine,
      lineCount,
      parameters: [],
      dependencies,
      complexity: 0,
      signature: `type ${name} — ${file}`,
      fileHash,
      headSha,
      domain,
    };
  }

  // Enums
  if (ts.isEnumDeclaration(node) && node.name) {
    const name = node.name.text;
    const members = node.members.map((m) => (m.name as ts.Identifier)?.text).filter(Boolean);
    return {
      entityId: entityUuid(fileHash, name),
      file,
      name,
      type: "enum",
      exported,
      startLine,
      endLine,
      lineCount,
      parameters: members,
      dependencies,
      complexity: 0,
      signature: `enum ${name} { ${members.join(", ")} } — ${file}`,
      fileHash,
      headSha,
      domain,
    };
  }

  return null;
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

// ─── Complexity heuristic ────────────────────────────────────────────────────

/**
 * Estimates cyclomatic complexity from 0.0 to 1.0.
 * Counts control flow nodes (if, for, while, switch, try, ternary, &&, ||)
 * divided by total node count, normalized.
 *
 * Simple heuristic — not McCabe exact, but sufficient for gap detection.
 */
function estimateComplexity(root: ts.Node, _sourceFile: ts.SourceFile): number {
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
      case ts.SyntaxKind.BinaryExpression: {
        const bin = node as ts.BinaryExpression;
        if (
          bin.operatorToken &&
          (bin.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
            bin.operatorToken.kind === ts.SyntaxKind.BarBarToken)
        ) {
          controlFlow++;
        } else if (node.kind !== ts.SyntaxKind.BinaryExpression) {
          controlFlow++;
        }
        break;
      }
    }
    ts.forEachChild(node, walk);
  }

  walk(root);

  if (totalNodes === 0) return 0;
  // Normalize: typical ratio for complex functions is ~0.08-0.15
  // Scale: 0.0 = no flow, 1.0 = highly complex (~20% control nodes)
  const raw = controlFlow / totalNodes;
  return Math.min(1.0, raw / 0.2);
}

// ─── Embedding (reuses commit_indexer pattern) ───────────────────────────────

class EmbeddingUnavailableError extends Error {
  constructor() {
    super("entity_indexer: openAiApiKey required — indexing skipped");
    this.name = "EmbeddingUnavailableError";
  }
}

async function embedText(text: string): Promise<number[]> {
  const settings = await readSettings();
  const apiKey = getOpenAiApiKey(settings);
  if (!apiKey) {
    throw new EmbeddingUnavailableError();
  }

  const { embed } = await import("ai");
  const { createOpenAI } = await import("@ai-sdk/openai");
  const openai = createOpenAI({ apiKey });
  const { embedding } = await embed({
    model: openai.embedding("text-embedding-3-small"),
    value: text,
  });
  return embedding;
}

/**
 * Batch embed multiple texts. Sends one request per text for now — could be
 * optimized to batch via embedMany if entity count per run is large.
 */
async function embedEntities(
  entities: CodeEntity[],
): Promise<Map<string, number[]>> {
  const map = new Map<string, number[]>();
  for (const entity of entities) {
    try {
      const vec = await embedText(entity.signature);
      map.set(entity.entityId, vec);
    } catch (e) {
      if (e instanceof EmbeddingUnavailableError) throw e;
      logger.warn(`entity_indexer: embed failed for ${entity.name}: ${e}`);
    }
  }
  return map;
}

// ─── Index run ───────────────────────────────────────────────────────────────

/**
 * Indexes code entities from the project's src/ directory.
 *
 * Incremental: only re-indexes files whose content hash (MD5) has changed.
 * Returns the number of entities indexed.
 */
export async function indexCodeEntities(appPath: string): Promise<number> {
  const settings = await readSettings();
  if (!getOpenAiApiKey(settings)) {
    logger.debug("entity_indexer: openAiApiKey absent — skipped");
    return 0;
  }

  await ensureEntityCollection();

  const state = readState(appPath);
  const headSha = getHeadSha(appPath);

  // Walk source files
  const srcDir = path.join(appPath, "src");
  if (!fs.existsSync(srcDir)) return 0;

  const relativeFiles: string[] = [];
  walkSourceFiles(srcDir, appPath, relativeFiles, MAX_FILES_PER_RUN);

  // Filter to only changed files
  const changedFiles: Array<{ relative: string; hash: string; content: string }> = [];
  const newHashes: Record<string, string> = {};

  for (const rel of relativeFiles) {
    const abs = path.join(appPath, rel);
    let content: string;
    try {
      content = fs.readFileSync(abs, "utf-8");
    } catch {
      continue;
    }

    const hash = createHash("md5").update(content).digest("hex");
    newHashes[rel] = hash;

    if (state.fileHashes[rel] === hash) continue; // unchanged — skip
    changedFiles.push({ relative: rel, hash, content });
  }

  if (changedFiles.length === 0) {
    logger.debug("entity_indexer: no files changed — skipping");
    // Still update state (cleanup removed files)
    writeState(appPath, { fileHashes: newHashes, lastHeadSha: headSha });
    return 0;
  }

  logger.info(
    `entity_indexer: ${changedFiles.length} file(s) changed — extracting entities`,
  );

  // Extract all entities from changed files
  const allEntities: CodeEntity[] = [];
  for (const file of changedFiles) {
    try {
      const entities = extractEntities(file.relative, file.content, file.hash, headSha);
      allEntities.push(...entities);
    } catch (err) {
      logger.warn(`entity_indexer: AST parse failed for ${file.relative}:`, err);
    }
  }

  if (allEntities.length === 0) {
    writeState(appPath, { fileHashes: newHashes, lastHeadSha: headSha });
    return 0;
  }

  // Embed all entities
  let vectors: Map<string, number[]>;
  try {
    vectors = await embedEntities(allEntities);
  } catch (e) {
    if (e instanceof EmbeddingUnavailableError) return 0;
    throw e;
  }

  // Upsert to Qdrant
  let indexed = 0;
  const batchSize = 50;
  for (let i = 0; i < allEntities.length; i += batchSize) {
    const batch = allEntities.slice(i, i + batchSize);
    const points = batch
      .filter((e) => vectors.has(e.entityId))
      .map((e) => ({
        id: e.entityId,
        vector: vectors.get(e.entityId)!,
        payload: e,
      }));

    if (points.length === 0) continue;

    try {
      await qdrant("PUT", `/collections/${ENTITIES_COLLECTION}/points`, { points });
      indexed += points.length;
    } catch (err) {
      logger.warn(`entity_indexer: Qdrant upsert failed (batch ${i}):`, err);
    }
  }

  // Cleanup orphan entities: only purge old headSha when this was a FULL reindex
  // (all files scanned). Incremental runs skip cleanup to avoid M47 amnesia race.
  if (changedFiles.length >= Object.keys(newHashes).length * 0.8) {
    try {
      await qdrant("POST", `/collections/${ENTITIES_COLLECTION}/points/delete`, {
        filter: {
          must_not: [{ key: "headSha", match: { value: headSha } }],
        },
      });
      logger.info(`entity_indexer: cleaned orphan entities (headSha != ${headSha.slice(0, 8)})`);
    } catch (err) {
      logger.warn("entity_indexer: orphan cleanup failed (non-fatal):", err);
    }
  }

  // Persist state
  writeState(appPath, { fileHashes: newHashes, lastHeadSha: headSha });
  logger.info(`entity_indexer: indexed ${indexed} entities from ${changedFiles.length} file(s)`);
  return indexed;
}

// ─── Background job ──────────────────────────────────────────────────────────

let _backgroundTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Starts the background code entity indexer.
 * Same pattern as commit_indexer: setTimeout chain, no overlap.
 */
export function startEntityIndexerBackground(appPath: string): void {
  if (_backgroundTimer !== null) return;

  const schedule = (): void => {
    _backgroundTimer = setTimeout(() => {
      _backgroundTimer = null;
      indexCodeEntities(appPath)
        .then((n) => {
          if (n > 0) logger.info(`entity_indexer[bg]: ${n} entities indexed`);
        })
        .catch((err) => logger.warn("entity_indexer[bg]: run failed:", err))
        .finally(() => schedule());
    }, BACKGROUND_INDEX_INTERVAL_MS);
  };

  // Initial run
  indexCodeEntities(appPath)
    .then((n) => {
      if (n > 0) logger.info(`entity_indexer[bg]: initial — ${n} entities indexed`);
    })
    .catch((err) => logger.warn("entity_indexer[bg]: initial run failed:", err))
    .finally(() => schedule());

  logger.info(
    `entity_indexer[bg]: started (interval=${BACKGROUND_INDEX_INTERVAL_MS / 60_000}min)`,
  );
}

export function stopEntityIndexerBackground(): void {
  if (_backgroundTimer !== null) {
    clearTimeout(_backgroundTimer);
    _backgroundTimer = null;
    logger.info("entity_indexer[bg]: stopped");
  }
}

// ─── Search ──────────────────────────────────────────────────────────────────

/**
 * Searches onebrain_code_entities for entities semantically relevant to `query`.
 * Returns empty array gracefully when Qdrant unavailable or embedding fails.
 */
export async function searchCodeEntities(
  query: string,
  limit = 5,
): Promise<EntitySearchResult[]> {
  try {
    let vector: number[];
    try {
      vector = await embedText(query);
    } catch (e) {
      if (e instanceof EmbeddingUnavailableError) return [];
      throw e;
    }

    const result = await qdrant<{
      result: Array<{ payload: CodeEntity; score: number }>;
    }>("POST", `/collections/${ENTITIES_COLLECTION}/points/search`, {
      vector,
      limit,
      with_payload: true,
      score_threshold: 0.60,
    });

    return result.result.map((r) => ({
      entity: r.payload,
      cosine: r.score,
    }));
  } catch (err) {
    logger.warn("entity_indexer: search failed (non-fatal):", err);
    return [];
  }
}
