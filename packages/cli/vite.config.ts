import { libConfig } from '../vite.lib';

export default libConfig({
  root: __dirname,
  entries: {
    index: 'src/index.ts',
    cli: 'src/cli.ts',
    export: 'src/export.ts',
    agents: 'src/agents.ts',
    fidelity: 'src/fidelity.ts',
    'import-midi': 'src/import-midi.ts',
  },
  external: ['fs', 'path', 'url', '@play.yaml/node-audio', '@play.yaml/core', 'easymidi', 'opensheetmusicdisplay', 'jsdom', 'pdfkit', 'svg-to-pdfkit'],
  executables: ['cli', 'export', 'agents', 'fidelity', 'import-midi'],
});
