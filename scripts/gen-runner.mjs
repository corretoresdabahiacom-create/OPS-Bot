// Embute os workflows do runner e do navegador no código do Worker (Workers não leem arquivos).
import { readFileSync, writeFileSync } from 'node:fs';
const f = (n) => readFileSync(`.github/workflows/${n}.yml`, 'utf8');
writeFileSync('apps/api/src/runner-yml.ts', `// GERADO por scripts/gen-runner.mjs — não edite. Fonte: .github/workflows/{runner,browser}.yml\nexport const RUNNER_SOURCE = ${JSON.stringify(f('runner'))};\nexport const BROWSER_SOURCE = ${JSON.stringify(f('browser'))};\n`);
