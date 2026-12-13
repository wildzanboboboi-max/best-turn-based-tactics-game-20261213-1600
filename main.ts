// Ashen Banner entry hand-in (Node 22, standard library only).
// The game is the static site under game/ — open game/index.html in a desktop
// browser (or run `node serve.ts`) and it plays offline: five units on a
// terrain grid, initiative turn order, move/range highlights, combat
// forecasts, counterattacks and an enemy force to defeat. This program
// copies game/ and screenshots/ into the output directory and writes
// dossier.json there with the vendored make.fun library.
// Local check: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// The dossier is deterministic: two runs over the same tree write identical bytes.
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
if (!existsSync(join(here, 'game', 'index.html'))) {
  console.error('Ashen Banner: game/index.html is missing beside main.ts; nothing to hand in');
  process.exit(1);
}
mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
} else {
  console.error('Ashen Banner: warning, no screenshots/ beside main.ts; the dossier will carry none');
}
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};
try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), dossier);
  const parsed = JSON.parse(Buffer.from(dossier).toString('utf8')) as { text?: string; images?: unknown[] };
  console.log(`Ashen Banner: dossier.json written (${Buffer.byteLength(parsed.text ?? '', 'utf8')} text bytes, ${(parsed.images ?? []).length} screenshots) — ready to hand in`);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`Ashen Banner: dossier refused (${err.limit ?? 'input'}): ${err.message}`);
    process.exitCode = 1;
  } else throw err;
}
