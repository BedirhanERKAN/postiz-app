// Preloaded into the test stack's Postiz processes only; the Postiz source stays as it is.
// Every TCP listener is forced onto 127.0.0.1, and outgoing TCP is limited to this computer, so
// nothing can reach a social network, a mail or storage service, or telemetry.
'use strict';
const net = require('node:net');
const here = new Set(['127.0.0.1', '::1', 'localhost', '::ffff:127.0.0.1']);
const local = host => host === undefined || host === null || host === '' || here.has(String(host).toLowerCase()) || String(host).toLowerCase().endsWith('.localhost');

const { listen } = net.Server.prototype;
net.Server.prototype.listen = function (...args) {
  const first = args[0];
  if (first && typeof first === 'object' && !('port' in first)) return listen.apply(this, args); // A handle or a Unix socket.
  if (typeof first === 'string' && !/^\d+$/.test(first)) return listen.apply(this, args);
  const callback = args.find(value => typeof value === 'function');
  const options = first && typeof first === 'object' ? { ...first } : { port: Number(typeof first === 'function' ? 0 : first ?? 0) };
  options.host = '127.0.0.1';
  delete options.ipv6Only;
  return listen.call(this, options, ...(callback ? [callback] : []));
};

const { connect } = net.Socket.prototype;
net.Socket.prototype.connect = function (...args) {
  const list = Array.isArray(args[0]) ? args[0] : args;
  const first = list[0];
  const host = first && typeof first === 'object' ? (first.path ? undefined : first.host)
    : typeof first === 'string' && !/^\d+$/.test(first) ? undefined : typeof list[1] === 'string' ? list[1] : undefined;
  if (local(host)) return connect.apply(this, args);
  process.stderr.write('[h724-guard] blocked ' + String(host) + '\n');
  process.nextTick(() => this.destroy(Object.assign(new Error('H724_OUTBOUND_BLOCKED'), { code: 'ECONNREFUSED' })));
  return this;
};
