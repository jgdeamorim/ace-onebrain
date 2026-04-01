import React, { useState } from "react";
import {
  DyadCard,
  DyadCardHeader,
  DyadFinishedIcon,
  DyadCardContent,
  DyadExpandIcon,
} from "./DyadCardPrimitives";
import { BookOpen } from "lucide-react";

interface DyadSkillLoadedProps {
  node: {
    properties: {
      name?: string;
      status?: string;
    };
  };
  children?: React.ReactNode;
}

export function DyadSkillLoaded({ node, children }: DyadSkillLoadedProps) {
  const { name = "skill", status = "loaded" } = node.properties;
  const isNotFound = status === "not-found";
  const content = typeof children === "string" ? children : "";
  const [isExpanded, setIsExpanded] = useState(false);

  const accentColor = isNotFound ? "amber" : "teal";

  return (
    <DyadCard
      state="finished"
      accentColor={accentColor}
      isExpanded={isExpanded}
      onClick={() => setIsExpanded(!isExpanded)}
    >
      <DyadCardHeader
        icon={
          isNotFound ? (
            <BookOpen size={15} className="opacity-50" />
          ) : (
            <DyadFinishedIcon />
          )
        }
        accentColor={accentColor}
      >
        <span className="font-medium text-sm text-foreground">
          {isNotFound ? `Skill not found: ${name}` : `Skill loaded: ${name}`}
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
