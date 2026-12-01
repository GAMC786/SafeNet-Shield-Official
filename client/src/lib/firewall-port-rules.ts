export type FirewallPortProtocol = "tcp" | "udp" | "both";

export type FirewallPortRule = {
  protocol: FirewallPortProtocol;
  firstPort: number;
  lastPort: number;
};

const PORT_RULE_PATTERN = /^port:(tcp|udp|both):(\d{1,5})-(\d{1,5})$/;

export function parseFirewallPortRule(service: string): FirewallPortRule | null {
  const match = PORT_RULE_PATTERN.exec(service);
  if (!match) return null;
  const firstPort = Number(match[2]);
  const lastPort = Number(match[3]);
  if (firstPort < 1 || lastPort > 65535 || firstPort > lastPort) return null;
  return { protocol: match[1] as FirewallPortProtocol, firstPort, lastPort };
}

export function formatFirewallPortRule(rule: FirewallPortRule): string {
  return `port:${rule.protocol}:${rule.firstPort}-${rule.lastPort}`;
}

export function describeFirewallService(service: string): string {
  const rule = parseFirewallPortRule(service);
  if (!rule) return service.toUpperCase();
  const protocol = rule.protocol === "both" ? "TCP + UDP" : rule.protocol.toUpperCase();
  const ports = rule.firstPort === rule.lastPort
    ? String(rule.firstPort)
    : `${rule.firstPort}–${rule.lastPort}`;
  return `${protocol} PORT${rule.firstPort === rule.lastPort ? "" : "S"} ${ports}`;
}
