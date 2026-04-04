import { getRedisClient } from "./redis_client";

/**
 * SkillPattern — SIS Pattern Persistence Schema
 *
 * Repositório central de padrões de código validados pelo ciclo OODA.
 * Armazenado no Redis via hashes (ace:patterns:{skill_id}:{fingerprint}).
 */
export interface SkillPattern {
  code: string;
  complexity: number;
  testsPassed: boolean;
  tokensSaved: number;
  confidenceScore: number;
  lastUsed: number;
  usageCount: number;
}

/**
 * Persiste um novo padrão de código no cache.
 * TTL padrão: 30 dias.
 */
export async function storePattern(
  skillId: string,
  fingerprint: string,
  pattern: SkillPattern,
): Promise<void> {
  const redis = await getRedisClient();
  if (!redis) return;

  const key = `ace:patterns:${skillId}:${fingerprint}`;
  await redis.hSet(key, {
    code: pattern.code,
    complexity: String(pattern.complexity),
    tests_passed: String(pattern.testsPassed),
    tokens_saved: String(pattern.tokensSaved),
    confidence_score: String(pattern.confidenceScore),
    last_used: String(pattern.lastUsed),
    usage_count: String(pattern.usageCount),
  });
  await redis.expire(key, 86400 * 30); // 30 dias TTL
}

/**
 * Recupera um padrão do cache via skillId e fingerprint (hash do contexto).
 */
export async function getPattern(
  skillId: string,
  fingerprint: string,
): Promise<SkillPattern | null> {
  const redis = await getRedisClient();
  if (!redis) return null;

  const key = `ace:patterns:${skillId}:${fingerprint}`;
  const data = await redis.hGetAll(key);

  if (!data || !data.code) return null;

  return {
    code: data.code,
    complexity: parseFloat(data.complexity || "0"),
    testsPassed: data.tests_passed === "true",
    tokensSaved: parseInt(data.tokens_saved || "0"),
    confidenceScore: parseFloat(data.confidence_score || "0"),
    lastUsed: parseInt(data.last_used || "0"),
    usageCount: parseInt(data.usage_count || "0"),
  };
}

/**
 * Registra o uso de um padrão e atualiza o score de confiança.
 */
export async function recordPatternUsage(
  skillId: string,
  fingerprint: string,
  success: boolean,
): Promise<void> {
  const redis = await getRedisClient();
  if (!redis) return;

  const key = `ace:patterns:${skillId}:${fingerprint}`;

  // Incrementa contador de uso
  await redis.hIncrBy(key, "usage_count", 1);
  await redis.hSet(key, "last_used", String(Date.now()));

  if (success) {
    // Reforço positivo: aumenta confiança em até 0.1 por uso bem-sucedido
    const current = parseFloat(
      (await redis.hGet(key, "confidence_score")) || "0",
    );
    const newScore = Math.min(1.0, current + 0.1);
    await redis.hSet(key, "confidence_score", String(newScore));
  }
}

/**
 * Lista todos os fingerprints de padrões associados a uma skill específica.
 */
export async function findPatternsBySkill(skillId: string): Promise<string[]> {
  const redis = await getRedisClient();
  if (!redis) return [];

  const pattern = `ace:patterns:${skillId}:*`;
  const keys: string[] = [];

  // SCAN iterativo para evitar lock do Redis em bases grandes
  for await (const key of redis.scanIterator({ MATCH: pattern, COUNT: 100 })) {
    keys.push(key);
  }

  return keys;
}

/**
 * Associa um trigger (ex: erro específico) a um padrão de correção conhecido.
 */
export async function registerTrigger(
  triggerName: string,
  fingerprint: string,
): Promise<void> {
  const redis = await getRedisClient();
  if (!redis) return;

  // Armazena em um Set para unicidade
  await redis.sAdd(`ace:trigger:${triggerName}:patterns`, fingerprint);
}

/**
 * Critério de Promoção: Um padrão é considerado "Promoted" (confiável)
 * se foi usado 5+ vezes, tem confiança >= 0.5 e passou nos testes.
 */
export function isPromoted(pattern: SkillPattern): boolean {
  return (
    pattern.usageCount >= 5 && pattern.confidenceScore >= 0.5 && pattern.testsPassed
  );
}
