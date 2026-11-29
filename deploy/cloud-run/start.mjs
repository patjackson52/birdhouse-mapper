import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { setTimeout } from 'node:timers/promises';
import { createIngress } from './ingress.mjs';

const port = Number(process.env.PORT || 8080);
const backendPort = port === 3081 ? 3082 : 3081;
const server = createIngress({
  secret: process.env.PAGES_ORIGIN_SECRET,
  publicHosts: process.env.PUBLIC_HOSTS,
  backendPort,
});
const childEnv = { ...process.env, HOSTNAME: '127.0.0.1', PORT: String(backendPort) };
delete childEnv.PAGES_ORIGIN_SECRET;
const child = spawn(process.execPath, ['server.js'], { env: childEnv, stdio: 'inherit' });
child.once('exit', (code, signal) => process.exit(code ?? (signal === 'SIGTERM' ? 0 : 1)));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  server.close();
  child.kill(signal);
});

// Cloud Run's TCP startup probe succeeds only after the app binds its port.
while (!await new Promise(resolve => {
  const socket = createConnection(backendPort, '127.0.0.1');
  socket.once('connect', () => { socket.end(); resolve(true); });
  socket.once('error', () => resolve(false));
})) await setTimeout(100);
server.listen(port, '0.0.0.0');
