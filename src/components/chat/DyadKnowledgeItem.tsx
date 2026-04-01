import React, { useState } from "react";
import {
  DyadCard,
  DyadCardHeader,
  DyadFinishedIcon,
  DyadCardContent,
  DyadExpandIcon,
} from "./DyadCardPrimitives";
import { Database, Search } from "lucide-react";

// ─── dyad-ki-created ─────────────────────────────────────────────────────────

interface DyadKiCreatedProps {
  node: {
    properties: {
      id?: string;
      title?: string;
      status?: string;
    };
  };
  children?: React.ReactNode;
}

export function DyadKiCreated({ node, children: _children }: DyadKiCreatedProps) {
  const { title = "Knowledge Item", status = "saved" } = node.properties;
  const isSaving = status === "saving";

  return (
    <DyadCard
      state={isSaving ? "pending" : "finished"}
      accentColor="indigo"
      isExpanded={false}
      onClick={() => {}}
    >
      <DyadCardHeader
        icon={isSaving ? <Database size={15} className="animate-pulse" /> : <DyadFinishedIcon />}
        accentColor="indigo"
      >
        <span className="font-medium text-sm text-foreground">
          {isSaving ? `Saving: ${title}` : `Knowledge saved: ${title}`}
        </span>
      </DyadCardHeader>
    </DyadCard>
  );
}

// ─── dyad-ki-retrieved ────────────────────────────────────────────────────────

interface DyadKiRetrievedProps {
  node: {
    properties: {
      query?: string;
      count?: string;
      status?: string;
    };
  };
  children?: React.ReactNode;
}

export function DyadKiRetrieved({ node, children }: DyadKiRetrievedProps) {
  const { query = "", count = "0", status = "done" } = node.properties;
  const isSearching = status === "searching";
  const numResults = parseInt(count, 10) || 0;
  const content = typeof children === "string" ? children : "";
  const [isExpanded, setIsExpanded] = useState(false);

  const accentColor = numResults === 0 ? "slate" : "indigo";

  return (
    <DyadCard
      state={isSearching ? "pending" : "finished"}
      accentColor={accentColor}
      isExpanded={isExpanded}
      onClick={() => setIsExpanded(!isExpanded)}
    >
      <DyadCardHeader
        icon={isSearching ? <Search size={15} className="animate-pulse" /> : <DyadFinishedIcon />}
        accentColor={accentColor}
      >
        <span className="font-medium text-sm text-foreground">
          {isSearching
            ? `Searching knowledge: ${query}`
            : numResults === 0
              ? `No knowledge found: "${query}"`
              : `${numResults} knowledge item${numResults > 1 ? "s" : ""} retrieved`}
        </span>
        {content && (
          <div className="ml-auto">
            <DyadExpandIcon isExpanded={isExpanded} />
          </div>
        )}
      </DyadCardHeader>
      {content && (
        <DyadCardContent isExpanded={isExpanded}>
          <div
            className="p-3 text-xs font-mono whitespace-pre-wrap max-h-60 overflow-y-auto bg-muted/20 rounded-lg cursor-text"
            onClick={(e) => e.stopPropagation()}
          >
            {content}
          </div>
        </DyadCardContent>
      )}
    </DyadCard>
  );
}
