import { atom } from "jotai";
import type {
  PolicyConfig,
  PolicyEntry,
  PolicyLevel,
  PolicyDomain,
  DynamicRule,
  ElevationRequest,
  ACEStatus,
  PolicyChange,
  ACEConnectionState,
} from "@/ipc/types/governance";
import { POLICY_DOMAIN_META } from "@/ipc/types/governance";

// =============================================================================
// Default Policy Configuration
// =============================================================================

const DEFAULT_POLICIES: PolicyEntry[] = Object.entries(POLICY_DOMAIN_META).map(
  ([domain, meta]) => ({
    domain: domain as PolicyDomain,
    level: meta.defaultLevel,
  }),
);

const DEFAULT_POLICY_CONFIG: PolicyConfig = {
  version: 1,
  epoch: 0,
  policies: DEFAULT_POLICIES,
  updatedAt: new Date().toISOString(),
};

// =============================================================================
// Default Dynamic Rules
// =============================================================================

const DEFAULT_RULES: DynamicRule[] = [
  {
    id: "rule-error-rate",
    name: "High Error Rate Guard",
    condition: "error_rate_high",
    action: "elevate_all",
    targetLevel: "L3",
    enabled: true,
  },
  {
    id: "rule-confidence",
    name: "Sustained Confidence Reward",
    condition: "confidence_sustained",
    action: "lower_default",
    targetLevel: "L1",
    enabled: true,
  },
  {
    id: "rule-offline-24h",
    name: "Founder Offline 24h — Freeze",
    condition: "founder_offline_24h",
    action: "freeze_levels",
    enabled: true,
  },
  {
    id: "rule-dms-48h",
    name: "Dead Man Switch (48h)",
    condition: "founder_offline_48h",
    action: "lockdown",
    enabled: true,
  },
];

// =============================================================================
// Default ACE Status (offline/unknown)
// =============================================================================

const DEFAULT_ACE_STATUS: ACEStatus = {
  state: "offline" as ACEConnectionState,
  healthScore: 0,
  actionsToday: 0,
  errorsToday: 0,
  errorRate1h: 0,
  confidenceAvg7d: 0,
  projects: [],
  pendingProposals: 0,
  pendingElevations: 0,
};

// =============================================================================
// Atoms
// =============================================================================

/** Current policy configuration (domains × levels) */
export const policyConfigAtom = atom<PolicyConfig>(DEFAULT_POLICY_CONFIG);

/** Dynamic rules that auto-adjust levels */
export const dynamicRulesAtom = atom<DynamicRule[]>(DEFAULT_RULES);

/** Pending elevation requests from ACE */
export const elevationRequestsAtom = atom<ElevationRequest[]>([]);

/** Real-time ACE status from gateway */
export const aceStatusAtom = atom<ACEStatus>(DEFAULT_ACE_STATUS);

/** Policy change history */
export const policyHistoryAtom = atom<PolicyChange[]>([]);

/** Whether governance is loading data */
export const governanceLoadingAtom = atom<boolean>(false);

/** Last sync error */
export const governanceSyncErrorAtom = atom<string | null>(null);

// =============================================================================
// Derived Atoms
// =============================================================================

/** Get policy level for a specific domain */
export const policyForDomainAtom = atom((get) => {
  const config = get(policyConfigAtom);
  return (domain: PolicyDomain): PolicyLevel => {
    const entry = config.policies.find((p) => p.domain === domain);
    return entry?.level ?? POLICY_DOMAIN_META[domain].defaultLevel;
  };
});

/** Count of pending elevation requests */
export const pendingElevationCountAtom = atom((get) => {
  return get(elevationRequestsAtom).filter((e) => e.status === "pending").length;
});

/** Is ACE connected? */
export const aceConnectedAtom = atom((get) => {
  return get(aceStatusAtom).state === "connected";
});

/** Are any domains at lockdown (L4)? */
export const hasLockdownDomainsAtom = atom((get) => {
  return get(policyConfigAtom).policies.some((p) => p.level === "L4");
});

/** Active (enabled + triggered) dynamic rules */
export const activeRulesAtom = atom((get) => {
  return get(dynamicRulesAtom).filter((r) => r.enabled && r.lastTriggered);
});
