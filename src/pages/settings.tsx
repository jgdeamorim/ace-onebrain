import { useEffect, useState } from "react";
import { useTheme } from "../contexts/ThemeContext";
import { ProviderSettingsGrid } from "@/components/ProviderSettings";
import ConfirmationDialog from "@/components/ConfirmationDialog";
import { ipc } from "@/ipc/types";
import { showSuccess, showError } from "@/lib/toast";
import { AutoApproveSwitch } from "@/components/AutoApproveSwitch";
import { TelemetrySwitch } from "@/components/TelemetrySwitch";
import { MaxChatTurnsSelector } from "@/components/MaxChatTurnsSelector";
import { MaxToolCallStepsSelector } from "@/components/MaxToolCallStepsSelector";
import { ThinkingBudgetSelector } from "@/components/ThinkingBudgetSelector";
import { useSettings } from "@/hooks/useSettings";
import { useAppVersion } from "@/hooks/useAppVersion";
import { Button } from "@/components/ui/button";
import {
  ArrowLeft,
  Settings2,
  Zap,
  Brain,
  Cpu,
  Layers,
  ShieldCheck,
  Terminal,
  FlaskConical,
  Activity,
  AlertTriangle,
  ChevronRight,
  Check,
  X,
  Clock,
  Shield,
  BarChart3,
  ArrowUpCircle,
  TrendingUp,
  History,
  Globe,
  Server,
  Database,
  Box,
  HardDrive,
  Lock,
  Unlock,
  Eye,
  Bell,
  GitPullRequest,
  Loader2,
  WifiOff,
  RefreshCw,
} from "lucide-react";
import { useRouter } from "@tanstack/react-router";
import { GitHubIntegration } from "@/components/GitHubIntegration";
import { VercelIntegration } from "@/components/VercelIntegration";
import { SupabaseIntegration } from "@/components/SupabaseIntegration";
import { CustomAppsFolderSelector } from "@/components/CustomAppsFolderSelector";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { AutoFixProblemsSwitch } from "@/components/AutoFixProblemsSwitch";
import { AutoExpandPreviewSwitch } from "@/components/AutoExpandPreviewSwitch";
import { ChatEventNotificationSwitch } from "@/components/ChatEventNotificationSwitch";
import { AutoUpdateSwitch } from "@/components/AutoUpdateSwitch";
import { ReleaseChannelSelector } from "@/components/ReleaseChannelSelector";
import { RuntimeModeSelector } from "@/components/RuntimeModeSelector";
import { NodePathSelector } from "@/components/NodePathSelector";
import { ToolsMcpSettings } from "@/components/settings/ToolsMcpSettings";
import { AgentToolsSettings } from "@/components/settings/AgentToolsSettings";
import { ZoomSelector } from "@/components/ZoomSelector";
import { LanguageSelector } from "@/components/LanguageSelector";
import { DefaultChatModeSelector } from "@/components/DefaultChatModeSelector";
import { ContextCompactionSwitch } from "@/components/ContextCompactionSwitch";
import { useAtom } from "jotai";
import { activeSettingsSectionAtom } from "@/atoms/viewAtoms";
import { SECTION_IDS, SETTING_IDS } from "@/lib/settingsSearchIndex";
import { cn } from "@/lib/utils";
import { useACEGateway } from "@/hooks/useACEGateway";
import { useInfraStatus } from "@/hooks/useInfraStatus";
import {
  POLICY_LEVEL_META,
  POLICY_DOMAIN_META,
  type PolicyLevel,
  type PolicyDomain,
} from "@/ipc/types/governance";
import { evaluateDeadManSwitch } from "@/lib/governanceEngine";
import { OpsPanel } from "@/components/ops/OpsPanel";

const SIDEBAR_ITEMS = [
  {
    id: SECTION_IDS.general,
    label: "General",
    description: "Theme, language, zoom, updates, telemetry",
    icon: Settings2,
  },
  {
    id: SECTION_IDS.ai,
    label: "IA & Models",
    description: "AI settings, providers, MCP tools",
    icon: Brain,
  },
  {
    id: SECTION_IDS.aceControl,
    label: "ACE Control",
    description: "SecondBrain status, proposals, metrics",
    icon: Activity,
  },
  {
    id: SECTION_IDS.policies,
    label: "Policies",
    description: "Governance levels, dynamic rules, elevations",
    icon: Shield,
  },
  {
    id: SECTION_IDS.infrastructure,
    label: "Infrastructure",
    description: "CF tunnels, VPS status, datastores",
    icon: Cpu,
  },
  {
    id: SECTION_IDS.opsPanel,
    label: "Operations",
    description: "Run commands, view logs, manage containers",
    icon: Terminal,
  },
  {
    id: SECTION_IDS.integrations,
    label: "Dev Tools",
    description: "GitHub, Vercel, Supabase integrations",
    icon: Layers,
  },
  {
    id: SECTION_IDS.advanced,
    label: "Advanced",
    description: "Agent permissions, experiments, danger zone",
    icon: ShieldCheck,
  },
];

export default function SettingsPage() {
  const [isResetDialogOpen, setIsResetDialogOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const appVersion = useAppVersion();
  const { settings, updateSettings } = useSettings();
  const router = useRouter();
  const [activeTab, setActiveTab] = useAtom(activeSettingsSectionAtom);

  useEffect(() => {
    if (!activeTab) {
      setActiveTab(SECTION_IDS.general);
    }
  }, [activeTab, setActiveTab]);

  const handleResetEverything = async () => {
    setIsResetting(true);
    try {
      await ipc.system.resetAll();
      showSuccess("Successfully reset everything. Restart the application.");
    } catch (error) {
      console.error("Error resetting:", error);
      showError(
        error instanceof Error ? error.message : "An unknown error occurred",
      );
    } finally {
      setIsResetting(false);
      setIsResetDialogOpen(false);
    }
  };

  const scrollToSection = (id: string) => {
    setActiveTab(id);
    const element = document.getElementById(id);
    if (element) {
      element.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div className="flex h-screen bg-background overflow-hidden">
      {/* Sidebar Navigation */}
      <aside className="w-72 border-r border-border bg-card/30 backdrop-blur-xl flex flex-col pt-6">
        <div className="px-6 mb-8 flex items-center justify-between">
          <h1 className="text-xl font-bold bg-gradient-to-br from-foreground to-foreground/60 bg-clip-text text-transparent">
            Settings
          </h1>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => router.history.back()}
            className="h-8 w-8 hover:bg-accent/50"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 space-y-1 custom-scrollbar pb-6">
          {SIDEBAR_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;

            return (
              <button
                key={item.id}
                onClick={() => scrollToSection(item.id)}
                className={cn(
                  "w-full group rounded-lg px-3 py-2.5 transition-all duration-200 flex items-start gap-3 text-left",
                  isActive
                    ? "bg-primary/10 text-primary border border-primary/20 shadow-[0_0_15px_rgba(var(--primary-rgb),0.1)]"
                    : "text-muted-foreground hover:bg-accent/40 hover:text-foreground border border-transparent",
                  item.isDanger && !isActive && "hover:text-red-500 hover:bg-red-500/5"
                )}
              >
                <div
                  className={cn(
                    "mt-0.5 p-1.5 rounded-md transition-colors",
                    isActive
                      ? "bg-primary text-primary-foreground"
                      : "bg-accent/50 text-muted-foreground group-hover:text-foreground"
                  )}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium leading-none mb-1 flex items-center justify-between">
                    {item.label}
                    {isActive && <ChevronRight className="h-3 w-3 opacity-50" />}
                  </div>
                  <div className="text-[11px] leading-tight text-muted-foreground/70 truncate group-hover:text-muted-foreground transition-colors">
                    {item.description}
                  </div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-border bg-card/20 text-[10px] text-muted-foreground/60 flex justify-between items-center">
          <span>v{appVersion || "0.0.0"}</span>
          <span className="font-mono opacity-50">{settings?.telemetryUserId?.slice(0, 8) || "anon"}</span>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 overflow-y-auto custom-scrollbar bg-background/50 relative">
        <div className="max-w-4xl mx-auto px-8 py-12 space-y-10 pb-32">
          {/* 1. General */}
          <section id={SECTION_IDS.general}>
            <div className="mb-6">
              <h2 className="text-2xl font-semibold mb-1">General</h2>
              <p className="text-sm text-muted-foreground">Theme, language, zoom, updates, and telemetry.</p>
            </div>
            <div className="space-y-10">
              <GeneralSettings appVersion={appVersion} />
              
              <div id={SECTION_IDS.telemetry}>
                <div className="mb-4 pt-6 border-t border-border/50">
                  <h3 className="text-lg font-medium mb-1">Telemetry</h3>
                  <p className="text-sm text-muted-foreground">Anonymous usage data to help us improve.</p>
                </div>
                <div className="bg-card/50 border border-border rounded-xl p-6">
                  <div id={SETTING_IDS.telemetry} className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="space-y-0.5">
                        <Label className="text-base font-medium">Anonymous Usage Data</Label>
                        <p className="text-sm text-muted-foreground">Record telemetry to help identify bugs and improve performance.</p>
                      </div>
                      <TelemetrySwitch />
                    </div>
                    <div className="mt-4 pt-4 border-t border-border/30 flex items-center gap-2 text-xs text-muted-foreground/60">
                       <span className="font-medium">Installation ID:</span>
                       <code className="bg-accent/30 px-2 py-0.5 rounded font-mono">{settings?.telemetryUserId || "n/a"}</code>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 2. IA & Models */}
          <section id={SECTION_IDS.ai}>
            <div className="mb-6 pt-6 border-t border-border/50">
              <h2 className="text-2xl font-semibold mb-1">IA & Models</h2>
              <p className="text-sm text-muted-foreground">Configure thinking limits, automation, providers, and MCP tools.</p>
            </div>
            <div className="space-y-10">
              <div id={SECTION_IDS.ai}>
                <AISettings />
              </div>

              <div id={SECTION_IDS.workflow}>
                <div className="mb-4 pt-6 border-t border-border/50">
                  <h3 className="text-lg font-medium mb-1">Workflow</h3>
                  <p className="text-sm text-muted-foreground">Automation levels and system behavior.</p>
                </div>
                <WorkflowSettings />
              </div>

              <div id={SECTION_IDS.providers}>
                <div className="mb-4 pt-6 border-t border-border/50">
                  <h3 className="text-lg font-medium mb-1">Model Providers</h3>
                  <p className="text-sm text-muted-foreground">API keys and credentials for AI providers.</p>
                </div>
                <div className="bg-card/50 border border-border rounded-2xl p-1 overflow-hidden">
                  <ProviderSettingsGrid />
                </div>
              </div>

              <div id={SECTION_IDS.toolsMcp}>
                <div className="mb-4 pt-6 border-t border-border/50">
                  <h3 className="text-lg font-medium mb-1">Tools (MCP)</h3>
                  <p className="text-sm text-muted-foreground">Extend capabilities via Model Context Protocol servers.</p>
                </div>
                <div className="bg-card/50 border border-border rounded-xl p-6">
                  <ToolsMcpSettings />
                </div>
              </div>
            </div>
          </section>

          {/* 3. ACE Control */}
          <section id={SECTION_IDS.aceControl}>
            <div className="mb-6 pt-6 border-t border-border/50">
              <h2 className="text-2xl font-semibold mb-1">ACE Control</h2>
              <p className="text-sm text-muted-foreground">SecondBrain status, proposals, and metrics.</p>
            </div>
            <ACEControlSettings />
          </section>

          {/* 4. Policies */}
          <section id={SECTION_IDS.policies}>
            <div className="mb-6 pt-6 border-t border-border/50">
              <h2 className="text-2xl font-semibold mb-1">Policies</h2>
              <p className="text-sm text-muted-foreground">Governance levels per domain, dynamic rules, and elevation requests.</p>
            </div>
            <PoliciesSettings />
          </section>

          {/* 5. Infrastructure */}
          <section id={SECTION_IDS.infrastructure}>
            <div className="mb-6 pt-6 border-t border-border/50">
              <h2 className="text-2xl font-semibold mb-1">Infrastructure</h2>
              <p className="text-sm text-muted-foreground">CF tunnels, VPS status, and datastores.</p>
            </div>
            <InfrastructureSettings />
          </section>

          {/* 5b. Operations Panel */}
          <section id={SECTION_IDS.opsPanel}>
            <div className="mb-6 pt-6 border-t border-border/50">
              <h2 className="text-2xl font-semibold mb-1">Operations</h2>
              <p className="text-sm text-muted-foreground">Run commands, view logs, and manage containers via typed actions.</p>
            </div>
            <OpsPanel />
          </section>

          {/* 6. Dev Tools */}
          <section id={SECTION_IDS.integrations}>
            <div className="mb-6 pt-6 border-t border-border/50">
              <h2 className="text-2xl font-semibold mb-1">Dev Tools</h2>
              <p className="text-sm text-muted-foreground">GitHub, Vercel, and Supabase integrations.</p>
            </div>
            <div className="bg-card/50 border border-border rounded-xl p-6 space-y-6">
              <GitHubIntegration />
              <VercelIntegration />
              <SupabaseIntegration />
            </div>
          </section>

          {/* 6. Advanced */}
          <section id={SECTION_IDS.advanced}>
            <div className="mb-6 pt-6 border-t border-border/50">
              <h2 className="text-2xl font-semibold mb-1 text-primary">Advanced</h2>
              <p className="text-sm text-muted-foreground">Agent permissions, experimental features, and danger zone.</p>
            </div>
            <div className="space-y-10">
              <div id={SECTION_IDS.agentPermissions}>
                <div className="mb-4 pt-6 border-t border-border/50">
                  <h3 className="text-lg font-medium mb-1">Agent Permissions</h3>
                  <p className="text-sm text-muted-foreground">Granular control over agent tool usage.</p>
                </div>
                <div className="bg-card/50 border border-border rounded-xl p-6">
                  <AgentToolsSettings />
                </div>
              </div>

              <div id={SECTION_IDS.experiments}>
                <div className="mb-4 pt-6 border-t border-border/50">
                  <h3 className="text-lg font-medium mb-1">Experiments</h3>
                  <p className="text-sm text-muted-foreground">Experimental features that might be unstable.</p>
                </div>
                <div className="bg-card/50 border border-border rounded-xl p-6 space-y-8">
                  {/* Internal sections kept with their IDs for search */}
                  <div id={SETTING_IDS.nativeGit} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <div>
                        <Label htmlFor="enable-native-git" className="text-base font-medium leading-none">Enable Native Git</Label>
                        <p className="text-sm text-muted-foreground mt-1.5">
                          Faster performance without needing external Git installation.
                        </p>
                      </div>
                      <Switch
                        id="enable-native-git"
                        checked={!!settings?.enableNativeGit}
                        onCheckedChange={(checked) => updateSettings({ enableNativeGit: checked })}
                      />
                    </div>
                  </div>

                  <div id={SETTING_IDS.enableMcpServersForBuildMode} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <div>
                       <Label htmlFor="enable-mcp-servers-for-build-mode" className="text-base font-medium leading-none">Enable MCP in Build Mode</Label>
                        <p className="text-sm text-muted-foreground mt-1.5">
                          Allow MCP servers to be used when specifically in Build mode.
                        </p>
                      </div>
                      <Switch
                        id="enable-mcp-servers-for-build-mode"
                        checked={!!settings?.enableMcpServersForBuildMode}
                        onCheckedChange={(checked) => updateSettings({ enableMcpServersForBuildMode: checked })}
                      />
                    </div>
                  </div>

                  <div id={SETTING_IDS.enableSelectAppFromHomeChatInput} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <div>
                        <Label htmlFor="enable-select-app-from-home-chat-input" className="text-base font-medium leading-none">Contextual App Selection</Label>
                        <p className="text-sm text-muted-foreground mt-1.5">
                          Show app selector in home chat input to reference existing apps.
                        </p>
                      </div>
                      <Switch
                        id="enable-select-app-from-home-chat-input"
                        checked={!!settings?.enableSelectAppFromHomeChatInput}
                        onCheckedChange={(checked) => updateSettings({ enableSelectAppFromHomeChatInput: checked })}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div id={SECTION_IDS.dangerZone}>
                <div className="mb-4 pt-6 border-t border-red-500/20">
                  <h3 className="text-lg font-medium mb-1 text-red-500">Danger Zone</h3>
                  <p className="text-sm text-muted-foreground">Destructive actions that cannot be undone.</p>
                </div>
                <div className="bg-red-500/5 border border-red-500/20 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
                  <div className="space-y-1">
                    <h4 className="text-base font-medium text-red-400">Reset Everything</h4>
                    <p className="text-sm text-red-400/60 max-w-md">
                       Delete all apps, chats, and customized settings. Ensure you have backups if needed.
                    </p>
                  </div>
                  <Button
                    variant="destructive"
                    onClick={() => setIsResetDialogOpen(true)}
                    disabled={isResetting}
                    className="shadow-lg shadow-red-500/20"
                  >
                    {isResetting ? "Resetting..." : "Reset All Data"}
                  </Button>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>

      <ConfirmationDialog
        isOpen={isResetDialogOpen}
        title="Reset Everything"
        message="Are you sure you want to reset everything? This will delete all your apps, chats, and settings. This action cannot be undone."
        confirmText={isResetting ? "Resetting..." : "Reset Everything"}
        cancelText="Cancel"
        confirmDisabled={isResetting}
        onConfirm={handleResetEverything}
        onCancel={() => setIsResetDialogOpen(false)}
      />
    </div>
  );
}

export function GeneralSettings({ appVersion }: { appVersion: string | null }) {
  const { theme, setTheme } = useTheme();

  return (
    <div className="bg-card/50 border border-border rounded-xl p-6 space-y-8">
      <div id={SETTING_IDS.theme} className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label className="text-base font-medium leading-none">Appearance</Label>
          <p className="text-sm text-muted-foreground">Choose your preferred application theme.</p>
        </div>
        <div className="bg-accent/50 p-1 rounded-lg flex items-center border border-border/50">
          {(["system", "light", "dark"] as const).map((option) => (
            <button
              key={option}
              onClick={() => setTheme(option)}
              className={cn(
                "px-4 py-1.5 text-xs font-semibold rounded-md capitalize transition-all duration-200",
                theme === option
                  ? "bg-background text-foreground shadow-sm ring-1 ring-border/50"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label className="text-base font-medium leading-none">Language</Label>
          <p className="text-sm text-muted-foreground">Select the display language for the interface.</p>
        </div>
        <div className="min-w-[160px]">
          <LanguageSelector />
        </div>
      </div>

      <div id={SETTING_IDS.zoom} className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label className="text-base font-medium leading-none">Interface Zoom</Label>
          <p className="text-sm text-muted-foreground">Adjust the scale of the application UI.</p>
        </div>
        <div className="min-w-[160px]">
          <ZoomSelector />
        </div>
      </div>

      <div id={SETTING_IDS.autoUpdate} className="flex items-center justify-between gap-4 pt-4 border-t border-border/30">
        <div className="space-y-0.5">
          <Label className="text-base font-medium leading-none">Automatic Updates</Label>
          <p className="text-sm text-muted-foreground">Keep OneBrain updated with the latest features.</p>
        </div>
        <AutoUpdateSwitch />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 pt-4 border-t border-border/30">
        <div id={SETTING_IDS.releaseChannel} className="space-y-3">
          <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground/80">Release Channel</Label>
          <ReleaseChannelSelector />
        </div>
        <div id={SETTING_IDS.runtimeMode} className="space-y-3">
          <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground/80">Runtime Engine</Label>
          <RuntimeModeSelector />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 pt-4 border-t border-border/30">
        <div id={SETTING_IDS.nodePath} className="space-y-3 font-mono">
          <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground/80">Node.js Binary Path</Label>
          <NodePathSelector />
        </div>
        <div id={SETTING_IDS.customAppsFolder} className="space-y-3 font-mono">
          <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground/80">Applications Store</Label>
          <CustomAppsFolderSelector />
        </div>
      </div>
    </div>
  );
}

export function WorkflowSettings() {
  return (
    <div className="bg-card/50 border border-border rounded-xl p-6 space-y-8">
      <div id={SETTING_IDS.defaultChatMode} className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label className="text-base font-medium leading-none">Default Operation Mode</Label>
          <p className="text-sm text-muted-foreground">Preferred mode for starting new conversations.</p>
        </div>
        <div className="min-w-[160px]">
          <DefaultChatModeSelector />
        </div>
      </div>

      <div id={SETTING_IDS.autoApprove} className="flex items-center justify-between gap-4 pt-4 border-t border-border/30">
        <div className="space-y-0.5">
          <Label className="text-base font-medium leading-none">Instant Modification</Label>
          <p className="text-sm text-muted-foreground">Automatically approve and run code changes (use with caution).</p>
        </div>
        <AutoApproveSwitch showToast={false} />
      </div>

      <div id={SETTING_IDS.autoFix} className="flex items-center justify-between gap-4 pt-4 border-t border-border/30">
        <div className="space-y-0.5">
          <Label className="text-base font-medium leading-none">Auto-Fix Logic Errors</Label>
          <p className="text-sm text-muted-foreground">Enable AI to automatically attempt fixing lint and TS errors.</p>
        </div>
        <AutoFixProblemsSwitch />
      </div>

      <div id={SETTING_IDS.autoExpandPreview} className="flex items-center justify-between gap-4 pt-4 border-t border-border/30">
        <div className="space-y-0.5">
          <Label className="text-base font-medium leading-none">Live Preview Pop-out</Label>
          <p className="text-sm text-muted-foreground">Expand the browser preview automatically on code update.</p>
        </div>
        <AutoExpandPreviewSwitch />
      </div>

      <div id={SETTING_IDS.chatEventNotification} className="flex items-center justify-between gap-4 pt-4 border-t border-border/30">
        <div className="space-y-0.5">
          <Label className="text-base font-medium leading-none">System Notifications</Label>
          <p className="text-sm text-muted-foreground">Alert when agent tasks complete while app is in background.</p>
        </div>
        <ChatEventNotificationSwitch />
      </div>
    </div>
  );
}

export function AISettings() {
  return (
    <div className="bg-card/50 border border-border rounded-xl p-6 space-y-8">
      <div id={SETTING_IDS.thinkingBudget} className="space-y-4">
        <div className="space-y-0.5">
          <Label className="text-base font-medium leading-none">Thinking Tokens Budget</Label>
          <p className="text-sm text-muted-foreground">Limit resource consumption for reasoning models.</p>
        </div>
        <ThinkingBudgetSelector />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 pt-4 border-t border-border/30">
        <div id={SETTING_IDS.maxChatTurns} className="space-y-3">
          <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground/80">Cycle Iterations Limit</Label>
          <MaxChatTurnsSelector />
        </div>
        <div id={SETTING_IDS.maxToolCallSteps} className="space-y-3">
          <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground/80">Max Tool Calls per Turn</Label>
          <MaxToolCallStepsSelector />
        </div>
      </div>

      <div id={SETTING_IDS.contextCompaction} className="flex items-center justify-between gap-4 pt-4 border-t border-border/30">
        <div className="space-y-0.5 flex-1 pr-6">
          <Label className="text-base font-medium leading-none">Intelligent Compaction</Label>
          <p className="text-sm text-muted-foreground mt-1">
             Automatically compress conversation history to fit long contexts. Full logs are archived locally.
          </p>
        </div>
        <ContextCompactionSwitch />
      </div>
    </div>
  );
}

export function ACEControlSettings() {
  const { aceStatus, elevations, loading, syncError, reviewElevation, lockdown, pollHealth } = useACEGateway();
  const [isLockdownDialogOpen, setIsLockdownDialogOpen] = useState(false);
  const dmsState = evaluateDeadManSwitch(aceStatus);

  const stateConfig: Record<string, { color: string; label: string; icon: typeof Activity }> = {
    connected: { color: "emerald", label: "ONLINE", icon: Activity },
    autonomous: { color: "amber", label: "AUTONOMOUS", icon: Eye },
    reconnecting: { color: "blue", label: "RECONNECTING", icon: RefreshCw },
    offline: { color: "red", label: "OFFLINE", icon: WifiOff },
  };
  const sc = stateConfig[aceStatus.state] ?? stateConfig.offline;

  const pendingElevations = elevations.filter((e) => e.status === "pending");

  const timeSinceSync = aceStatus.lastSyncAt
    ? Math.round((Date.now() - new Date(aceStatus.lastSyncAt).getTime()) / 1000)
    : null;
  const syncLabel = timeSinceSync === null ? "Never" : timeSinceSync < 60 ? `${timeSinceSync}s ago` : `${Math.round(timeSinceSync / 60)}m ago`;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      {/* 1. ACE Status Card */}
      <div className="bg-card/50 border border-border rounded-xl p-6 shadow-sm hover:shadow-md transition-all duration-300 group">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-medium flex items-center gap-2 text-foreground">
            <Activity className="h-5 w-5 text-primary" />
            ACE Status
          </h3>
          <div className={cn(
            "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border",
            `bg-${sc.color}-500/10 text-${sc.color}-500 border-${sc.color}-500/20`
          )}>
            {loading ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <div className={cn("h-1.5 w-1.5 rounded-full", `bg-${sc.color}-500`, aceStatus.state === "connected" && "animate-pulse")} />
            )}
            {sc.label}
          </div>
        </div>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">Health Score</span>
            <span className={cn(
              "text-sm font-mono font-bold",
              aceStatus.healthScore >= 90 ? "text-emerald-500" : aceStatus.healthScore >= 70 ? "text-amber-500" : "text-red-500"
            )}>
              {aceStatus.healthScore}/100
            </span>
          </div>
          <div className="w-full bg-accent/30 h-1.5 rounded-full overflow-hidden">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-1000 group-hover:brightness-110",
                aceStatus.healthScore >= 90 ? "bg-gradient-to-r from-emerald-600 to-emerald-400" :
                aceStatus.healthScore >= 70 ? "bg-gradient-to-r from-amber-600 to-amber-400" :
                "bg-gradient-to-r from-red-600 to-red-400"
              )}
              style={{ width: `${aceStatus.healthScore}%` }}
            />
          </div>
          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-muted-foreground flex items-center gap-1">
              <History className="h-3 w-3" />
              Last Sync
            </span>
            <button onClick={pollHealth} className="text-xs font-mono opacity-60 hover:opacity-100 hover:text-primary transition-all flex items-center gap-1">
              <RefreshCw className="h-2.5 w-2.5" />
              {syncLabel}
            </button>
          </div>
          {syncError && (
            <div className="text-[10px] text-red-400 bg-red-500/5 border border-red-500/10 rounded-lg px-3 py-1.5 truncate">
              {syncError}
            </div>
          )}
          {aceStatus.projects.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-1">
              {aceStatus.projects.map((p) => (
                <span key={p} className="text-[9px] bg-accent/40 px-1.5 py-0.5 rounded border border-border/50 font-mono">{p}</span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 2. Metrics Card */}
      <div className="bg-card/50 border border-border rounded-xl p-6 shadow-sm hover:shadow-md transition-all duration-300">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-medium flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-blue-500" />
            Metrics
          </h3>
          <span className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground opacity-50 flex items-center gap-1">
            <TrendingUp className="h-3 w-3" />
            {aceStatus.state === "connected" ? "LIVE" : "STALE"}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="bg-accent/20 p-3 rounded-lg border border-border/30 hover:bg-accent/30 transition-colors">
            <div className="text-[10px] text-muted-foreground uppercase font-bold mb-1">Actions/Day</div>
            <div className="text-xl font-bold tracking-tight">{aceStatus.actionsToday.toLocaleString()}</div>
          </div>
          <div className="bg-accent/20 p-3 rounded-lg border border-border/30 hover:bg-accent/30 transition-colors">
            <div className="text-[10px] text-muted-foreground uppercase font-bold mb-1">Errors</div>
            <div className={cn("text-xl font-bold", aceStatus.errorsToday === 0 ? "text-emerald-500" : "text-red-500")}>
              {aceStatus.errorsToday}
            </div>
          </div>
          <div className="bg-accent/20 p-3 rounded-lg border border-border/30 hover:bg-accent/30 transition-colors">
            <div className="text-[10px] text-muted-foreground uppercase font-bold mb-1">Error Rate (1h)</div>
            <div className={cn("text-xl font-bold", aceStatus.errorRate1h <= 0.05 ? "text-emerald-500" : aceStatus.errorRate1h <= 0.10 ? "text-amber-500" : "text-red-500")}>
              {(aceStatus.errorRate1h * 100).toFixed(1)}%
            </div>
          </div>
          <div className="bg-accent/20 p-3 rounded-lg border border-border/30 hover:bg-accent/30 transition-colors">
            <div className="text-[10px] text-muted-foreground uppercase font-bold mb-1">Confidence (7d)</div>
            <div className={cn("text-xl font-bold", aceStatus.confidenceAvg7d >= 0.90 ? "text-emerald-500" : "text-amber-500")}>
              {(aceStatus.confidenceAvg7d * 100).toFixed(0)}%
            </div>
          </div>
          {aceStatus.uptime && (
            <div className="col-span-2 bg-accent/20 p-3 rounded-lg border border-border/30 hover:bg-accent/30 transition-colors">
              <div className="flex justify-between items-end">
                <div>
                  <div className="text-[10px] text-muted-foreground uppercase font-bold mb-1">Total Uptime</div>
                  <div className="text-xl font-bold tracking-tight">{aceStatus.uptime}</div>
                </div>
                <div className={cn("h-8 w-8 rounded-full flex items-center justify-center border", `bg-${sc.color}-500/10 border-${sc.color}-500/20`)}>
                  <Activity className={cn("h-4 w-4", `text-${sc.color}-500`)} />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 3. Dead Man Switch Alert (if active) */}
      {dmsState.active && (
        <div className="md:col-span-2 bg-red-500/5 border border-red-500/20 rounded-xl p-6">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-red-500/10 text-red-500 border border-red-500/20">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-medium text-red-500 leading-none">Dead Man Switch Active</h3>
              <p className="text-xs text-red-400/70 mt-1">{dmsState.message}</p>
            </div>
            <div className="ml-auto">
              <span className={cn(
                "text-[10px] font-bold px-3 py-1.5 rounded-full border uppercase",
                dmsState.degradationLevel === "lockdown" ? "bg-red-500/20 text-red-500 border-red-500/30" : "bg-amber-500/20 text-amber-500 border-amber-500/30"
              )}>
                {dmsState.degradationLevel}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 4. Elevation Requests */}
      <div className="md:col-span-2 bg-card/50 border border-border rounded-xl p-6 shadow-sm hover:shadow-md transition-all duration-300">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-500 border border-indigo-500/20">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-medium leading-none">Elevation Requests</h3>
              <p className="text-xs text-muted-foreground mt-1 text-[11px]">ACE requests for higher autonomy in specific domains</p>
            </div>
          </div>
          {pendingElevations.length > 0 && (
            <div className="bg-indigo-500/10 text-indigo-500 text-[10px] font-bold px-2.5 py-1 rounded-full border border-indigo-500/20 shadow-sm animate-pulse">
              {pendingElevations.length} PENDING
            </div>
          )}
        </div>
        {pendingElevations.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground/50">
            <Shield className="h-8 w-8 mx-auto mb-2 opacity-30" />
            <p className="text-sm">No pending elevation requests</p>
          </div>
        ) : (
          <div className="space-y-3">
            {pendingElevations.map((e) => (
              <div key={e.id} className="flex items-center justify-between p-4 rounded-xl bg-indigo-500/5 border border-indigo-500/10 hover:bg-indigo-500/10 transition-all group/elev">
                <div className="flex items-center gap-4">
                  <div className="h-12 w-12 rounded-full bg-indigo-500/10 flex items-center justify-center border border-indigo-500/20 text-indigo-500 group-hover/elev:scale-110 transition-transform shadow-sm">
                    <ArrowUpCircle className="h-7 w-7" />
                  </div>
                  <div>
                    <div className="text-base font-bold text-indigo-500 flex items-center gap-2 tracking-tight">
                      {e.currentLevel} → {e.requestedLevel}
                      <span className="text-[9px] bg-indigo-500/20 px-2 py-0.5 rounded-full uppercase tracking-widest font-bold">
                        {POLICY_DOMAIN_META[e.domain]?.label ?? e.domain}
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5 font-medium">{e.reason}</div>
                    <div className="text-[10px] text-muted-foreground/60 mt-0.5">
                      Confidence: <span className={cn("font-bold", e.confidence >= 0.9 ? "text-emerald-500" : "text-amber-500")}>{(e.confidence * 100).toFixed(0)}%</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Button
                    variant="ghost"
                    className="h-9 w-9 p-0 hover:text-red-500 hover:bg-red-500/10 rounded-full transition-all"
                    onClick={() => reviewElevation(e.id, "reject")}
                  >
                    <X className="h-5 w-5" />
                  </Button>
                  <Button
                    variant="outline"
                    className="h-9 gap-2 border-indigo-500/20 hover:bg-indigo-500/10 hover:text-indigo-500 hover:border-indigo-500/40 rounded-lg px-4 transition-all shadow-sm"
                    onClick={() => reviewElevation(e.id, "approve")}
                  >
                    <Check className="h-4 w-4 text-emerald-500 font-bold" />
                    <span className="font-medium text-sm">Authorize</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 5. Quick Actions */}
      <div className="md:col-span-2 flex items-center gap-3 pt-2">
        <Button
          variant="outline"
          size="sm"
          className="text-xs gap-1.5 border-red-500/20 text-red-500 hover:bg-red-500/10 hover:border-red-500/40"
          onClick={() => setIsLockdownDialogOpen(true)}
        >
          <Lock className="h-3.5 w-3.5" />
          Emergency Lockdown
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="text-xs gap-1.5"
          onClick={pollHealth}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Force Sync
        </Button>
      </div>

      <ConfirmationDialog
        isOpen={isLockdownDialogOpen}
        title="Emergency Lockdown"
        message="This will set ALL domains to L4 (blocked). ACE will be unable to perform ANY autonomous action until you manually restore levels. This affects all projects. Are you sure?"
        confirmText="Confirm Lockdown"
        cancelText="Cancel"
        onConfirm={() => { lockdown(); setIsLockdownDialogOpen(false); }}
        onCancel={() => setIsLockdownDialogOpen(false)}
      />
    </div>
  );
}

// =============================================================================
// Policies Settings — Governance Visual Editor
// =============================================================================

const LEVEL_COLORS: Record<PolicyLevel, string> = {
  L0: "emerald",
  L1: "blue",
  L2: "amber",
  L3: "orange",
  L4: "red",
};

const DOMAIN_ICONS: Record<PolicyDomain, typeof Activity> = {
  health: Activity,
  containers: Box,
  config: Settings2,
  code: Terminal,
  deploy: GitPullRequest,
  data: Database,
  billing: HardDrive,
  security: Shield,
};

function PolicyLevelBadge({ level, size = "sm" }: { level: PolicyLevel; size?: "sm" | "lg" }) {
  const meta = POLICY_LEVEL_META[level];
  const color = LEVEL_COLORS[level];
  const sizeClass = size === "lg" ? "px-3 py-1.5 text-xs" : "px-2 py-0.5 text-[10px]";
  return (
    <span className={cn(
      sizeClass, "font-bold rounded-full border uppercase tracking-wider",
      `bg-${color}-500/10 text-${color}-500 border-${color}-500/20`
    )}>
      {level} — {meta.label}
    </span>
  );
}

function PolicyLevelSelector({ domain, currentLevel, onChange }: {
  domain: PolicyDomain;
  currentLevel: PolicyLevel;
  onChange: (level: PolicyLevel) => void;
}) {
  const levels: PolicyLevel[] = ["L0", "L1", "L2", "L3", "L4"];
  return (
    <div className="flex gap-1">
      {levels.map((level) => {
        const color = LEVEL_COLORS[level];
        const isActive = level === currentLevel;
        return (
          <button
            key={level}
            onClick={() => onChange(level)}
            className={cn(
              "px-2.5 py-1 text-[10px] font-bold rounded-md border transition-all duration-200 uppercase tracking-wider",
              isActive
                ? `bg-${color}-500/20 text-${color}-500 border-${color}-500/30 shadow-sm`
                : "bg-accent/20 text-muted-foreground/50 border-border/30 hover:bg-accent/40 hover:text-foreground"
            )}
            title={POLICY_LEVEL_META[level].description}
          >
            {level}
          </button>
        );
      })}
    </div>
  );
}

export function PoliciesSettings() {
  const { policyConfig, rules, history, updatePolicy, lockdown } = useACEGateway();

  return (
    <div className="space-y-6">
      {/* Domain x Level Grid */}
      <div className="bg-card/50 border border-border rounded-xl p-6 shadow-sm">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h3 className="text-lg font-medium flex items-center gap-2">
              <Shield className="h-5 w-5 text-primary" />
              Domain Policies
            </h3>
            <p className="text-[11px] text-muted-foreground mt-1">Set autonomy level for each action domain. Higher = more restricted.</p>
          </div>
          <div className="text-[10px] text-muted-foreground font-mono bg-accent/30 px-2 py-1 rounded border border-border/50">
            epoch: {policyConfig.epoch}
          </div>
        </div>

        <div className="space-y-2">
          {policyConfig.policies.map((entry) => {
            const Icon = DOMAIN_ICONS[entry.domain] ?? Activity;
            const meta = POLICY_DOMAIN_META[entry.domain];
            return (
              <div key={entry.domain} className="flex items-center justify-between p-3 rounded-lg bg-accent/5 border border-border/30 hover:bg-accent/10 transition-colors group">
                <div className="flex items-center gap-3 min-w-[200px]">
                  <div className="h-8 w-8 rounded-md bg-accent/30 flex items-center justify-center border border-border/50 group-hover:border-primary/30 transition-colors">
                    <Icon className="h-4 w-4 opacity-60 group-hover:text-primary transition-colors" />
                  </div>
                  <div>
                    <div className="text-sm font-medium">{meta?.label ?? entry.domain}</div>
                    {entry.overriddenBy && (
                      <div className="text-[9px] text-muted-foreground/50 flex items-center gap-1 mt-0.5">
                        overridden by <span className="font-mono">{entry.overriddenBy}</span>
                      </div>
                    )}
                  </div>
                </div>
                <PolicyLevelSelector
                  domain={entry.domain}
                  currentLevel={entry.level}
                  onChange={(level) => updatePolicy(entry.domain, level)}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Dynamic Rules */}
      <div className="bg-card/50 border border-border rounded-xl p-6 shadow-sm">
        <div className="mb-5">
          <h3 className="text-lg font-medium flex items-center gap-2">
            <Zap className="h-5 w-5 text-amber-500" />
            Dynamic Rules
          </h3>
          <p className="text-[11px] text-muted-foreground mt-1">Automatic policy adjustments based on ACE behavior and founder status.</p>
        </div>

        <div className="space-y-2">
          {rules.map((rule) => (
            <div key={rule.id} className={cn(
              "flex items-center justify-between p-3 rounded-lg border transition-colors",
              rule.enabled ? "bg-accent/5 border-border/30" : "bg-accent/5 border-border/20 opacity-50"
            )}>
              <div className="flex items-center gap-3">
                <div className={cn(
                  "h-2 w-2 rounded-full",
                  rule.enabled ? "bg-emerald-500" : "bg-muted-foreground/30"
                )} />
                <div>
                  <div className="text-sm font-medium">{rule.name}</div>
                  <div className="text-[10px] text-muted-foreground flex items-center gap-2 mt-0.5">
                    <span className="font-mono bg-accent/30 px-1 py-0.5 rounded text-[9px]">{rule.condition}</span>
                    <span>→</span>
                    <span className="font-mono">{rule.action}</span>
                    {rule.targetLevel && <PolicyLevelBadge level={rule.targetLevel} />}
                  </div>
                  {rule.lastTriggered && (
                    <div className="text-[9px] text-amber-500/70 mt-0.5">
                      Last triggered: {new Date(rule.lastTriggered).toLocaleString()}
                    </div>
                  )}
                </div>
              </div>
              <Switch
                checked={rule.enabled}
                onCheckedChange={() => {/* TODO: toggle rule via hook */}}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Policy History */}
      <div className="bg-card/50 border border-border rounded-xl p-6 shadow-sm">
        <div className="mb-5">
          <h3 className="text-lg font-medium flex items-center gap-2">
            <History className="h-5 w-5 text-muted-foreground" />
            Policy History
          </h3>
          <p className="text-[11px] text-muted-foreground mt-1">Audit trail of all policy changes.</p>
        </div>

        {history.length === 0 ? (
          <div className="text-center py-6 text-muted-foreground/40">
            <History className="h-6 w-6 mx-auto mb-2 opacity-30" />
            <p className="text-xs">No policy changes recorded yet</p>
          </div>
        ) : (
          <div className="space-y-1.5 max-h-[300px] overflow-y-auto custom-scrollbar">
            {history.slice(0, 50).map((change) => (
              <div key={change.id} className="flex items-center justify-between py-2 px-3 rounded-lg hover:bg-accent/10 transition-colors text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-muted-foreground w-24 truncate">{POLICY_DOMAIN_META[change.domain]?.label ?? change.domain}</span>
                  <PolicyLevelBadge level={change.previousLevel} />
                  <span className="text-muted-foreground/40">→</span>
                  <PolicyLevelBadge level={change.newLevel} />
                </div>
                <div className="flex items-center gap-2 text-[10px] text-muted-foreground/50">
                  <span className="font-mono">{change.changedBy}</span>
                  <span>{new Date(change.timestamp).toLocaleTimeString()}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function InfrastructureSettings() {
  const { data: infra, loading, refresh } = useInfraStatus();

  const statusColor = (s: string) =>
    s === "online" ? "emerald" : s === "offline" ? "red" : s === "error" ? "amber" : "zinc";

  const StatusDot = ({ status }: { status: string }) => {
    const c = statusColor(status);
    return (
      <div className="flex items-center gap-1.5">
        <div className={cn(
          "h-1.5 w-1.5 rounded-full",
          `bg-${c}-500`,
          status === "online" && "animate-pulse"
        )} />
        <span className={cn("text-[9px] font-bold uppercase", `text-${c}-500`)}>
          {status}
        </span>
      </div>
    );
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      {/* 1. Cloudflare Card (static config — tunnels are infra-level, not runtime-queryable) */}
      <div className="bg-card/50 border border-border rounded-xl p-6 shadow-sm hover:shadow-md transition-all duration-300">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-medium flex items-center gap-2">
            <Globe className="h-5 w-5 text-orange-500" />
            Cloudflare
          </h3>
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-500 text-[10px] font-bold border border-emerald-500/20">
            <div className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            CONFIGURED
          </div>
        </div>
        <div className="space-y-4">
          <div className="bg-accent/20 p-3 rounded-lg border border-border/30">
            <div className="text-[10px] text-muted-foreground uppercase font-bold mb-1">Account ID</div>
            <div className="text-xs font-mono truncate opacity-80">53cf...a21e</div>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">Tunnels</span>
            <div className="flex gap-2">
              {["ace-main", "qdrant", "mongo"].map((t) => (
                <span key={t} className="flex items-center gap-1 text-emerald-500 font-bold uppercase tracking-tight text-[9px]">
                  <div className="h-1 w-1 rounded-full bg-emerald-500" /> {t}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 2. VPS Status Card */}
      <div className="bg-card/50 border border-border rounded-xl p-6 shadow-sm hover:shadow-md transition-all duration-300">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-medium flex items-center gap-2">
            <Server className="h-5 w-5 text-blue-500" />
            VPS Status
          </h3>
          <button onClick={refresh} className="text-xs text-muted-foreground hover:text-primary transition-colors flex items-center gap-1">
            <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
          </button>
        </div>
        <div className="space-y-3">
          {infra.vps.map((vps) => (
            <div key={vps.ip} className="p-3 rounded-lg bg-accent/10 border border-border/50">
              <div className="flex items-center justify-between mb-2">
                <div className="flex flex-col">
                  <span className="text-xs font-bold truncate">{vps.name}</span>
                  <span className="text-[10px] text-muted-foreground font-mono">{vps.ip}</span>
                </div>
                <StatusDot status={vps.status} />
              </div>
              <div className="grid grid-cols-3 gap-4 mt-2">
                <div>
                  <div className="text-[9px] text-muted-foreground uppercase font-bold">Load Avg</div>
                  <div className="text-xs font-mono">{vps.load}</div>
                </div>
                <div>
                  <div className="text-[9px] text-muted-foreground uppercase font-bold">Containers</div>
                  <div className="text-xs font-mono">{vps.containers || "—"}</div>
                </div>
                <div>
                  <div className="text-[9px] text-muted-foreground uppercase font-bold">Latency</div>
                  <div className="text-xs font-mono">{vps.latency_ms ? `${vps.latency_ms}ms` : "—"}</div>
                </div>
              </div>
              {vps.error && (
                <div className="text-[10px] text-red-400 bg-red-500/5 border border-red-500/10 rounded-lg px-3 py-1.5 mt-2 truncate">
                  {vps.error}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 3. Datastores Card */}
      <div className="bg-card/50 border border-border rounded-xl p-6 shadow-sm hover:shadow-md transition-all duration-300">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-medium flex items-center gap-2">
            <Database className="h-5 w-5 text-purple-500" />
            Datastores
          </h3>
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
        </div>
        <div className="space-y-3">
          {infra.datastores.map((db) => {
            const c = statusColor(db.status);
            return (
              <div key={db.name} className="flex items-center justify-between p-2.5 rounded-lg bg-accent/10 border border-border/30 hover:bg-accent/20 transition-colors group">
                <div className="flex items-center gap-3">
                  <div className="h-8 w-8 rounded bg-background border border-border flex items-center justify-center">
                    <Database className={cn("h-4 w-4 opacity-40 transition-colors", `group-hover:text-${c}-500`)} />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">{db.name}</div>
                    <div className="text-[10px] text-muted-foreground flex items-center gap-2">
                      {db.metrics}
                      {db.latency_ms > 0 && (
                        <span className="text-[9px] opacity-50">{db.latency_ms}ms</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-mono opacity-40">:{db.port}</span>
                  <div className={cn(
                    "h-2 w-2 rounded-full",
                    `bg-${c}-500`,
                    db.status === "online" && `shadow-[0_0_8px_rgba(16,185,129,0.4)]`,
                  )} />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. Storage Card */}
      <div className="bg-card/50 border border-border rounded-xl p-6 shadow-sm hover:shadow-md transition-all duration-300">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-medium flex items-center gap-2">
            <Box className="h-5 w-5 text-cyan-500" />
            Storage
          </h3>
        </div>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/80">Provider</Label>
            <div className="bg-accent/30 p-2 rounded-lg border border-border/50 text-sm flex items-center justify-between">
              Cloudflare R2
              <ChevronRight className="h-3 w-3 opacity-30" />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3">
            <div className="space-y-1">
              <Label className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/80">Default Bucket</Label>
              <div className="bg-background/50 p-2 rounded-lg border border-border/50 text-xs font-mono">ace-production-assets</div>
            </div>
            <div className="space-y-1">
              <Label className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/80">Endpoint</Label>
              <div className="bg-background/50 p-2 rounded-lg border border-border/50 text-xs font-mono truncate">https://...r2.cloudflarestorage.com</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
