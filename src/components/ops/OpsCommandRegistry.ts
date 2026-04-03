import {
  Activity,
  Box,
  Database,
  FileText,
  HardDrive,
  HeartPulse,
  RefreshCw,
  Server,
  type LucideIcon,
} from "lucide-react";

export type OpsCategory = "health" | "containers" | "logs" | "data";

export type OpsOutputMode = "json" | "text" | "log";

export interface OpsCommand {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  category: OpsCategory;
  tauriCommand: string;
  args?: Record<string, string | number | boolean>;
  requiresConfirm: boolean;
  promptPlaceholder?: string;
  promptPattern?: string;
  outputMode: OpsOutputMode;
}

export const OPS_CATEGORIES: Record<OpsCategory, { label: string; icon: LucideIcon }> = {
  health: { label: "Health", icon: HeartPulse },
  containers: { label: "Containers", icon: Box },
  logs: { label: "Logs", icon: FileText },
  data: { label: "Data", icon: Database },
};

export const OPS_COMMANDS: OpsCommand[] = [
  // --- Health ---
  {
    id: "ace-health",
    label: "ACE Health",
    description: "Check ACE gateway connectivity and status",
    icon: HeartPulse,
    category: "health",
    tauriCommand: "ace_health",
    requiresConfirm: false,
    outputMode: "json",
  },
  {
    id: "infra-status",
    label: "Infrastructure Status",
    description: "Probe datastores (Qdrant, MongoDB, Redis) and VPS nodes",
    icon: Server,
    category: "health",
    tauriCommand: "infra_status",
    requiresConfirm: false,
    outputMode: "json",
  },
  {
    id: "ace-dashboard",
    label: "ACE Dashboard",
    description: "Full dashboard snapshot: gaps, cycles, containers",
    icon: Activity,
    category: "health",
    tauriCommand: "ace_dashboard",
    args: { project: "ace" },
    requiresConfirm: false,
    outputMode: "json",
  },
  {
    id: "llm-usage",
    label: "LLM Usage",
    description: "Token usage and cost summary from ACE gateway",
    icon: Activity,
    category: "health",
    tauriCommand: "ace_usage",
    requiresConfirm: false,
    outputMode: "json",
  },

  // --- Containers ---
  {
    id: "ace-containers",
    label: "List Containers",
    description: "List running containers on vs1 via ACE gateway",
    icon: Box,
    category: "containers",
    tauriCommand: "ace_containers",
    requiresConfirm: false,
    outputMode: "json",
  },
  {
    id: "ace-restart",
    label: "Restart Container",
    description: "Restart a specific container (prompts for name)",
    icon: RefreshCw,
    category: "containers",
    tauriCommand: "ace_restart_container",
    args: { name: "" },
    requiresConfirm: true,
    promptPlaceholder: "Container name (e.g. ace-engine)",
    promptPattern: "^[a-zA-Z0-9][a-zA-Z0-9\\-_]{0,63}$",
    outputMode: "text",
  },

  // --- Logs ---
  {
    id: "ace-logs-engine",
    label: "ACE Engine Logs",
    description: "Last 100 lines from ace-engine container",
    icon: FileText,
    category: "logs",
    tauriCommand: "ace_logs",
    args: { service: "ace-engine", lines: 100 },
    requiresConfirm: false,
    outputMode: "log",
  },
  {
    id: "ace-logs-gateway",
    label: "Gateway Logs",
    description: "Last 100 lines from ace-gateway container",
    icon: FileText,
    category: "logs",
    tauriCommand: "ace_logs",
    args: { service: "ace-gateway", lines: 100 },
    requiresConfirm: false,
    outputMode: "log",
  },
  {
    id: "ace-logs-bridge",
    label: "Claude Bridge Logs",
    description: "Last 50 lines from claude-bridge container",
    icon: FileText,
    category: "logs",
    tauriCommand: "ace_logs",
    args: { service: "claude-bridge", lines: 50 },
    requiresConfirm: false,
    outputMode: "log",
  },

  // --- Data ---
  {
    id: "ace-governance",
    label: "Governance State",
    description: "Current policies, elevations, rules, and history",
    icon: HardDrive,
    category: "data",
    tauriCommand: "ace_governance_get",
    requiresConfirm: false,
    outputMode: "json",
  },
];

export function getCommandsByCategory(category: OpsCategory): OpsCommand[] {
  return OPS_COMMANDS.filter((cmd) => cmd.category === category);
}
