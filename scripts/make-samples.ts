// Generates the bundled sample workbooks in public/samples. Run in the dev container:
//   docker compose run --rm dev node scripts/make-samples.ts
// The output is deterministic: no clock is read, so two runs give the same bytes.
// This script is not part of the shipped app and nothing in src/ imports it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// Node needs the .ts extension at run time, which tsconfig.json allows (allowImportingTsExtensions,
// valid because noEmit is on).
import { WORKBOOKS } from './samples/fixtures.ts';
import { buildWorkbook } from './samples/package.ts';

const outputDir = fileURLToPath(new URL('../public/samples/', import.meta.url));
mkdirSync(outputDir, { recursive: true });

for (const fixture of WORKBOOKS) {
  const bytes = buildWorkbook(fixture);
  writeFileSync(`${outputDir}${fixture.fileName}`, bytes);
  process.stdout.write(`wrote public/samples/${fixture.fileName} (${bytes.length} bytes)\n`);
}
