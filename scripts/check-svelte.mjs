import fs from 'node:fs';
import path from 'node:path';
import { compile } from 'svelte/compiler';

let hasError = false;

/**
 * Recursively walks `dir` and compiles every `.svelte` file with the Svelte compiler
 * to surface syntax/compile errors and warnings during `bun run lint`.
 *
 * @param {string} dir - Directory path to scan.
 */
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath);
    } else if (fullPath.endsWith('.svelte')) {
      const source = fs.readFileSync(fullPath, 'utf8');
      try {
        const result = compile(source, { filename: fullPath, generate: 'client' });
        for (const warning of result.warnings) {
          console.warn(`${fullPath}:${warning.start?.line ?? 0} [${warning.code}] ${warning.message}`);
        }
      } catch (err) {
        hasError = true;
        console.error(`Svelte compile error in ${fullPath}:`, err);
      }
    }
  }
}

walk('src');
if (hasError) process.exit(1);
