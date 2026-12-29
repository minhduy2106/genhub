import { channel } from 'node:diagnostics_channel';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';

function normalizeAddress(value) {
  if (typeof value !== 'string') return null;

  const address = value.trim();
  if (!isIP(address)) return null;

  // Node reports IPv4 peers accepted on an IPv6 socket as ::ffff:a.b.c.d.
  if (address.startsWith('::ffff:') && isIP(address.slice(7)) === 4) {
    return address.slice(7);
  }

  return address;
}

// When the port is published on loopback only, whoever connects through the Docker gateway is a
// process on the host: the HTTPS proxy. Read the gateway at start, because its address can change
// after "docker compose down".
function localProxyAddress() {
  if (!/^(127\.|\[?::1\]?$|localhost$)/.test(process.env.FRONTEND_BIND_ADDR ?? '')) return null;

  const defaultRoute = readFileSync('/proc/net/route', 'utf8')
    .split('\n')
    .map((line) => line.split('\t'))
    .find(([, destination]) => destination === '00000000');
  // The kernel prints the address as little-endian hex: 010012AC is 172.18.0.1
  return defaultRoute?.[2].match(/../g).reverse().map((byte) => parseInt(byte, 16)).join('.');
}

const trustedProxy = normalizeAddress(process.env.TRUSTED_PROXY_IP || localProxyAddress());
if (process.env.TRUSTED_PROXY_IP && !trustedProxy) {
  throw new Error('TRUSTED_PROXY_IP must be a single proxy IP address');
}

// Next performs external rewrites before it sets the usual forwarded headers.
// Use the socket before Next normalizes or rewrites the request path.
channel('http.server.request.start').subscribe(({ request }) => {
  const peer = normalizeAddress(request.socket.remoteAddress);
  if (!peer) {
    delete request.headers['x-forwarded-for'];
    return;
  }

  const forwarded = request.headers['x-forwarded-for'];
  const client = peer === trustedProxy && typeof forwarded === 'string'
    ? normalizeAddress(forwarded.split(',').at(-1))
    : null;
  request.headers['x-forwarded-for'] = client ?? peer;
});
