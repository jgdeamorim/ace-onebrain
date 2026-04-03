import { Sparkles, RefreshCw, Search, Zap, Brain, Hand } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSkills } from "@/hooks/useSkills";
import { SkillCard } from "@/components/skills/SkillCard";
import { SkillDetail } from "@/components/skills/SkillDetail";
import type { SkillEntry } from "@/ipc/utils/skills_loader";

// ─── Type filter tabs ─────────────────────────────────────────────────────────

type FilterType = SkillEntry["frontmatter"]["type"] | undefined;

const TABS: Array<{ label: string; value: FilterType; icon?: React.ElementType }> = [
  { label: "All",        value: undefined },
  { label: "Static",    value: "static",     icon: Zap    },
  { label: "Contextual", value: "contextual", icon: Brain  },
  { label: "Manual",    value: "manual",     icon: Hand   },
];

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function SkillsDashboardPage() {
  const {
    filteredSkills,
    loading,
    search,
    typeFilter,
    selectedSkill,
    reload,
    setSearch,
    setTypeFilter,
    selectSkill,
    skills,
  } = useSkills();

  const selectedSkillEntry = skills.find((s) => s.frontmatter.name === selectedSkill);

  return (
    <div className="flex h-full">
      {/* Main panel */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b border-border">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            <h1 className="text-base font-semibold">Skills Intelligence</h1>
            <span className="text-xs text-muted-foreground ml-1">
              ({skills.length} loaded)
            </span>
          </div>
          <button
            onClick={() => void reload()}
            disabled={loading}
            className={cn(
              "flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground",
              "border border-border rounded-lg px-2.5 py-1.5 transition-colors hover:bg-accent/40",
              loading && "opacity-50 cursor-wait",
            )}
          >
            <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
            Reload
          </button>
        </div>

        {/* Toolbar: search + type tabs */}
        <div className="px-6 py-3 border-b border-border/50 space-y-3">
          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search skills by name, description, or trigger…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={cn(
                "w-full pl-8 pr-3 py-1.5 rounded-lg bg-accent/20 border border-border",
                "text-xs placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-primary/40",
              )}
            />
          </div>

          {/* Type tabs */}
          <div className="flex items-center gap-1.5">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={String(tab.value)}
                  onClick={() => setTypeFilter(tab.value)}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border",
                    typeFilter === tab.value
                      ? "bg-primary/10 text-primary border-primary/20"
                      : "text-muted-foreground hover:bg-accent/40 border-transparent",
                  )}
                >
                  {Icon && <Icon className="h-3 w-3" />}
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Skills grid */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {loading ? (
            <div className="flex items-center justify-center h-32 text-muted-foreground text-sm">
              <RefreshCw className="h-4 w-4 animate-spin mr-2" />
              Loading skills…
            </div>
          ) : filteredSkills.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 gap-3 text-muted-foreground">
              <Sparkles className="h-8 w-8 opacity-30" />
              {skills.length === 0 ? (
                <>
                  <p className="text-sm font-medium">No skills loaded</p>
                  <p className="text-xs text-center max-w-64 opacity-70">
                    Add SKILL.md files to <code className="bg-accent/40 px-1 rounded">.agents/skills/</code> to
                    enable skills injection into the agent loop.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm">No skills match your search</p>
                  <button
                    onClick={() => { setSearch(""); setTypeFilter(undefined); }}
                    className="text-xs text-primary hover:underline"
                  >
                    Clear filters
                  </button>
                </>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {filteredSkills.map((skill) => (
                <SkillCard
                  key={skill.frontmatter.name}
                  skill={skill}
                  selected={selectedSkill === skill.frontmatter.name}
                  onClick={(name) => selectSkill(selectedSkill === name ? null : name)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Detail panel (slide in on selection) */}
      {selectedSkillEntry && (
        <div className="w-96 shrink-0 overflow-y-auto">
          <SkillDetail
            skill={selectedSkillEntry}
            onClose={() => selectSkill(null)}
          />
        </div>
      )}
    </div>
  );
}
