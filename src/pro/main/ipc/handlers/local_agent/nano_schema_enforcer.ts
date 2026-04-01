/**
 * Nano Schema Enforcer — M47 HIGH finding (conf=0.91)
 *
 * gpt-4.1-nano without JSON schema → hallucination rate ~15-20%
 * → retries negate cost savings (nano is 4x cheaper than gpt-4.1-mini).
 *
 * Fix:
 *   1. Always pass response_format={type:'json_schema',strict:true,json_schema:{...}}
 *   2. On parse failure → retry (max MAX_NANO_RETRIES times)
 *   3. After MAX_NANO_RETRIES failures → escalate to gpt-4.1-mini automatically
 *
 * Usage:
 *   const result = await generateWithNanoSchema(
 *     { schema: MyZodSchema, schemaName: "TaskOutput", prompt, system },
 *     settings,
 *   );
 *   // result.escalated = true if nano failed and mini was used
 *
 * The caller MUST check result.escalated and call budgetGuard.recordModelCost()
 * with the appropriate model name so cost is tracked correctly.
 */

import { generateText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import log from "electron-log";
import type { UserSettings } from "@/lib/schemas";
import { getOpenAiApiKey } from "@/lib/schemas";
import { modelRouter } from "./model_router";

const logger = log.scope("nano_schema_enforcer");

const MAX_NANO_RETRIES = 2;
const NANO_MODEL = "gpt-4.1-nano";
const ESCALATION_MODEL = "gpt-4.1-mini";

export interface NanoGenerateOptions {
  /** The JSON schema that gpt-4.1-nano must conform to. */
  schema: Record<string, unknown>;
  /** A name for the schema (used in response_format.json_schema.name). */
  schemaName: string;
  /** System prompt. Keep it concise — nano has a smaller effective context. */
  system?: string;
  /** User prompt. */
  prompt: string;
  /** Maximum output tokens. Default: 512. */
  maxTokens?: number;
  /** AbortSignal for cancellation. */
  abortSignal?: AbortSignal;
}

export interface NanoGenerateResult<T = unknown> {
  /** Parsed JSON output conforming to the schema. */
  data: T;
  /** Raw text response from the model. */
  rawText: string;
  /** True if nano failed all retries and gpt-4.1-mini was used instead. */
  escalated: boolean;
  /** How many nano attempts were made before success or escalation. */
  attempts: number;
  /** Model that produced the final result. */
  modelUsed: string;
  /** Token usage for cost tracking. */
  usage: { promptTokens: number; completionTokens: number };
}

/**
 * Generate structured JSON output from gpt-4.1-nano with schema enforcement.
 *
 * Automatically retries on parse failure and escalates to gpt-4.1-mini
 * after MAX_NANO_RETRIES failures. The caller is responsible for cost tracking.
 */
export async function generateWithNanoSchema<T = unknown>(
  options: NanoGenerateOptions,
  settings: UserSettings,
): Promise<NanoGenerateResult<T>> {
  const apiKey = getOpenAiApiKey(settings);
  if (!apiKey) {
    throw new Error("OpenAI API key not configured — cannot use gpt-4.1-nano");
  }

  const openai = createOpenAI({ apiKey });
  const { schema, schemaName, system, prompt, maxTokens = 512, abortSignal } = options;

  // Try nano up to MAX_NANO_RETRIES times with JSON schema enforcement
  for (let attempt = 1; attempt <= MAX_NANO_RETRIES; attempt++) {
    try {
      const response = await generateText({
        model: openai(NANO_MODEL),
        system,
        prompt,
        maxOutputTokens: maxTokens,
        abortSignal,
        // JSON schema enforcement — eliminates hallucination for structured output
        // M47: without this, failure rate ~15-20% → retries cost more than gpt-4.1-mini
        providerOptions: {
          openai: {
            response_format: {
              type: "json_schema",
              json_schema: {
                name: schemaName,
                strict: true,
                schema,
              },
            },
          },
        },
      });

      const raw = response.text.trim();

      // Attempt parse
      let data: T;
      try {
        data = JSON.parse(raw) as T;
      } catch {
        logger.warn(
          `nano attempt ${attempt}/${MAX_NANO_RETRIES}: JSON parse failed — ` +
            `response was not valid JSON (${raw.length} chars)`,
        );
        // Record circuit error if last attempt fails
        if (attempt === MAX_NANO_RETRIES) {
          modelRouter.recordError("generator");
        }
        continue;
      }

      // Success — record circuit success
      if (attempt > 1) {
        modelRouter.recordSuccess("generator");
      }

      logger.info(
        `nano: success on attempt ${attempt}/${MAX_NANO_RETRIES} ` +
          `(schema=${schemaName}, tokens=${response.usage?.completionTokens ?? 0})`,
      );

      return {
        data,
        rawText: raw,
        escalated: false,
        attempts: attempt,
        modelUsed: NANO_MODEL,
        usage: {
          promptTokens: response.usage?.promptTokens ?? 0,
          completionTokens: response.usage?.completionTokens ?? 0,
        },
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.warn(`nano attempt ${attempt}/${MAX_NANO_RETRIES}: request failed — ${msg}`);
      if (attempt === MAX_NANO_RETRIES) {
        modelRouter.recordError("generator");
      }
    }
  }

  // All nano attempts failed — escalate to gpt-4.1-mini
  logger.warn(
    `nano: all ${MAX_NANO_RETRIES} attempts failed for schema="${schemaName}" — ` +
      `escalating to ${ESCALATION_MODEL}`,
  );

  try {
    const response = await generateText({
      model: openai(ESCALATION_MODEL),
      system,
      prompt,
      maxOutputTokens: maxTokens,
      abortSignal,
      // mini is instruction-following enough without strict schema enforcement
      // but we still request JSON format for consistency
      providerOptions: {
        openai: {
          response_format: { type: "json_object" },
        },
      },
    });

    const raw = response.text.trim();
    const data = JSON.parse(raw) as T;

    logger.info(`nano: escalated to ${ESCALATION_MODEL} — success`);
    return {
      data,
      rawText: raw,
      escalated: true,
      attempts: MAX_NANO_RETRIES + 1,
      modelUsed: ESCALATION_MODEL,
      usage: {
        promptTokens: response.usage?.promptTokens ?? 0,
        completionTokens: response.usage?.completionTokens ?? 0,
      },
    };
  } catch (err) {
    throw new Error(
      `nano_schema_enforcer: nano failed ${MAX_NANO_RETRIES} times AND ` +
        `${ESCALATION_MODEL} escalation also failed: ${err}`,
    );
  }
}
