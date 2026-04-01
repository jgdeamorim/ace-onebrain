import log from "electron-log";

const logger = log.scope("pii_filter");

// ─── PII Filter ───────────────────────────────────────────────────────────────
//
// M47: deny-by-default — all text passing through telemetry (Langfuse, logs)
// must be scrubbed. Apply filterPii() before ANY external data emission.
//
// Pattern hierarchy:
//   1. Static regex patterns (PII_PATTERNS)
//   2. High-entropy token detection (dynamic secrets, tokens, hashes)
//
// filterPiiFromObject() recursively walks Record values — safe for LLM payloads.

export interface PiiFilterResult {
  filtered: string;
  redactedCount: number;
  reasons: string[];
}

interface PiiPattern {
  name: string;
  pattern: RegExp;
}

export const PII_PATTERNS: PiiPattern[] = [
  {
    name: "email",
    pattern: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
  },
  {
    name: "api_key_generic",
    pattern: /\b(sk-[a-zA-Z0-9]{20,}|pk-[a-zA-Z0-9]{20,})/g,
  },
  {
    name: "jwt",
    pattern:
      /eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/g,
  },
  {
    name: "ipv4_private",
    pattern:
      /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g,
  },
  {
    name: "absolute_path_home",
    pattern: /\/home\/[a-zA-Z0-9_.-]+\/[^\s"']*/g,
  },
  {
    name: "windows_path_user",
    pattern: /C:\\Users\\[^\s"'\\]+\\/gi,
  },
  {
    name: "env_value",
    // Lookbehind: value that follows an ALL_CAPS_VAR= assignment
    pattern: /(?<=[A-Z_]{3,}=)[^\s\n]+/g,
  },
];

export const BLOCKED_FILE_EXTENSIONS: string[] = [
  ".env",
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".jks",
  ".keystore",
];

// ─── Shannon Entropy ──────────────────────────────────────────────────────────

/**
 * Calculates the Shannon entropy of a string (bits per character).
 * Used to detect high-entropy tokens that are likely dynamic secrets.
 */
function shannonEntropy(str: string): number {
  if (str.length === 0) return 0;

  const freq = new Map<string, number>();
  for (const ch of str) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }

  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / str.length;
    entropy -= p * Math.log2(p);
  }

  return entropy;
}

// ─── High-entropy detection constants ────────────────────────────────────────

const ENTROPY_THRESHOLD = 4.5;
const ENTROPY_MIN_LENGTH = 20;
const HIGH_ENTROPY_PLACEHOLDER = "[HIGH_ENTROPY_SECRET]";

// Prefixes that produce high-entropy strings but are NOT secrets
// (e.g. Vite chunk hashes, content-addressable paths, integrity hashes)
const ENTROPY_WHITELIST_PREFIXES = [
  "sha256-",
  "sha384-",
  "sha512-",
  "md5-",
  "integrity-",
  // Vite/webpack chunk names: filename.abc12345.js
  /^[a-zA-Z0-9_-]+\.[a-f0-9]{8,}\.(js|css|wasm)$/,
] as const;

function isEntropyWhitelisted(token: string): boolean {
  for (const rule of ENTROPY_WHITELIST_PREFIXES) {
    if (typeof rule === "string" && token.startsWith(rule)) return true;
    if (rule instanceof RegExp && rule.test(token)) return true;
  }
  return false;
}

// ─── Core filter ─────────────────────────────────────────────────────────────

/**
 * Applies all PII_PATTERNS and high-entropy detection to `text`.
 * Returns the sanitised string, total count of redactions, and reasons list.
 */
export function filterPii(text: string): PiiFilterResult {
  let filtered = text;
  let redactedCount = 0;
  const reasons: string[] = [];

  // 1. Static regex patterns
  for (const { name, pattern } of PII_PATTERNS) {
    // Reset lastIndex — patterns use /g flag; safe to reuse across calls after reset
    pattern.lastIndex = 0;

    const matches = filtered.match(pattern);
    if (matches && matches.length > 0) {
      redactedCount += matches.length;
      reasons.push(`${name}(${matches.length})`);
      // Reset again before replace (match already moved lastIndex)
      pattern.lastIndex = 0;
      filtered = filtered.replace(pattern, `[REDACTED:${name}]`);
      logger.debug(`pii_filter: redacted ${matches.length} match(es) for pattern "${name}"`);
    }
  }

  // 2. High-entropy token detection
  //    Tokenise on whitespace; each token is checked independently.
  const tokens = filtered.split(/\s+/);
  const rebuiltTokens: string[] = [];

  for (const token of tokens) {
    if (
      token.length > ENTROPY_MIN_LENGTH &&
      !token.includes(" ") &&
      shannonEntropy(token) > ENTROPY_THRESHOLD &&
      !isEntropyWhitelisted(token)
    ) {
      redactedCount += 1;
      reasons.push("high_entropy_secret(1)");
      logger.debug(
        `pii_filter: high-entropy token redacted (len=${token.length}, entropy=${shannonEntropy(token).toFixed(2)})`
      );
      rebuiltTokens.push(HIGH_ENTROPY_PLACEHOLDER);
    } else {
      rebuiltTokens.push(token);
    }
  }

  // Preserve original whitespace structure as closely as possible
  // by re-joining with single spaces (split already collapsed whitespace runs)
  filtered = rebuiltTokens.join(" ");

  return { filtered, redactedCount, reasons };
}

// ─── Object-level recursive filter ───────────────────────────────────────────

/**
 * Recursively applies filterPii to every string value in a plain object.
 * Does NOT mutate the original object — returns a deep-filtered copy.
 */
export function filterPiiFromObject(
  obj: Record<string, unknown>
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string") {
      const { filtered, redactedCount } = filterPii(v);
      if (redactedCount > 0) {
        logger.debug(`pii_filter: key "${k}" had ${redactedCount} redaction(s)`);
      }
      result[k] = filtered;
    } else if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      result[k] = filterPiiFromObject(v as Record<string, unknown>);
    } else if (Array.isArray(v)) {
      result[k] = v.map((item) => {
        if (typeof item === "string") {
          return filterPii(item).filtered;
        }
        if (item !== null && typeof item === "object" && !Array.isArray(item)) {
          return filterPiiFromObject(item as Record<string, unknown>);
        }
        return item;
      });
    } else {
      result[k] = v;
    }
  }

  return result;
}
