import type { FC, ReactNode } from "react";
import { Globe } from "lucide-react";
import {
  BrainCard,
  BrainCardHeader,
  BrainBadge,
  BrainStateIndicator,
} from "./BrainCardPrimitives";
import { CustomTagState } from "./stateTypes";

interface BrainWebFetchProps {
  children?: ReactNode;
  node?: {
    properties: {
      state?: CustomTagState;
    };
  };
}

export const BrainWebFetch: FC<BrainWebFetchProps> = ({ children, node }) => {
  const state = node?.properties?.state as CustomTagState;

  return (
    <BrainCard state={state} accentColor="blue">
      <BrainCardHeader icon={<Globe size={15} />} accentColor="blue">
        <BrainBadge color="blue">Web Fetch</BrainBadge>
        {state && (
          <BrainStateIndicator
            state={state}
            pendingLabel="Fetching..."
            finishedLabel="Done"
            abortedLabel="Aborted"
          />
        )}
      </BrainCardHeader>
      {children && (
        <div className="px-3 pb-2 text-sm italic text-muted-foreground">
          {children}
        </div>
      )}
    </BrainCard>
  );
};
