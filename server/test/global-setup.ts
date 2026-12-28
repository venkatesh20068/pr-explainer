import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Creates a fresh, throwaway SQLite test database (server/prisma/test.db) by applying the
 * real migrations, so the migration files themselves are tested too.
 */
export default function setup(): void {
  const dbFile = fileURLToPath(new URL('../prisma/test.db', import.meta.url));
  rmSync(dbFile, { force: true });
  rmSync(`${dbFile}-journal`, { force: true });
  execSync('npx prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: 'file:./test.db' },
    stdio: 'pipe',
  });
}
