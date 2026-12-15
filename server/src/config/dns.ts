import dns, { type LookupAddress, type LookupOneOptions, type LookupAllOptions } from 'node:dns';
import net from 'node:net';

const FALLBACK_DNS_SERVERS = ['8.8.8.8', '8.8.4.4', '1.1.1.1', '1.0.0.1'];

let configured = false;

/**
 * Configures Node.js c-ares DNS servers to use public resolvers (Google & Cloudflare)
 * so hostnames blocked/refused by local OS DNS resolvers can still resolve cleanly.
 */
export function configureDns(): void {
  if (configured) return;
  dns.setServers(FALLBACK_DNS_SERVERS);
  configured = true;
}

// Initialize immediately on module import so it runs before pg/Drizzle setup.
configureDns();

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/**
 * Custom net.LookupFunction that resolves hostnames using Node's configured c-ares DNS servers
 * (`dns.setServers`), falling back to OS `dns.lookup` for local/hosts-file entries.
 */
export function customDnsLookup(
  hostname: string,
  options: number | LookupOneOptions | LookupAllOptions | LookupCallback,
  callback?: LookupCallback,
): void {
  const cb: LookupCallback =
    typeof options === 'function' ? options : (callback as LookupCallback);
  const opts = typeof options === 'function' ? {} : typeof options === 'number' ? { family: options } : options;

  if (net.isIP(hostname) !== 0 || hostname === 'localhost') {
    dns.lookup(hostname, opts as LookupOneOptions, cb as never);
    return;
  }

  configureDns();

  const returnAll = typeof opts === 'object' && 'all' in opts && Boolean(opts.all);
  const requestedFamily = typeof opts === 'object' && 'family' in opts ? opts.family : undefined;

  const resolveFn = requestedFamily === 6 ? dns.resolve6.bind(dns) : dns.resolve4.bind(dns);
  const resolvedFamily = requestedFamily === 6 ? 6 : 4;

  resolveFn(hostname, (err, addresses) => {
    if (!err && addresses.length > 0) {
      if (returnAll) {
        cb(
          null,
          addresses.map((address) => ({ address, family: resolvedFamily })),
        );
      } else {
        cb(null, addresses[0], resolvedFamily);
      }
      return;
    }

    // Fallback to OS resolver if c-ares resolution fails (e.g., local /etc/hosts)
    dns.lookup(hostname, opts as LookupOneOptions, cb as never);
  });
}

/**
 * Creates a net.Socket for pg.Pool that routes TCP hostname lookups through
 * `customDnsLookup` while preserving the original hostname for TLS SNI & SSL verification.
 */
export function createDnsAwareSocket(): net.Socket {
  const socket = new net.Socket();
  const originalConnect = socket.connect.bind(socket);

  socket.connect = ((...args: unknown[]) => {
    if (typeof args[0] === 'number' && typeof args[1] === 'string') {
      const [port, host, listener] = args as [number, string, (() => void) | undefined];
      return originalConnect({ port, host, lookup: customDnsLookup }, listener);
    }
    return (originalConnect as (...a: unknown[]) => net.Socket)(...args);
  }) as net.Socket['connect'];

  return socket;
}
