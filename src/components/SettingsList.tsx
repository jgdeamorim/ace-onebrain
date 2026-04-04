import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { useEffect, useMemo, useRef, useState } from "react";
import { useScrollAndNavigateTo } from "@/hooks/useScrollAndNavigateTo";
import { useAtom } from "jotai";
import { activeSettingsSectionAtom } from "@/atoms/viewAtoms";
import { SECTION_IDS, SETTINGS_SEARCH_INDEX } from "@/lib/settingsSearchIndex";
import Fuse from "fuse.js";
import { SearchIcon, XIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

// ─── Types ────────────────────────────────────────────────────────────────────

type SettingsSection = {
  id: string;
  label: string;
};

type SettingsGroup = {
  category: string;
  sections: SettingsSection[];
};

// ─── Grouped navigation taxonomy (matches spec) ───────────────────────────────

const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    category: "General",
    sections: [
      { id: SECTION_IDS.general, label: "Appearance & Runtime" },
    ],
  },
  {
    category: "AI & Models",
    sections: [
      { id: SECTION_IDS.ai, label: "Models" },
      { id: SECTION_IDS.workflow, label: "Workflow" },
      { id: SECTION_IDS.providers, label: "Providers" },
      { id: SECTION_IDS.toolsMcp, label: "Tools (MCP)" },
    ],
  },
  {
    category: "Platform",
    sections: [
      { id: SECTION_IDS.aceControl, label: "ACE Control" },
      { id: SECTION_IDS.policies, label: "Policies" },
      { id: SECTION_IDS.infrastructure, label: "Infrastructure" },
      { id: SECTION_IDS.opsPanel, label: "Operations" },
    ],
  },
  {
    category: "Integrations",
    sections: [
      { id: SECTION_IDS.integrations, label: "Dev Tools" },
      { id: SECTION_IDS.telemetry, label: "Telemetry" },
    ],
  },
  {
    category: "Advanced",
    sections: [
      { id: SECTION_IDS.agentPermissions, label: "Agent Permissions" },
      { id: SECTION_IDS.experiments, label: "Experiments" },
      { id: SECTION_IDS.dangerZone, label: "Danger Zone" },
    ],
  },
];

// Flat list of all sections across all groups (for IntersectionObserver)
const ALL_SECTIONS: SettingsSection[] = SETTINGS_GROUPS.flatMap((g) => g.sections);

// ─── Fuse search ──────────────────────────────────────────────────────────────

const fuse = new Fuse(SETTINGS_SEARCH_INDEX, {
  keys: [
    { name: "label", weight: 2 },
    { name: "description", weight: 1 },
    { name: "keywords", weight: 1.5 },
    { name: "sectionLabel", weight: 0.5 },
  ],
  threshold: 0.4,
  includeScore: true,
  ignoreLocation: true,
});

// ─── Component ────────────────────────────────────────────────────────────────

export function SettingsList({ show }: { show: boolean }) {
  const { t } = useTranslation(["settings", "common"]);
  const [activeSection, setActiveSection] = useAtom(activeSettingsSectionAtom);
  const [searchQuery, setSearchQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const scrollAndNavigateTo = useScrollAndNavigateTo("/settings", {
    behavior: "smooth",
    block: "start",
  });

  const scrollAndNavigateToWithHighlight = useScrollAndNavigateTo("/settings", {
    behavior: "smooth",
    block: "start",
    highlight: true,
  });

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return null;
    return fuse.search(searchQuery.trim());
  }, [searchQuery]);

  useEffect(() => {
    if (!show) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.id);
            return;
          }
        }
      },
      { rootMargin: "-20% 0px -80% 0px", threshold: 0 },
    );

    for (const section of ALL_SECTIONS) {
      const el = document.getElementById(section.id);
      if (el) observer.observe(el);
    }

    return () => {
      observer.disconnect();
    };
  }, [show, setActiveSection]);

  if (!show) {
    return null;
  }

  return (
    <div className="flex flex-col h-full">
      {/* Search bar — no duplicate "Settings" heading */}
      <div className="flex-shrink-0 px-4 pt-4 pb-2">
        <div className="relative">
          <SearchIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            placeholder={t("common:search") + "..."}
            aria-label={t("common:search")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-md border border-input bg-transparent pl-8 pr-8 py-1.5 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          {searchQuery && (
            <button
              onClick={() => {
                setSearchQuery("");
                inputRef.current?.focus();
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <XIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <ScrollArea className="flex-grow">
        <div className="px-4 pb-6">
          {searchResults !== null ? (
            /* Search results — flat list */
            searchResults.length > 0 ? (
              <div className="space-y-1 pt-1">
                {searchResults.map((result) => (
                  <button
                    key={`${result.item.id}-${result.refIndex}`}
                    onClick={() => {
                      scrollAndNavigateToWithHighlight(
                        result.item.id,
                        result.item.sectionId,
                      );
                      setSearchQuery("");
                    }}
                    className="w-full text-left px-3 py-2 rounded-md text-sm transition-colors hover:bg-sidebar-accent"
                  >
                    <div className="font-medium">{result.item.label}</div>
                    <div className="text-xs text-muted-foreground">
                      {result.item.sectionLabel}
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="px-3 py-4 text-sm text-muted-foreground text-center">
                {t("common:noResults")}
              </div>
            )
          ) : (
            /* Grouped navigation — Vercel-style */
            SETTINGS_GROUPS.map((group, groupIdx) => (
              <div key={group.category}>
                <div
                  className={cn(
                    "text-xs uppercase text-muted-foreground tracking-wider mb-2 px-3",
                    groupIdx === 0 ? "mt-2" : "mt-6",
                  )}
                >
                  {t(`settings:categories.${group.category.toLowerCase().replace(/ & /g, "_").replace(/ /g, "_")}`, { defaultValue: group.category })}
                </div>
                <div className="space-y-0.5">
                  {group.sections.map((section) => (
                    <button
                      key={section.id}
                      onClick={() => scrollAndNavigateTo(section.id)}
                      className={cn(
                        "w-full text-left px-3 py-2 rounded-md text-sm transition-colors",
                        activeSection === section.id
                          ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                          : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                      )}
                    >
                      {t(`settings:sections.${section.id}`, { defaultValue: section.label })}
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
