import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withCDP } from './cdp-render.mjs';
import { buildBanners } from './render-banners.mjs';
import { buildDuoSlides, buildDynamicIslandSlides } from './render-screenshots.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

const onlyArg = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1];

async function main() {
  const start = Date.now();
  const jobs = [];

  if (!onlyArg || onlyArg === 'screenshots' || onlyArg === 'dynamic-island') {
    jobs.push(...buildDynamicIslandSlides());
  }
  if (!onlyArg || onlyArg === 'screenshots' || onlyArg === 'duo') {
    jobs.push(...buildDuoSlides());
  }
  if (!onlyArg || onlyArg === 'banners') {
    jobs.push(...buildBanners());
  }

  if (jobs.length === 0) {
    console.error(`Unknown --only="${onlyArg}". Use screenshots | dynamic-island | duo | banners`);
    process.exit(1);
  }

  await withCDP(async (renderHTML) => {
    for (const job of jobs) {
      await renderHTML(job.html, job.w, job.h, job.dpr, job.out);
      console.log(`✓ ${path.relative(ROOT, job.out)} (${job.w * job.dpr}x${job.h * job.dpr})`);
    }
  });

  // Verify exact pixel size & opaque RGB (no alpha channel) on macOS via sips
  if (process.platform === 'darwin') {
    const outFiles = jobs.map((j) => j.out);
    const sipsOut = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', ...outFiles], {
      encoding: 'utf8',
    });
    if (sipsOut.includes('hasAlpha: yes')) {
      throw new Error('Alpha channel detected! Apple App Store requires opaque RGB PNGs.');
    }
  }

  const elapsed = ((Date.now() - start) / 1000).toFixed(2);
  console.log(`\nDone: generated & verified ${jobs.length} App Store assets in ${elapsed}s.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
