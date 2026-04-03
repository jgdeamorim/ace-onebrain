import type {
  PolicyConfig,
  PolicyLevel,
  PolicyDomain,
  DynamicRule,
  DynamicRuleCondition,
  ACEStatus,
  PolicyChange,
} from "@/ipc/types/governance";
import { POLICY_DOMAIN_META } from "@/ipc/types/governance";

// =============================================================================
// Policy Evaluation
// =============================================================================

const LEVEL_ORDER: PolicyLevel[] = ["L0", "L1", "L2", "L3", "L4"];

function levelIndex(level: PolicyLevel): number {
  return LEVEL_ORDER.indexOf(level);
}

/** Compare policy levels. Returns negative if a < b, 0 if equal, positive if a > b */
export function compareLevels(a: PolicyLevel, b: PolicyLevel): number {
  return levelIndex(a) - levelIndex(b);
}

/** Get the stricter of two levels */
export function stricterLevel(a: PolicyLevel, b: PolicyLevel): PolicyLevel {
  return levelIndex(a) >= levelIndex(b) ? a : b;
}

/** Get policy level for a domain from config */
export function getPolicyLevel(config: PolicyConfig, domain: PolicyDomain): PolicyLevel {
  const entry = config.policies.find((p) => p.domain === domain);
  return entry?.level ?? POLICY_DOMAIN_META[domain].defaultLevel;
}

// =============================================================================
// Action Evaluation — Can ACE do this?
// =============================================================================

export type ActionDecision = {
  allowed: boolean;
  level: PolicyLevel;
  requiresReview: boolean;
  autoApproveThreshold: number | null; // null = no auto-approve
  reason: string;
};

/**
 * Evaluate whether ACE can perform an action in a given domain.
 * Auto-approve threshold is per-domain (0.95 for critical domains like data/billing/security).
 * @param config Current policy configuration
 * @param domain The domain of the action
 * @param confidence ACE's confidence in the action (0-1)
 */
export function evaluateAction(
  config: PolicyConfig,
  domain: PolicyDomain,
  confidence: number,
): ActionDecision {
  const level = getPolicyLevel(config, domain);
  const threshold = POLICY_DOMAIN_META[domain].autoApproveThreshold;

  switch (level) {
    case "L0":
      return {
        allowed: true,
        level,
        requiresReview: false,
        autoApproveThreshold: null,
        reason: "Free tier — ACE acts without restriction",
      };
    case "L1":
      return {
        allowed: true,
        level,
        requiresReview: false,
        autoApproveThreshold: null,
        reason: "Notify tier — ACE executes and reports",
      };
    case "L2":
      if (confidence >= threshold) {
        return {
          allowed: true,
          level,
          requiresReview: false,
          autoApproveThreshold: threshold,
          reason: `Auto-approved (confidence ${(confidence * 100).toFixed(0)}% >= ${(threshold * 100).toFixed(0)}%)`,
        };
      }
      return {
        allowed: false,
        level,
        requiresReview: true,
        autoApproveThreshold: threshold,
        reason: `Requires review (confidence ${(confidence * 100).toFixed(0)}% < ${(threshold * 100).toFixed(0)}%)`,
      };
    case "L3":
      return {
        allowed: false,
        level,
        requiresReview: true,
        autoApproveThreshold: null,
        reason: "Review required — OneBrain must approve",
      };
    case "L4":
      return {
        allowed: false,
        level,
        requiresReview: false,
        autoApproveThreshold: null,
        reason: "Blocked — human-only action",
      };
  }
}

// =============================================================================
// Dynamic Rules Engine
// =============================================================================

export type RuleEvaluation = {
  ruleId: string;
  triggered: boolean;
  reason: string;
  suggestedChanges: Array<{ domain: PolicyDomain; newLevel: PolicyLevel }>;
};

function evaluateCondition(condition: DynamicRuleCondition, status: ACEStatus): boolean {
  switch (condition) {
    case "error_rate_high":
      return status.errorRate1h > 0.10;
    case "confidence_sustained":
      return status.confidenceAvg7d > 0.92;
    case "founder_offline_24h": {
      if (!status.founderOfflineSince) return false;
      const offlineMs = Date.now() - new Date(status.founderOfflineSince).getTime();
      return offlineMs > 24 * 60 * 60 * 1000;
    }
    case "founder_offline_48h": {
      if (!status.founderOfflineSince) return false;
      const offlineMs = Date.now() - new Date(status.founderOfflineSince).getTime();
      return offlineMs > 48 * 60 * 60 * 1000;
    }
    case "manual_lockdown":
      return false; // Only triggered manually
  }
}

/**
 * Evaluate all dynamic rules against current ACE status.
 * Returns list of rule evaluations with suggested policy changes.
 */
export function evaluateDynamicRules(
  rules: DynamicRule[],
  status: ACEStatus,
  currentConfig: PolicyConfig,
): RuleEvaluation[] {
  return rules
    .filter((r) => r.enabled)
    .map((rule) => {
      const triggered = evaluateCondition(rule.condition, status);

      if (!triggered) {
        return { ruleId: rule.id, triggered: false, reason: "Condition not met", suggestedChanges: [] };
      }

      const changes: Array<{ domain: PolicyDomain; newLevel: PolicyLevel }> = [];

      switch (rule.action) {
        case "elevate_all":
          if (rule.targetLevel) {
            for (const policy of currentConfig.policies) {
              if (compareLevels(policy.level, rule.targetLevel) < 0) {
                changes.push({ domain: policy.domain, newLevel: rule.targetLevel });
              }
            }
          }
          break;
        case "lower_default":
          if (rule.targetLevel) {
            for (const policy of currentConfig.policies) {
              if (compareLevels(policy.level, rule.targetLevel) > 0 && !policy.overriddenBy) {
                changes.push({ domain: policy.domain, newLevel: rule.targetLevel });
              }
            }
          }
          break;
        case "freeze_levels":
          // No changes — just prevent further elevations
          break;
        case "lockdown":
          for (const policy of currentConfig.policies) {
            if (policy.level !== "L4") {
              changes.push({ domain: policy.domain, newLevel: "L4" });
            }
          }
          break;
      }

      return {
        ruleId: rule.id,
        triggered: true,
        reason: `Rule "${rule.name}" triggered: ${rule.condition}`,
        suggestedChanges: changes,
      };
    });
}

// =============================================================================
// Dead Man Switch
// =============================================================================

export type DeadManSwitchState = {
  active: boolean;
  offlineHours: number;
  degradationLevel: "none" | "freeze" | "lockdown";
  message: string;
};

/**
 * Evaluate Dead Man Switch state based on founder offline duration.
 * Grace period: health domain (L0) always remains accessible so ACE can self-heal infra.
 * 0-24h: normal
 * 24-48h: freeze levels (no new elevations), but health+containers stay operational
 * 48h+: lockdown (most domains L4), health stays at L1 so ACE can still report
 *
 * Note: founderOfflineSince tracks consecutive offline time. A brief reconnection
 * (even a single successful health poll) resets the timer, preventing false triggers
 * from transient internet outages.
 */
export function evaluateDeadManSwitch(status: ACEStatus): DeadManSwitchState {
  if (!status.founderOfflineSince) {
    return { active: false, offlineHours: 0, degradationLevel: "none", message: "Founder connected" };
  }

  const offlineMs = Date.now() - new Date(status.founderOfflineSince).getTime();
  const offlineHours = offlineMs / (60 * 60 * 1000);

  if (offlineHours < 24) {
    return {
      active: false,
      offlineHours,
      degradationLevel: "none",
      message: `Founder offline ${offlineHours.toFixed(1)}h — within safe window`,
    };
  }

  if (offlineHours < 48) {
    return {
      active: true,
      offlineHours,
      degradationLevel: "freeze",
      message: `Founder offline ${offlineHours.toFixed(1)}h — levels frozen, no elevations. Health/containers remain operational.`,
    };
  }

  return {
    active: true,
    offlineHours,
    degradationLevel: "lockdown",
    message: `Founder offline ${offlineHours.toFixed(1)}h — DEAD MAN SWITCH: most domains locked. Health stays at L1 for self-reporting.`,
  };
}

// =============================================================================
// Apply Dynamic Rule Changes
// =============================================================================

/**
 * Apply evaluated rule changes to a policy config, producing a new config + history entries.
 */
export function applyRuleChanges(
  config: PolicyConfig,
  evaluations: RuleEvaluation[],
): { config: PolicyConfig; changes: PolicyChange[] } {
  const changes: PolicyChange[] = [];
  let updatedPolicies = [...config.policies];

  for (const evaluation of evaluations) {
    if (!evaluation.triggered) continue;

    for (const change of evaluation.suggestedChanges) {
      const currentEntry = updatedPolicies.find((p) => p.domain === change.domain);
      if (!currentEntry) continue;

      const previousLevel = currentEntry.level;
      if (previousLevel === change.newLevel) continue;

      updatedPolicies = updatedPolicies.map((p) =>
        p.domain === change.domain
          ? {
              ...p,
              level: change.newLevel,
              overriddenAt: new Date().toISOString(),
              overriddenBy: "dynamic_rule" as const,
            }
          : p,
      );

      changes.push({
        id: `change-${Date.now()}-${change.domain}`,
        domain: change.domain,
        previousLevel,
        newLevel: change.newLevel,
        changedBy: "dynamic_rule",
        reason: evaluation.reason,
        timestamp: new Date().toISOString(),
      });
    }
  }

  return {
    config: {
      ...config,
      epoch: config.epoch + (changes.length > 0 ? 1 : 0),
      policies: updatedPolicies,
      updatedAt: changes.length > 0 ? new Date().toISOString() : config.updatedAt,
    },
    changes,
  };
}
