import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// deploy/backup.sh runs `docker compose exec … tar`; a stand-in `docker` on PATH is a bash script
// that by default archives a small data folder, and in other cases misbehaves as tar or docker can.
let dir: string;
let bin: string;
let dest: string;
let data: string;
const mode = (p: string) => fs.statSync(p).mode & 0o777;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-backup-'));
  bin = path.join(dir, 'bin');
  dest = path.join(dir, 'backups');
  data = path.join(dir, 'data');
  fs.mkdirSync(bin);
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'db.json'), '{}');
  fs.writeFileSync(path.join(data, 'status.txt'), 'ok');
  docker(archive());
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const archive = () => `tar czf - -C '${data}' .`;
const warns = (line: string) => `echo '${line}' >&2`;
const changed = 'tar: ./status.txt: file changed as we read it';
const composeWarning =
  'time="2026-12-28T00:09:00Z" level=warning msg="The variable is not set. Defaulting to a blank string."';

function docker(script: string) {
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/bash\n${script}\n`, { mode: 0o755 });
}

function backup(env: Record<string, string> = {}) {
  // A permissive umask, like a typical login shell or cron job.
  return spawnSync('bash', ['-c', 'umask 022; exec deploy/backup.sh "$1"', 'backup', dest], {
    cwd: path.join(import.meta.dirname, '../..'),
    env: { ...process.env, ...env, PATH: `${bin}:${process.env.PATH}` },
    encoding: 'utf8',
  });
}

const files = (suffix: string) => fs.readdirSync(dest).filter((f) => f.endsWith(suffix)).sort();
const kept = () => files('.tar.gz');
const partials = () => files('.partial');

/** A file left in the backups folder `days` ago; returns its name. */
function older(name: string, days: number) {
  fs.mkdirSync(dest, { recursive: true });
  const file = path.join(dest, name);
  fs.writeFileSync(file, 'old');
  const then = new Date(Date.now() - days * 86_400_000);
  fs.utimesSync(file, then, then);
  return name;
}

describe('deploy/backup.sh', () => {
  it('writes archives only their owner can read, and fixes older ones', () => {
    fs.mkdirSync(dest);
    fs.chmodSync(dest, 0o755); // explicitly: mkdir's mode is masked by the test process's own umask
    const old = path.join(dest, 'binder-20250101-000000.tar.gz');
    fs.writeFileSync(old, 'old');
    fs.chmodSync(old, 0o644);

    const run = backup();
    expect(run.status, run.stderr).toBe(0);
    const archives = fs.readdirSync(dest).filter((f) => f.endsWith('.tar.gz'));
    expect(archives).toHaveLength(2);
    expect(mode(dest)).toBe(0o700);
    for (const a of archives) expect(mode(path.join(dest, a)), a).toBe(0o600);
  });

  const warnings = [changed, 'tar: ./logs/old.log: File removed before we read it'];
  for (const warning of warnings) {
    it(`keeps the archive when tar only warns "${warning}"`, () => {
      docker(`${archive()}\n${warns(warning)}\nexit 1`);

      const run = backup();
      expect(run.status, run.stderr).toBe(0);
      expect(run.stderr).toContain(warning);
      expect(kept()).toHaveLength(1);
      expect(partials()).toHaveLength(0);
    });
  }

  it('keeps the archive when Compose warns too', () => {
    docker(`${archive()}\n${warns(composeWarning)}\n${warns(changed)}\nexit 1`);

    const run = backup();
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toContain(composeWarning);
    expect(run.stderr).toContain(changed);
    expect(kept()).toHaveLength(1);
    expect(partials()).toHaveLength(0);
  });

  const lost = 'Error response from daemon: connection to container lost';
  const composeError = 'time="2026-12-28T00:09:00Z" level=error msg="boom"';
  const silent = 'no other message from docker or tar';
  const shrank = 'tar: ./db.json: File shrank by 5 bytes; padding with zeros';
  const notRunning = 'service "binder" is not running';
  const denied = 'tar: ./auth.json: Cannot open: Permission denied';
  const short = () => `${archive()} | head -c 60`;
  const failures: { name: string; script: () => string; says: string[] }[] = [
    {
      name: 'tar also reports a file cut short',
      script: () => `${archive()}\n${warns(changed)}\n${warns(shrank)}\nexit 1`,
      says: ['exit code 1', shrank],
    },
    {
      name: "docker fails with tar's exit code",
      script: () => `${warns(notRunning)}\nexit 1`,
      says: ['exit code 1', notRunning],
    },
    {
      name: 'tar fails, even with a complete archive',
      script: () => `${archive()}\n${warns(denied)}\nexit 2`,
      says: ['exit code 2', denied],
    },
    {
      name: 'docker loses the connection and tar warns',
      script: () => `${archive()}\n${warns(changed)}\n${warns(lost)}\nexit 1`,
      says: ['exit code 1', lost],
    },
    {
      name: 'Compose reports an error and tar warns',
      script: () => `${archive()}\n${warns(changed)}\n${warns(composeError)}\nexit 1`,
      says: ['exit code 1', 'boom'],
    },
    {
      name: 'only Compose warns',
      script: () => `${archive()}\n${warns(composeWarning)}\nexit 1`,
      says: ['exit code 1', silent],
    },
    {
      name: 'tar is killed without a message',
      script: () => `${archive()}\nexit 137`,
      says: ['exit code 137', silent],
    },
    { name: 'the archive is cut short', script: short, says: ['damaged'] },
    {
      name: 'the archive is cut short and tar warns',
      script: () => `${short()}\n${warns(changed)}\nexit 1`,
      says: ['damaged'],
    },
    {
      name: 'the gzip is whole but the tar inside is cut short',
      script: () => {
        fs.writeFileSync(path.join(data, 'photo.bin'), Buffer.alloc(200_000, 1));
        return `tar cf - -C '${data}' ./db.json ./photo.bin | head -c 20000 | gzip`;
      },
      says: ['damaged'],
    },
    {
      name: 'the archive has no db.json',
      script: () => {
        fs.rmSync(path.join(data, 'db.json'));
        return archive();
      },
      says: ['no db.json'],
    },
  ];
  for (const { name, script, says } of failures) {
    it(`fails and keeps nothing when ${name}`, () => {
      const old = older('binder-20250101-000000.tar.gz', 3);
      older('binder-20250102-000000.tar.gz.partial', 2);
      const fresh = older('binder-20250103-000000.tar.gz.partial', 0);
      docker(script());

      const run = backup();
      expect(run.status, run.stderr).toBe(1);
      const last = run.stderr.trimEnd().split('\n').at(-1) ?? '';
      expect(last).toContain('Backup failed');
      for (const text of says) expect(last).toContain(text);
      expect(kept()).toEqual([old]);
      expect(partials()).toEqual([fresh]);
    });
  }

  it('removes partial files over a day old and leaves newer ones', () => {
    older('binder-20250102-000000.tar.gz.partial', 2);
    const fresh = older('binder-20250103-000000.tar.gz.partial', 0);

    const run = backup();
    expect(run.status, run.stderr).toBe(0);
    expect(partials()).toEqual([fresh]);
  });

  it('keeps the newest KEEP archives', () => {
    older('binder-20250101-000000.tar.gz', 4);
    older('binder-20250102-000000.tar.gz', 3);
    const newest = older('binder-20250103-000000.tar.gz', 2);

    const run = backup({ KEEP: '2' });
    expect(run.status, run.stderr).toBe(0);
    expect(kept()).toHaveLength(2);
    expect(kept()).toContain(newest);
  });
});
