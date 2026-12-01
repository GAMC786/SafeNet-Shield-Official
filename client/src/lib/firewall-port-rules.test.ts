import assert from "node:assert/strict";
import test from "node:test";
import {
  describeFirewallService,
  formatFirewallPortRule,
  parseFirewallPortRule,
} from "./firewall-port-rules";

test("custom port rules preserve protocol and inclusive ranges", () => {
  const rule = { protocol: "udp" as const, firstPort: 5353, lastPort: 5355 };
  assert.equal(formatFirewallPortRule(rule), "port:udp:5353-5355");
  assert.deepEqual(parseFirewallPortRule("port:udp:5353-5355"), rule);
  assert.equal(describeFirewallService("port:udp:5353-5355"), "UDP PORTS 5353–5355");
});

test("custom port rules reject invalid ranges and ports", () => {
  assert.equal(parseFirewallPortRule("port:tcp:0-10"), null);
  assert.equal(parseFirewallPortRule("port:tcp:90-80"), null);
  assert.equal(parseFirewallPortRule("port:both:1-65536"), null);
  assert.equal(parseFirewallPortRule("port:icmp:8-8"), null);
});
