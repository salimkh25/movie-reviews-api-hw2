import { spawn } from 'child_process';
import { createServer } from 'http';
import type { AddressInfo } from 'net';

it('stops with an error when the port is already in use', async () => {
  const other = createServer();
  await new Promise<void>((resolve) => other.listen(0, resolve));
  const { port } = other.address() as AddressInfo;
  const uri = new URL(process.env.MONGO_TEST_URI!);
  uri.pathname = '/server_test';
  const server = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: { ...process.env, PORT: String(port), MONGODB_URI: uri.href },
    timeout: 15_000, // killed, with exit code null, if it keeps running
  });
  let output = '';
  server.stdout.on('data', (chunk) => (output += chunk));
  server.stderr.on('data', (chunk) => (output += chunk));
  const code = await new Promise((resolve) => server.on('close', resolve));
  other.close();
  expect(output).toContain('EADDRINUSE');
  expect(output).not.toContain('listening on');
  expect(code).toBe(1);
});
