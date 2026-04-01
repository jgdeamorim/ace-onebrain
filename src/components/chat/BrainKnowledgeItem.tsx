import React, { useState } from "react";
import {
  BrainCard,
  BrainCardHeader,
  BrainFinishedIcon,
  BrainCardContent,
  BrainExpandIcon,
} from "./BrainCardPrimitives";
import { Database, Search } from "lucide-react";

// ─── brain-ki-created ─────────────────────────────────────────────────────────

interface BrainKiCreatedProps {
  node: {
    properties: {
      id?: string;
      title?: string;
      status?: string;
    };
  };
  children?: React.ReactNode;
}

export function BrainKiCreated({ node, children: _children }: BrainKiCreatedProps) {
  const { title = "Knowledge Item", status = "saved" } = node.properties;
  const isSaving = status === "saving";

  return (
    <BrainCard
      state={isSaving ? "pending" : "finished"}
      accentColor="indigo"
      isExpanded={false}
      onClick={() => {}}
    >
      <BrainCardHeader
        icon={isSaving ? <Database size={15} className="animate-pulse" /> : <BrainFinishedIcon />}
        accentColor="indigo"
      >
        <span className="font-medium text-sm text-foreground">
          {isSaving ? `Saving: ${title}` : `Knowledge saved: ${title}`}
        </span>
      </BrainCardHeader>
    </BrainCard>
  );
}

// ─── brain-ki-retrieved ────────────────────────────────────────────────────────

interface BrainKiRetrievedProps {
  node: {
    properties: {
      query?: string;
      count?: string;
      status?: string;
    };
  };
  children?: React.ReactNode;
}

export function BrainKiRetrieved({ node, children }: BrainKiRetrievedProps) {
  const { query = "", count = "0", status = "done" } = node.properties;
  const isSearching = status === "searching";
  const numResults = parseInt(count, 10) || 0;
  const content = typeof children === "string" ? children : "";
  const [isExpanded, setIsExpanded] = useState(false);

  const accentColor = numResults === 0 ? "slate" : "indigo";

  return (
    <BrainCard
      state={isSearching ? "pending" : "finished"}
      accentColor={accentColor}
      isExpanded={isExpanded}
      onClick={() => setIsExpanded(!isExpanded)}
    >
      <BrainCardHeader
        icon={isSearching ? <Search size={15} className="animate-pulse" /> : <BrainFinishedIcon />}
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
            <BrainExpandIcon isExpanded={isExpanded} />
          </div>
        )}
      </BrainCardHeader>
      {content && (
        <BrainCardContent isExpanded={isExpanded}>
          <div
            className="p-3 text-xs font-mono whitespace-pre-wrap max-h-60 overflow-y-auto bg-muted/20 rounded-lg cursor-text"
            onClick={(e) => e.stopPropagation()}
          >
            {content}
          </div>
        </BrainCardContent>
      )}
    </BrainCard>
  );
}
