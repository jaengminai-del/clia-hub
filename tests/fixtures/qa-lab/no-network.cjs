// qa-lab: 서버와 그 자식 노드에서 바깥(127.0.0.1 이 아닌 곳)으로 나가는 요청을 막고 QA_LAB_LOG 에 남긴다. NODE_OPTIONS=--require 로 넣는다.
const fs = require('node:fs'), net = require('node:net');
const local = (h) => !h || /^(127\.0\.0\.1|localhost|::1)$/.test(h);
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) {
  const o = Array.isArray(a[0]) ? a[0][0] : a[0];
  const host = o && typeof o === 'object' ? (o.path ? '' : o.host) : typeof a[1] === 'string' ? a[1] : '';
  if (local(host)) return connect.apply(this, a);
  try { fs.appendFileSync(process.env.QA_LAB_LOG, JSON.stringify({ kind: 'outside', host }) + '\n'); } catch (_) {}
  process.nextTick(() => this.destroy(Object.assign(new Error('qa-lab: outside network is off'), { code: 'ECONNREFUSED' })));
  return this;
};
