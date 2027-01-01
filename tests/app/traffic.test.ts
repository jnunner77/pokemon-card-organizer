// The monthly traffic limit over HTTP with sign-in: the app reads the counter's usage.json, and past
// the limit only administrators signed in with a session are let in.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import request from './support/request.ts';
import { expect } from './support/expect.ts';
import { type Accounts, createAccounts, createApp } from '../../src/compose.ts';
import { AdminFile as Config } from '../../src/infrastructure/admin/admin-file.ts';
import { Store } from '../../src/infrastructure/json-store/store.ts';
import { Logger } from '../../src/infrastructure/logging/logger.ts';
import { NodeScheduler } from '../../src/infrastructure/node-scheduler.ts';
import { PhotoFiles as Assets } from '../../src/infrastructure/photos/photo-files.ts';
import { FileTrafficMonitor } from '../../src/infrastructure/traffic/traffic-file.ts';
import { Security } from '../../src/presentation/http/pipeline/security.ts';

const PASSWORD = 'start password 1';

let dir: string;
let accounts: Accounts;
let traffic: FileTrafficMonitor;
let app: ReturnType<typeof createApp>;

/** What the counter on the server writes. */
function count(over: boolean) {
  fs.writeFileSync(path.join(dir, 'usage.json'), `{"month":"2027-01","usedBytes":${over ? 22 : 1},"limitBytes":21,"over":${over},"checkedAt":"2027-01-01T00:00:00Z"}\n`);
  traffic.refresh();
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-traffic-'));
  const log = new Logger({ stdout: false });
  accounts = createAccounts({ dataDir: dir, log });
  await accounts.bootstrap.execute({ envPassword: PASSWORD });
  traffic = new FileTrafficMonitor(dir, new NodeScheduler());
  app = createApp({ store: new Store(dir), assets: new Assets(dir), accounts, log, config: new Config(dir), security: new Security(), traffic, publicDir: path.join(import.meta.dirname, '../../public') });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

async function signIn(username: string, password: string) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ username, password }).expect(200);
  return agent;
}

/** An administrator's session, and a viewer and API token they made. */
async function people() {
  const admin = await signIn('admin', PASSWORD);
  const made = await admin.post('/api/admin/users').send({ username: 'vic', name: 'Vic', role: 'viewer', password: 'viewer password 1', mustChange: false }).expect(201);
  expect(made.body.username).toBe('vic');
  const me = await admin.get('/api/admin/users').expect(200);
  const adminId = me.body.users.find((u: { username: string }) => u.username === 'admin').id;
  const token = await admin.post('/api/admin/tokens').send({ name: 'script', userId: adminId, scope: 'write' }).expect(201);
  return { admin, viewer: await signIn('vic', 'viewer password 1'), bearer: `Bearer ${token.body.token}` };
}

describe('the monthly traffic limit', () => {
  it('changes nothing below the limit, or where nothing is counted', async () => {
    const { viewer, bearer } = await people();
    await viewer.get('/api/data').expect(200);
    count(false);
    await viewer.get('/api/data').expect(200);
    await request(app).get('/api/data').set('Authorization', bearer).expect(200);
    await request(app).get('/').expect(302);
  });

  it('lets only administrators in past the limit, and everyone again once it is lifted', async () => {
    const { admin, viewer, bearer } = await people();
    count(true);
    await admin.get('/api/data').expect(200);
    await admin.get('/').expect(200);
    for (const ask of [viewer.get('/api/data'), request(app).get('/api/data').set('Authorization', bearer), request(app).get('/api/data')]) {
      expect((await ask.expect(503)).body.code).toBe('traffic_limit');
    }
    expect((await viewer.get('/').expect(503)).text).toMatch(/reached its monthly traffic limit/);
    await request(app).get('/api/health').expect(200);
    count(false);
    await viewer.get('/api/data').expect(200);
  });

  it('signs an administrator in from the closed page, and keeps anyone else out after signing in', async () => {
    await people();
    count(true);
    await request(app).get('/').expect(503);
    const viewer = await signIn('vic', 'viewer password 1');
    await viewer.get('/').expect(503);
    const admin = await signIn('admin', PASSWORD);
    await admin.get('/').expect(200);
    await admin.get('/api/data').expect(200);
  });
});
