import type React from "react";
import type { ReactNode } from "react";
import { Copy } from "lucide-react";
import {
  BrainCard,
  BrainCardHeader,
  BrainBadge,
  BrainFilePath,
  BrainDescription,
  BrainStateIndicator,
} from "./BrainCardPrimitives";
import { CustomTagState } from "./stateTypes";

interface BrainCopyProps {
  children?: ReactNode;
  node?: any;
}

export const BrainCopy: React.FC<BrainCopyProps> = ({ children, node }) => {
  const from = node?.properties?.from || "";
  const to = node?.properties?.to || "";
  const description = node?.properties?.description || "";
  const state = node?.properties?.state as CustomTagState;

  const toFileName = to ? to.split("/").pop() : "";
  // Hide the "From" line for temp attachment paths (absolute paths) since they
  // show cryptic hash filenames that mean nothing to the user.
  const isTempAttachment =
    /^(\/|[A-Za-z]:\\)/.test(from) || from.includes(".brain/media/");

  return (
    <BrainCard accentColor="teal" state={state}>
      <BrainCardHeader icon={<Copy size={15} />} accentColor="teal">
        {toFileName && (
          <span className="font-medium text-sm text-foreground truncate">
            {toFileName}
          </span>
        )}
        <BrainBadge color="teal">Copy</BrainBadge>
        <span className="ml-auto">
          {state === "pending" && (
            <BrainStateIndicator state="pending" pendingLabel="Copying..." />
          )}
          {state === "aborted" && (
            <BrainStateIndicator state="aborted" abortedLabel="Did not finish" />
          )}
          {state === "finished" && (
            <BrainStateIndicator state="finished" finishedLabel="Copied" />
          )}
        </span>
      </BrainCardHeader>
      {from && !isTempAttachment && <BrainFilePath path={`From: ${from}`} />}
      {to && <BrainFilePath path={`To: ${to}`} />}
      {description && <BrainDescription>{description}</BrainDescription>}
      {children && <BrainDescription>{children}</BrainDescription>}
    </BrainCard>
  );
};
