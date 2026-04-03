import { z } from "zod";
import { defineContract, createClient } from "../contracts/core";

// =============================================================================
// Governance Types — ACE Autonomous Governance (5 Levels)
// =============================================================================

/**
 * Policy Levels (0-4): Define how much autonomy ACE has per domain.
 * 0 = Free (no notification)
 * 1 = Execute + Notify
 * 2 = Propose + Auto-approve if confidence ≥ 0.90
 * 3 = Propose + OneBrain review required
 * 4 = Blocked (human only)
 */
export const PolicyLevel = z.enum(["L0", "L1", "L2", "L3", "L4"]);
export type PolicyLevel = z.infer<typeof PolicyLevel>;

export const POLICY_LEVEL_META: Record<PolicyLevel, { label: string; description: string; color: string }> = {
  L0: { label: "Free", description: "ACE acts freely, no notification", color: "emerald" },
  L1: { label: "Notify", description: "ACE executes and notifies", color: "blue" },
  L2: { label: "Auto-Approve", description: "ACE proposes, auto-approve if confidence ≥ 0.90", color: "amber" },
  L3: { label: "Review Required", description: "ACE proposes, OneBrain must review", color: "orange" },
  L4: { label: "Blocked", description: "Human-only, ACE cannot act", color: "red" },
};

/**
 * Policy Domains: Categories of actions ACE can perform.
 */
export const PolicyDomain = z.enum([
  "health",       // health checks, logs, metrics
  "containers",   // restart containers, rebuild index
  "config",       // patches, config changes
  "code",         // code changes, PRs
  "deploy",       // deploy to staging/production
  "data",         // database operations, migrations
  "billing",      // billing, subscriptions, costs
  "security",     // firewall, keys, certificates
]);
export type PolicyDomain = z.infer<typeof PolicyDomain>;

export const POLICY_DOMAIN_META: Record<PolicyDomain, { label: string; icon: string; defaultLevel: PolicyLevel; autoApproveThreshold: number }> = {
  health:     { label: "Health & Metrics",    icon: "Activity",     defaultLevel: "L0", autoApproveThreshold: 0.90 },
  containers: { label: "Containers",          icon: "Box",          defaultLevel: "L1", autoApproveThreshold: 0.90 },
  config:     { label: "Configuration",       icon: "Settings2",    defaultLevel: "L2", autoApproveThreshold: 0.90 },
  code:       { label: "Code Changes",        icon: "Terminal",     defaultLevel: "L3", autoApproveThreshold: 0.90 },
  deploy:     { label: "Deployments",         icon: "Rocket",       defaultLevel: "L3", autoApproveThreshold: 0.95 },
  data:       { label: "Data & Databases",    icon: "Database",     defaultLevel: "L4", autoApproveThreshold: 0.95 },
  billing:    { label: "Billing & Costs",     icon: "CreditCard",   defaultLevel: "L4", autoApproveThreshold: 0.95 },
  security:   { label: "Security",            icon: "Shield",       defaultLevel: "L4", autoApproveThreshold: 0.95 },
};

// =============================================================================
// Policy Configuration
// =============================================================================

export const PolicyEntrySchema = z.object({
  domain: PolicyDomain,
  level: PolicyLevel,
  overriddenAt: z.string().datetime().optional(), // ISO timestamp of manual override
  overriddenBy: z.enum(["founder", "dynamic_rule", "dead_man_switch"]).optional(),
});
export type PolicyEntry = z.infer<typeof PolicyEntrySchema>;

export const PolicyConfigSchema = z.object({
  version: z.number(),
  epoch: z.number(), // incremented on each sync
  policies: z.array(PolicyEntrySchema),
  updatedAt: z.string().datetime(),
  signedBy: z.string().optional(), // Ed25519 public key ID (Phase 2)
});
export type PolicyConfig = z.infer<typeof PolicyConfigSchema>;

// =============================================================================
// Dynamic Rules
// =============================================================================

export const DynamicRuleCondition = z.enum([
  "error_rate_high",        // ace_error_rate > 10% in 1h
  "confidence_sustained",   // ace_confidence_avg > 0.92 for 7d
  "founder_offline_24h",    // founder offline > 24h
  "founder_offline_48h",    // founder offline > 48h (Dead Man Switch)
  "manual_lockdown",        // founder triggered lockdown
]);
export type DynamicRuleCondition = z.infer<typeof DynamicRuleCondition>;

export const DynamicRuleAction = z.enum([
  "elevate_all",     // raise all domains to specified level
  "lower_default",   // lower default level (more autonomy)
  "freeze_levels",   // freeze current levels, no elevations
  "lockdown",        // all domains to L4
]);
export type DynamicRuleAction = z.infer<typeof DynamicRuleAction>;

export const DynamicRuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  condition: DynamicRuleCondition,
  action: DynamicRuleAction,
  targetLevel: PolicyLevel.optional(),
  enabled: z.boolean(),
  lastTriggered: z.string().datetime().optional(),
});
export type DynamicRule = z.infer<typeof DynamicRuleSchema>;

// =============================================================================
// Elevation Requests
// =============================================================================

export const ElevationStatus = z.enum(["pending", "approved", "rejected", "expired"]);
export type ElevationStatus = z.infer<typeof ElevationStatus>;

export const ElevationRequestSchema = z.object({
  id: z.string(),
  domain: PolicyDomain,
  currentLevel: PolicyLevel,
  requestedLevel: PolicyLevel,
  reason: z.string(),
  context: z.string().optional(),        // additional context from ACE
  confidence: z.number().min(0).max(1),
  requestedAt: z.string().datetime(),
  expiresAt: z.string().datetime(),      // auto-expire if not reviewed
  status: ElevationStatus,
  reviewedAt: z.string().datetime().optional(),
  reviewNote: z.string().optional(),
  conditions: z.string().optional(),     // conditions applied on approval
});
export type ElevationRequest = z.infer<typeof ElevationRequestSchema>;

// =============================================================================
// ACE Status
// =============================================================================

export const ACEConnectionState = z.enum(["connected", "autonomous", "reconnecting", "offline"]);
export type ACEConnectionState = z.infer<typeof ACEConnectionState>;

export const ACEStatusSchema = z.object({
  state: ACEConnectionState,
  healthScore: z.number().min(0).max(100),
  lastSyncAt: z.string().datetime().optional(),
  lastSyncEpoch: z.number().optional(),
  uptime: z.string().optional(),            // human-readable uptime
  actionsToday: z.number(),
  errorsToday: z.number(),
  errorRate1h: z.number(),                  // error rate last hour (0-1)
  confidenceAvg7d: z.number(),              // average confidence last 7 days (0-1)
  founderOfflineSince: z.string().datetime().optional(),
  projects: z.array(z.string()),
  pendingProposals: z.number(),
  pendingElevations: z.number(),
});
export type ACEStatus = z.infer<typeof ACEStatusSchema>;

// =============================================================================
// Policy History
// =============================================================================

export const PolicyChangeSchema = z.object({
  id: z.string(),
  domain: PolicyDomain,
  previousLevel: PolicyLevel,
  newLevel: PolicyLevel,
  changedBy: z.enum(["founder", "dynamic_rule", "elevation", "dead_man_switch", "sync"]),
  reason: z.string(),
  timestamp: z.string().datetime(),
});
export type PolicyChange = z.infer<typeof PolicyChangeSchema>;

// =============================================================================
// Governance Contracts (IPC)
// =============================================================================

export const governanceContracts = {
  getPolicies: defineContract({
    channel: "governance:get-policies",
    input: z.void(),
    output: PolicyConfigSchema,
  }),

  updatePolicy: defineContract({
    channel: "governance:update-policy",
    input: z.object({
      domain: PolicyDomain,
      level: PolicyLevel,
    }),
    output: PolicyConfigSchema,
  }),

  getDynamicRules: defineContract({
    channel: "governance:get-rules",
    input: z.void(),
    output: z.array(DynamicRuleSchema),
  }),

  toggleRule: defineContract({
    channel: "governance:toggle-rule",
    input: z.object({ ruleId: z.string(), enabled: z.boolean() }),
    output: z.array(DynamicRuleSchema),
  }),

  getElevations: defineContract({
    channel: "governance:get-elevations",
    input: z.void(),
    output: z.array(ElevationRequestSchema),
  }),

  reviewElevation: defineContract({
    channel: "governance:review-elevation",
    input: z.object({
      elevationId: z.string(),
      decision: z.enum(["approve", "reject"]),
      note: z.string().optional(),
      conditions: z.string().optional(),
    }),
    output: ElevationRequestSchema,
  }),

  getPolicyHistory: defineContract({
    channel: "governance:get-history",
    input: z.object({ limit: z.number().optional() }),
    output: z.array(PolicyChangeSchema),
  }),

  getACEStatus: defineContract({
    channel: "governance:get-ace-status",
    input: z.void(),
    output: ACEStatusSchema,
  }),

  syncPolicies: defineContract({
    channel: "governance:sync",
    input: z.void(),
    output: z.object({ success: z.boolean(), epoch: z.number() }),
  }),

  lockdown: defineContract({
    channel: "governance:lockdown",
    input: z.void(),
    output: PolicyConfigSchema,
  }),
} as const;

export const governanceClient = createClient(governanceContracts);
