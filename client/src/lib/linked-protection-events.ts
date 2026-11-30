export const LINKED_PROTECTION_EVENTS = {
  ensurePrivateDns: "safenet:ensure-private-dns",
  privateDnsReady: "safenet:linked-private-dns-ready",
  openPrivateDnsSettings: "safenet:open-private-dns-settings",
} as const;

export function dispatchLinkedProtectionEvent(eventName: string) {
  window.dispatchEvent(new Event(eventName));
}
