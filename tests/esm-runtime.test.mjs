import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

describe('declared Node.js ESM runtime', () => {
  it('creates a development token without CommonJS require', () => {
    const databaseDir = mkdtempSync(join(tmpdir(), 'callforge-esm-'));
    const program = `
      import { initDatabase, getDatabase, closeStore, generateId } from './store.mjs';
      import { createAuthMiddleware } from './auth.mjs';
      await initDatabase();
      const tenantId = generateId();
      getDatabase().prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)').run(tenantId, 'ESM Tenant', '{}');
      const token = await createAuthMiddleware().createDevToken(tenantId, 'ESM smoke', ['simulate'], 1);
      if (!token.token.startsWith('cf_dev_')) throw new Error('token not created');
      await closeStore();
      console.log('esm-token-ok');
    `;

    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', program], {
      cwd: process.cwd(),
      env: { ...process.env, CALLFORGE_DB_DIR: databaseDir },
      encoding: 'utf8',
    });

    rmSync(databaseDir, { recursive: true, force: true });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('esm-token-ok');
  });

  it('binds an ephemeral port, serves /health, and closes the socket', () => {
    const databaseDir = mkdtempSync(join(tmpdir(), 'callforge-listen-'));
    const program = `
      import { CallforgeHttpServer } from './server.mjs';
      const server = new CallforgeHttpServer();
      await server.initialize();
      server.start();
      if (!server.server.listening) {
        await new Promise((resolve, reject) => {
          server.server.once('listening', resolve);
          server.server.once('error', reject);
        });
      }
      const { port } = server.server.address();
      const response = await fetch('http://127.0.0.1:' + port + '/health');
      const body = await response.json();
      if (response.status !== 200 || body.status !== 'ok') {
        throw new Error('health returned ' + response.status);
      }
      await server.shutdown();
      if (server.server.listening) throw new Error('socket still listening after shutdown');
      console.log('listen-close-ok');
    `;

    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', program], {
      cwd: process.cwd(),
      env: { ...process.env, PORT: '0', CALLFORGE_DB_DIR: databaseDir },
      encoding: 'utf8',
      timeout: 60000,
    });

    rmSync(databaseDir, { recursive: true, force: true });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('listen-close-ok');
  });

  it('initializes and shuts down the HTTP simulation server', () => {
    const databaseDir = mkdtempSync(join(tmpdir(), 'callforge-http-'));
    const program = `
      import { CallforgeHttpServer } from './server.mjs';
      const server = new CallforgeHttpServer();
      await server.initialize();
      await server.shutdown();
      console.log('http-server-ok');
    `;

    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', program], {
      cwd: process.cwd(),
      env: { ...process.env, CALLFORGE_DB_DIR: databaseDir },
      encoding: 'utf8',
    });

    rmSync(databaseDir, { recursive: true, force: true });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('http-server-ok');
  });
});
