import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { insertBlock, pointerBlock, RULES_PATH } from './agents-block';
import { parseFlags, run, usage } from './shared';

const HELP = `play.yaml agents: point your coding agent at the rules for writing scores

Usage:
  play-yaml-agents                 add (or refresh) the play.yaml block in ./AGENTS.md
  play-yaml-agents --file CLAUDE.md   use another file
  play-yaml-agents --print         print the rules file to stdout

Flags:
  -f, --file <file>   the file to edit (default AGENTS.md; created if missing)
      --print         write agents.md to stdout and change nothing
  -h, --help          this help

The block sits between <!-- play-yaml:start --> and <!-- play-yaml:end -->.
Run it again to update that block; nothing outside it is touched.`;

run(() => {
  const { flags } = parseFlags(process.argv.slice(2), {
    file: { names: ['--file', '-f'], value: true },
    print: { names: ['--print'] },
    help: { names: ['--help', '-h'] },
  });
  if (flags.help) usage(HELP, true);

  if (flags.print) {
    // dist/agents.js and src/agents.ts both sit one level under the package root.
    const rules = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'agents.md');
    process.stdout.write(fs.readFileSync(rules, 'utf8'));
    return;
  }

  const file = path.resolve(process.cwd(), String(flags.file ?? 'AGENTS.md'));
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const { text, action } = insertBlock(existing, pointerBlock());
  if (action !== 'unchanged') fs.writeFileSync(file, text);
  const name = path.relative(process.cwd(), file) || file;
  const said = {
    created: `created ${name} with the play.yaml block`,
    updated: `updated the play.yaml block in ${name}`,
    appended: `added the play.yaml block to the end of ${name}`,
    unchanged: `${name} already has the current play.yaml block`,
  }[action];
  console.log(`${said}\nit points your agent at ${RULES_PATH}`);
});
