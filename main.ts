// WHEN THE MOUNTAIN CALLS — entrypoint penyerahan (Node 22, hanya pustaka standar).
//
// Program ini menyerahkan game ke grader make.fun: folder game/ dan
// screenshots/ di samping file ini disalin ke folder keluaran (/output di
// dalam grader, atau MAKEFUN_OUTPUT_DIR di luar grader), lalu dossier.json
// ditulis memakai buildDossier dari vendor/makefun-game.ts. Dossier itulah
// ringkasan yang dibaca juri: outline source game + screenshot.
//
// Jalankan lokal:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Mainkan lokal:
//   node serve.ts   lalu buka http://localhost:8080
//
// Determinisme: tidak ada jam dinding dan tidak ada acak di file ini.
// Dua kali jalan atas repo yang sama menulis byte yang sama persis.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(outDir, { recursive: true });
if (!existsSync(join(repoRoot, 'game', 'index.html'))) {
  // A browser-game entry without game/index.html can never pass the gate;
  // fail loudly instead of copying an empty shell and reporting success.
  console.error('main.ts: game/index.html tidak ditemukan — entry tidak lengkap');
  process.exit(1);
}
cpSync(join(repoRoot, 'game'), join(outDir, 'game'), { recursive: true });
mkdirSync(join(outDir, 'screenshots'), { recursive: true });
if (existsSync(join(repoRoot, 'screenshots'))) {
  cpSync(join(repoRoot, 'screenshots'), join(outDir, 'screenshots'), { recursive: true });
} else {
  // buildDossier will refuse an entry with no screenshots; say so plainly
  // here too, so a local run never looks like it succeeded by accident.
  console.error('main.ts: peringatan: folder screenshots/ tidak ditemukan');
}

// Batas persis dari gate bounty ini (reference/gate.json di kit):
// teks dossier 163840 byte, maksimal 4 screenshot @ 256 KiB,
// game/ maksimal 993 entri dan 48 MiB, path di bawah game/ maksimal 1000 byte.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, caps));
  console.log('dossier.json ditulis ke ' + outDir);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error('main.ts: dossier.json tidak ditulis: ' + err.message);
  process.exitCode = 1;
}
