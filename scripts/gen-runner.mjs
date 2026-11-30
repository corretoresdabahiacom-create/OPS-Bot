// Embute no Worker (que não lê arquivos): workflows do runner/navegador e a Constituição com seu hash.
import { readFileSync, writeFileSync } from 'node:fs';
const f = (n) => readFileSync(`.github/workflows/${n}.yml`, 'utf8');
writeFileSync('apps/api/src/runner-yml.ts', `// GERADO por scripts/gen-runner.mjs — não edite. Fonte: .github/workflows/{runner,browser}.yml\nexport const RUNNER_SOURCE = ${JSON.stringify(f('runner'))};\nexport const BROWSER_SOURCE = ${JSON.stringify(f('browser'))};\n`);
const text = readFileSync('docs/UNIVERSAL_OPS_CONSTITUTION.md', 'utf8');
const sha = readFileSync('docs/CONSTITUTION.sha256', 'utf8').trim().split(/\s+/)[0];
writeFileSync('apps/api/src/constitution.ts', `// GERADO por scripts/gen-runner.mjs — não edite. Fonte: docs/UNIVERSAL_OPS_CONSTITUTION.md\nexport const CONSTITUTION_TEXT = ${JSON.stringify(text)};\nexport const CONSTITUTION_SHA = ${JSON.stringify(sha)};\n`);
