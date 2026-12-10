import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, lstatSync, realpathSync } from 'node:fs';
import { resolve, join } from 'node:path';

export const root = resolve(process.env.SONALUX_DATA_ROOT ?? '/mnt/hd2data/services/sonalux');
export const paths = Object.fromEntries(
  ['database', 'projects', 'assets', 'renders', 'thumbnails', 'cache', 'temp'].map((key) => [key, join(root, key)]),
) as Record<'database' | 'projects' | 'assets' | 'renders' | 'thumbnails' | 'cache' | 'temp', string>;

export function openStore() {
  if (realpathSync(root) !== root) throw new Error('SONALUX data root must be a canonical directory');
  for (const directory of Object.values(paths)) {
    mkdirSync(directory, { mode: 0o750, recursive: true });
    if (!lstatSync(directory).isDirectory() || realpathSync(directory) !== directory) throw new Error('Invalid data directory');
  }
  const file = join(paths.database, 'studio.sqlite3');
  try {
    if (!lstatSync(file).isFile()) throw new Error('Invalid database file');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
      revision INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS project_owner ON projects(owner, deleted, updated);
    CREATE TABLE IF NOT EXISTS revisions (
      project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL,
      document TEXT NOT NULL, sources TEXT NOT NULL, PRIMARY KEY(project_id, revision)
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, revision INTEGER NOT NULL,
      name TEXT NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
      cancel INTEGER NOT NULL DEFAULT 0, retry_of TEXT, progress TEXT, result TEXT, error TEXT,
      FOREIGN KEY(project_id, revision) REFERENCES revisions(project_id, revision)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_job ON jobs((1))
      WHERE state IN ('PREPARING', 'RENDERING', 'ENCODING');
    CREATE UNIQUE INDEX IF NOT EXISTS one_revision_job ON jobs(project_id, revision)
      WHERE state IN ('QUEUED', 'PREPARING', 'RENDERING', 'ENCODING');
  `);
  return db;
}

export function transaction<T>(db: DatabaseSync, operation: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
