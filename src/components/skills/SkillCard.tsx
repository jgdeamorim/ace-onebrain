import { Zap, Brain, Hand } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SkillEntry } from "@/ipc/utils/skills_loader";

// ─── Icon by skill type ───────────────────────────────────────────────────────

const TYPE_ICON = {
  static:     Zap,
  contextual: Brain,
  manual:     Hand,
} as const satisfies Record<SkillEntry["frontmatter"]["type"], React.ElementType>;

const TYPE_COLOR = {
  static:     "text-yellow-400 bg-yellow-400/10 border-yellow-400/20",
  contextual: "text-blue-400 bg-blue-400/10 border-blue-400/20",
  manual:     "text-purple-400 bg-purple-400/10 border-purple-400/20",
} as const satisfies Record<SkillEntry["frontmatter"]["type"], string>;

const TYPE_BADGE = {
  static:     "bg-yellow-400/10 text-yellow-400",
  contextual: "bg-blue-400/10 text-blue-400",
  manual:     "bg-purple-400/10 text-purple-400",
} as const satisfies Record<SkillEntry["frontmatter"]["type"], string>;

// ─── Component ────────────────────────────────────────────────────────────────

interface SkillCardProps {
  skill: SkillEntry;
  selected?: boolean;
  onClick?: (name: string) => void;
}

export function SkillCard({ skill, selected = false, onClick }: SkillCardProps) {
  const { frontmatter } = skill;
  const Icon = TYPE_ICON[frontmatter.type];
  const iconColor = TYPE_COLOR[frontmatter.type];
  const badgeColor = TYPE_BADGE[frontmatter.type];

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onClick?.(frontmatter.name)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") onClick?.(frontmatter.name);
      }}
      className={cn(
        "group bg-card/50 border rounded-xl p-4 transition-all duration-200 cursor-pointer",
        "hover:shadow-md hover:border-primary/30",
        selected
          ? "border-primary/50 bg-primary/5 shadow-sm"
          : "border-border",
      )}
    >
      {/* Header */}
      <div className="flex items-start gap-3">
        <div
          className={cn(
            "h-9 w-9 rounded-lg border flex items-center justify-center shrink-0",
            iconColor,
          )}
        >
          <Icon className="h-4 w-4" />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold truncate">{frontmatter.name}</span>
            <span className={cn("text-[10px] font-medium px-1.5 py-0.5 rounded", badgeColor)}>
              {frontmatter.type}
            </span>
            {frontmatter.priority !== undefined && (
              <span className="text-[10px] font-mono text-muted-foreground ml-auto shrink-0">
                p{frontmatter.priority}
              </span>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground/80 mt-0.5 line-clamp-2">
            {frontmatter.description}
          </p>
        </div>
      </div>

      {/* Triggers */}
      {frontmatter.triggers && frontmatter.triggers.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-3">
          {frontmatter.triggers.slice(0, 5).map((trigger) => (
            <span
              key={trigger}
              className="text-[10px] font-mono bg-accent/40 text-muted-foreground px-1.5 py-0.5 rounded border border-border/50"
            >
              {trigger}
            </span>
          ))}
          {frontmatter.triggers.length > 5 && (
            <span className="text-[10px] text-muted-foreground/50 px-1">
              +{frontmatter.triggers.length - 5}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
