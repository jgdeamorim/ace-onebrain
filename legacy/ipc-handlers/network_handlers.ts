import os from "node:os";
import { createTypedHandler } from "./base";
import { systemContracts } from "../types/system";
import type { NetworkInterface, NetworkStatus } from "../types/system";

function classifyInterface(name: string): NetworkInterface["type"] {
  if (/^wl/i.test(name)) return "wifi";
  if (/^enx|usb|rndis/i.test(name)) return "usb";
  if (/^bnep/i.test(name)) return "bluetooth";
  if (/^en|eth/i.test(name)) return "ethernet";
  return "other";
}

function getNetworkInterfaces(): NetworkInterface[] {
  const ifaces = os.networkInterfaces();
  const result: NetworkInterface[] = [];

  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue;
    // Skip loopback and virtual interfaces
    if (/^lo$|docker|veth|br-|virbr/i.test(name)) continue;

    const ipv4 = addrs.find((a) => a.family === "IPv4" && !a.internal);
    const type = classifyInterface(name);

    result.push({
      name,
      type,
      address: ipv4?.address ?? null,
      online: ipv4 != null,
    });
  }

  return result;
}

export function registerNetworkHandlers() {
  createTypedHandler(systemContracts.getNetworkStatus, async () => {
    const interfaces = getNetworkInterfaces();
    const activeCount = interfaces.filter((i) => i.online).length;
    // net.isOnline() is unreliable on Linux (returns true if any iface has IP,
    // even without a working default route). Use activeCount as ground truth.
    const isOnline = activeCount > 0;

    const status: NetworkStatus = {
      isOnline,
      interfaces,
      activeCount,
    };

    return status;
  });
}
