import React, { useState } from "react";
import {
  BrainCard,
  BrainCardHeader,
  BrainFinishedIcon,
  BrainCardContent,
  BrainExpandIcon,
} from "./BrainCardPrimitives";
import { BookOpen } from "lucide-react";

interface BrainSkillLoadedProps {
  node: {
    properties: {
      name?: string;
      status?: string;
    };
  };
  children?: React.ReactNode;
}

export function BrainSkillLoaded({ node, children }: BrainSkillLoadedProps) {
  const { name = "skill", status = "loaded" } = node.properties;
  const isNotFound = status === "not-found";
  const content = typeof children === "string" ? children : "";
  const [isExpanded, setIsExpanded] = useState(false);

  const accentColor = isNotFound ? "amber" : "teal";

  return (
    <BrainCard
      state="finished"
      accentColor={accentColor}
      isExpanded={isExpanded}
      onClick={() => setIsExpanded(!isExpanded)}
    >
      <BrainCardHeader
        icon={
          isNotFound ? (
            <BookOpen size={15} className="opacity-50" />
          ) : (
            <BrainFinishedIcon />
          )
        }
        accentColor={accentColor}
      >
        <span className="font-medium text-sm text-foreground">
          {isNotFound ? `Skill not found: ${name}` : `Skill loaded: ${name}`}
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
