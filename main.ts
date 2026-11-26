// Launch Radar entrypoint (token-radar-01, Node 22, standard library only).
//
//   node main.ts [--input <snapshot.json | dir>] [--output <dir>]
//
// Reads the snapshot, builds the board with lib/model.ts, refuses to
// write anything if the board fails its own gate-shape check, then
// writes board.json and data.js, copies dashboard/ and screenshots/
// beside them, and finishes with dossier.json from the vendor library.
// Deterministic: the same snapshot yields byte-identical outputs.

import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildBoard, dataScript, type Snapshot } from './lib/model.ts';
import { buildDossier, PLAIN_NAME } from './vendor/makefun-board.ts';

const ROOT = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv: string[]): { input: string; output: string } {
  let input = '/input';
  let output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input' && argv[i + 1] !== undefined) input = argv[++i];
    else if (argv[i] === '--output' && argv[i + 1] !== undefined) output = argv[++i];
  }
  return { input, output };
}

function snapshotPath(input: string): string {
  return statSync(input).isDirectory() ? join(input, 'snapshot.json') : input;
}

/** Copy a flat directory, skipping dotfiles and refusing any name that is not plain. */
function copyPlainDir(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    if (!PLAIN_NAME.test(entry.name)) throw new Error(`refusing non-plain name ${entry.name} in ${from}`);
    const src = join(from, entry.name);
    const dst = join(to, entry.name);
    if (entry.isDirectory()) copyPlainDir(src, dst);
    else if (entry.isFile()) copyFileSync(src, dst);
    else throw new Error(`refusing non-file entry ${entry.name} in ${from}`);
  }
}

function main(): void {
  const { input, output } = parseArgs(process.argv.slice(2));
  const snapshot = JSON.parse(readFileSync(snapshotPath(input), 'utf8')) as Snapshot;

  const radar = buildBoard(snapshot);
  const issue = boardIssue(radar, snapshot);
  if (issue !== null) {
    console.error(`Launch Radar: board is unfit, nothing written: ${issue}`);
    process.exit(1);
  }

  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'board.json'), `${JSON.stringify({ rows: radar.rows })}\n`);
  writeFileSync(join(output, 'data.js'), dataScript(radar));

  copyPlainDir(join(ROOT, 'dashboard'), join(output, 'dashboard'));
  copyPlainDir(join(ROOT, 'screenshots'), join(output, 'screenshots'));

  const shots = readdirSync(join(output, 'screenshots')).filter((n) => !n.startsWith('.'));
  if (shots.length < 3 || shots.length > 4) {
    console.error(`Launch Radar: expected 3–4 screenshots, found ${shots.length}; dossier not written`);
    process.exit(1);
  }

  const dossier = buildDossier(output, {
    text_max_bytes: 65536,
    screenshots: { max: 4, max_bytes: 524288 },
    dashboard: { max_files: 400, max_bytes: 4194304 },
  });
  writeFileSync(join(output, 'dossier.json'), dossier);

  const covered = radar.rows.filter((r) => r.on_watchlist).length;
  console.log(
    `Launch Radar ${radar.meta.model_version}: ${radar.rows.length} candidates ranked, watchlist ${covered}/${radar.meta.watchlist}, ` +
      `dossier ${dossier.length} bytes -> ${output}`,
  );
}

main();
