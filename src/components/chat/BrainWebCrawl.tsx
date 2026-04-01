import type React from "react";
import type { ReactNode } from "react";
import { ScanQrCode } from "lucide-react";
import { BrainCard, BrainCardHeader, BrainBadge } from "./BrainCardPrimitives";

interface BrainWebCrawlProps {
  children?: ReactNode;
  node?: any;
}

export const BrainWebCrawl: React.FC<BrainWebCrawlProps> = ({
  children,
  node: _node,
}) => {
  return (
    <BrainCard accentColor="blue">
      <BrainCardHeader icon={<ScanQrCode size={15} />} accentColor="blue">
        <BrainBadge color="blue">Web Crawl</BrainBadge>
      </BrainCardHeader>
      {children && (
        <div className="px-3 pb-2 text-sm italic text-muted-foreground">
          {children}
        </div>
      )}
    </BrainCard>
  );
};
