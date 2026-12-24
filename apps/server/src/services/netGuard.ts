import dns from "node:dns/promises";
import net from "node:net";

/**
 * Network target checks for server-side fetches (calendar feed URLs and push endpoints).
 * Rejects localhost, private, loopback, link-local, reserved IP ranges, IPv4-mapped IPv6,
 * and hostnames that resolve to any non-public address.
 */

function isPrivateIpv4(a: number, b: number, c: number): boolean {
  if (a === 0 || a === 10 || a === 127 || a >= 224 || a === 255) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 0 && c === 2) return true; // documentation
  if (a === 192 && b === 88 && c === 99) return true; // deprecated 6to4 relay
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // documentation
  if (a === 203 && b === 0 && c === 113) return true; // documentation
  return false;
}

function expandIpv6(raw: string): number[] | null {
  let value = raw.toLowerCase().split("%")[0];
  if (value.includes(".")) {
    const lastColon = value.lastIndexOf(":");
    if (lastColon < 0) return null;
    const tail = value.slice(lastColon + 1);
    const octets = tail.split(".").map(Number);
    if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
    value = `${value.slice(0, lastColon + 1)}${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`;
  }
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const parts = [...left, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...right];
  if (parts.length !== 8) return null;
  const groups = parts.map((part) => (/^[0-9a-f]{1,4}$/.test(part) ? parseInt(part, 16) : NaN));
  return groups.some(Number.isNaN) ? null : groups;
}

/** True for addresses that are not public internet destinations. */
export function isPrivateIp(raw: string): boolean {
  const value = raw.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const family = net.isIP(value);
  if (family === 4) {
    const parts = value.split(".").map(Number);
    return isPrivateIpv4(parts[0], parts[1], parts[2]);
  }
  if (family === 6) {
    const g = expandIpv6(value);
    if (!g) return true;
    // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d) forms.
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
      return isPrivateIpv4(g[6] >> 8, g[6] & 0xff, g[7] >> 8);
    }
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) return true; // :: and ::x.x.x.x
    if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      return isPrivateIpv4(g[6] >> 8, g[6] & 0xff, g[7] >> 8); // NAT64
    }
    if (g[0] === 0x2002) return isPrivateIpv4(g[1] >> 8, g[1] & 0xff, g2(g)); // 6to4
    if (g[0] === 0) return true;
    if ((g[0] & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
    if ((g[0] & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
    if ((g[0] & 0xffc0) === 0xfec0) return true; // site-local
    if ((g[0] & 0xff00) === 0xff00) return true; // multicast
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
    if (g[0] === 0x2001 && g[1] === 0x0000) return true; // Teredo
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // discard-only
    return false;
  }
  return true;
}

function g2(groups: number[]): number {
  return groups[2] >> 8;
}

function normalizeHost(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "").split("%")[0];
}

/** True when a hostname is localhost, a local suffix, a non-public IP literal, or a single-label name. */
export function isPrivateHostname(hostname: string): boolean {
  const host = normalizeHost(hostname);
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa") || host.endsWith(".lan")) return true;
  if (host === "host.docker.internal" || host === "metadata.google.internal") return true;
  if (net.isIP(host)) return isPrivateIp(host);
  // Single-label names and numeric-only host tricks are never valid public feed/push hosts here.
  if (!host.includes(".")) return true;
  if (/^[0-9]+$/.test(host) || /^0x[0-9a-f]+$/.test(host)) return true;
  return false;
}

/**
 * Reject private hostnames and hostnames whose DNS answers include any private address.
 * Throws an Error with a clear message; callers convert it to the right HTTP status.
 */
export async function assertPublicNetworkHost(hostname: string): Promise<void> {
  const host = normalizeHost(hostname);
  if (isPrivateHostname(host)) throw new Error("Private or local network addresses are not allowed.");
  if (net.isIP(host)) return;
  let answers: { address: string }[];
  try {
    answers = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error("Could not resolve the host name.");
  }
  if (answers.length === 0) throw new Error("Could not resolve the host name.");
  if (answers.some((answer) => isPrivateIp(answer.address))) {
    throw new Error("Private or local network addresses are not allowed.");
  }
}
