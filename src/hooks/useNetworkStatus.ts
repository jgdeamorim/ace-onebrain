import { useQuery } from "@tanstack/react-query";
import { ipc } from "@/ipc/types";

export function useNetworkStatus() {
  const { data, isLoading } = useQuery({
    queryKey: ["network-status"],
    queryFn: () => ipc.system.getNetworkStatus(),
    refetchInterval: 10_000,
    staleTime: 8_000,
  });

  return {
    isOnline: data?.isOnline ?? true,
    interfaces: data?.interfaces ?? [],
    activeCount: data?.activeCount ?? 0,
    isLoading,
  };
}
