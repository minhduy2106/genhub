import { channel } from 'node:diagnostics_channel';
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

const trustedProxy = normalizeAddress(process.env.TRUSTED_PROXY_IP);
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
