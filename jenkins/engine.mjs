// The installer and job generator must agree on the exact engine (including
// benchmarks and agent adapters) before a build can make a billable request.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function engineRevision(destination) {
  const root = resolve(import.meta.dirname, '..');
  const digest = createHash('sha256');
  const files = [
    'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.server.json', 'vite.config.ts',
    'web/index.html', 'scripts/smoke-harnesses.mjs', 'scripts/mini-benchmark.py', 'scripts/setup-mini.sh',
    'data/shared_detector.bin', ...readdirSync(resolve(root, 'data')).filter(f => f.endsWith('.json')).map(f => 'data/' + f),
    ...['src', 'web/src'].flatMap(dir => readdirSync(resolve(root, dir), { recursive: true })
      .filter(f => /\.(?:ts|tsx|js|css)$/.test(f)).map(f => dir + '/' + f.replaceAll('\\', '/'))),
  ];
  for (const file of files.sort()) {
    const bytes = readFileSync(resolve(root, file));
    digest.update(file + '\0' + bytes.length + '\0').update(bytes);
    if (destination) {
      const name = resolve(destination, file);
      mkdirSync(dirname(name), { recursive: true });
      writeFileSync(name, bytes);
    }
  }
  return digest.digest('hex');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(engineRevision(process.argv[2]));
}
