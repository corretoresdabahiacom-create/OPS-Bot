// Embute .github/workflows/runner.yml no código do Worker (Workers não leem arquivos).
import { readFileSync, writeFileSync } from 'node:fs';
const yml = readFileSync('.github/workflows/runner.yml', 'utf8');
writeFileSync('apps/api/src/runner-yml.ts', `// GERADO por scripts/gen-runner.mjs — não edite. Fonte: .github/workflows/runner.yml\nexport const RUNNER_SOURCE = ${JSON.stringify(yml)};\n`);
