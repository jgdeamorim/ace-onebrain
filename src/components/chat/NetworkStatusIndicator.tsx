import { Wifi, WifiOff, Usb, Bluetooth, Network } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../ui/tooltip";
import { useNetworkStatus } from "@/hooks/useNetworkStatus";
import type { NetworkInterface } from "@/ipc/types";

function InterfaceIcon({ iface }: { iface: NetworkInterface }) {
  const cls = iface.online ? "text-green-500" : "text-muted-foreground/40";
  switch (iface.type) {
    case "wifi":
      return iface.online ? (
        <Wifi size={14} className={cls} />
      ) : (
        <WifiOff size={14} className={cls} />
      );
    case "usb":
      return <Usb size={14} className={cls} />;
    case "bluetooth":
      return <Bluetooth size={14} className={cls} />;
    default:
      return <Network size={14} className={cls} />;
  }
}

export function NetworkStatusIndicator() {
  const { isOnline, interfaces, activeCount, isLoading } = useNetworkStatus();

  if (isLoading || interfaces.length === 0) return null;

  const label =
    activeCount === 0
      ? "Sem conexão"
      : activeCount === 1
        ? `1 interface ativa`
        : `${activeCount} interfaces (LB ativo)`;

  const dotColor =
    activeCount === 0
      ? "bg-red-500"
      : activeCount >= 2
        ? "bg-green-500"
        : "bg-yellow-500";

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <div className="flex items-center gap-1 px-1.5 py-1 rounded-md hover:bg-(--background-lightest) cursor-default">
            <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
            <div className="flex items-center gap-0.5">
              {interfaces.map((iface) => (
                <InterfaceIcon key={iface.name} iface={iface} />
              ))}
            </div>
          </div>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="text-xs">
          <p className="font-medium mb-1">{label}</p>
          {interfaces.map((iface) => (
            <div key={iface.name} className="flex items-center gap-1.5">
              <InterfaceIcon iface={iface} />
              <span className={iface.online ? "" : "text-muted-foreground"}>
                {iface.type === "wifi" ? "Wi-Fi" :
                 iface.type === "usb" ? "USB Tethering" :
                 iface.type === "bluetooth" ? "Bluetooth" :
                 iface.name}
                {!iface.online && " — offline"}
              </span>
            </div>
          ))}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
