import React, { useEffect, useState } from "react";
import { Globe } from "lucide-react";
import { VanillaMarkdownParser } from "./BrainMarkdownParser";
import { CustomTagState } from "./stateTypes";
import {
  BrainCard,
  BrainCardHeader,
  BrainBadge,
  BrainExpandIcon,
  BrainStateIndicator,
  BrainCardContent,
} from "./BrainCardPrimitives";

interface BrainWebSearchResultProps {
  node?: any;
  children?: React.ReactNode;
}

export const BrainWebSearchResult: React.FC<BrainWebSearchResultProps> = ({
  children,
  node,
}) => {
  const state = node?.properties?.state as CustomTagState;
  const inProgress = state === "pending";
  const [isExpanded, setIsExpanded] = useState(inProgress);

  useEffect(() => {
    if (!inProgress && isExpanded) {
      setIsExpanded(false);
    }
  }, [inProgress]);

  return (
    <BrainCard
      state={state}
      accentColor="blue"
      onClick={() => setIsExpanded(!isExpanded)}
      isExpanded={isExpanded}
    >
      <BrainCardHeader icon={<Globe size={15} />} accentColor="blue">
        <BrainBadge color="blue">Web Search Result</BrainBadge>
        {inProgress && (
          <BrainStateIndicator state="pending" pendingLabel="Loading..." />
        )}
        <div className="ml-auto">
          <BrainExpandIcon isExpanded={isExpanded} />
        </div>
      </BrainCardHeader>
      <BrainCardContent isExpanded={isExpanded}>
        <div className="text-sm text-muted-foreground">
          {typeof children === "string" ? (
            <VanillaMarkdownParser content={children} />
          ) : (
            children
          )}
        </div>
      </BrainCardContent>
    </BrainCard>
  );
};
