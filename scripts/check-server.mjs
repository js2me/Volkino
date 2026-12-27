import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Check every helper module, including providers that load only on demand.
const server = new URL('../server/', import.meta.url);
for (const file of readdirSync(server)) {
  if (!file.endsWith('.js')) continue;
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL(file, server))], { stdio: 'inherit' });
}
