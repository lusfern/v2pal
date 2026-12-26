#!/usr/bin/env node

import { createHash } from 'node:crypto';
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const FINGERPRINT_FILENAME = '.v2pal-native-fingerprint';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.gradle',
  'build',
  'Pods',
  'DerivedData',
  '.DS_Store',
]);

function walkFiles(dirPath, rootDir, out) {
  if (!existsSync(dirPath)) return;
  const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.DS_Store')) continue;
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, rootDir, out);
    } else if (entry.isFile()) {
      out.push(relative(rootDir, fullPath).replaceAll('\\', '/'));
    }
  }
}

/**
 * Compute a deterministic SHA-256 hash of all inputs that affect CNG native prebuild
 * for the given platform ('ios' | 'android').
 */
export function computeNativeFingerprint(projectRoot, platform) {
  const hash = createHash('sha256');
  hash.update(`platform:${platform}\n`);

  const singleFiles = ['app.json'];
  if (platform === 'android') {
    singleFiles.push('google-services.json');
  }

  for (const rel of singleFiles) {
    const abs = join(projectRoot, rel);
    if (existsSync(abs) && statSync(abs).isFile()) {
      hash.update(`file:${rel}\n`);
      hash.update(readFileSync(abs));
      hash.update('\n');
    }
  }

  // Only hash dependency sections of package.json so script/version-unrelated edits stay fast.
  const pkgPath = join(projectRoot, 'package.json');
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    hash.update('pkg:deps\n');
    hash.update(
      JSON.stringify({
        version: pkg.version ?? null,
        dependencies: pkg.dependencies ?? {},
        pnpmOverrides: pkg.pnpm?.overrides ?? null,
      }),
    );
    hash.update('\n');
  }

  const dirs = ['plugins', 'modules', 'patches', 'assets/app-icons'];
  const collected = [];
  for (const dir of dirs) {
    walkFiles(join(projectRoot, dir), projectRoot, collected);
  }
  collected.sort();

  for (const rel of collected) {
    // Skip the opposite platform's native module source files to avoid unnecessary cleanups.
    if (platform === 'ios' && /^modules\/[^/]+\/android\//.test(rel)) continue;
    if (platform === 'android' && /^modules\/[^/]+\/ios\//.test(rel)) continue;
    const abs = join(projectRoot, rel);
    hash.update(`file:${rel}\n`);
    hash.update(readFileSync(abs));
    hash.update('\n');
  }

  return hash.digest('hex');
}

/**
 * Remove `<projectRoot>/<platform>` if it exists and its recorded native fingerprint is missing,
 * stale, or `forceClean` is true.
 */
export function ensureFreshNativeDir(projectRoot, platform, { forceClean = false } = {}) {
  const nativeDir = join(projectRoot, platform);
  const currentFingerprint = computeNativeFingerprint(projectRoot, platform);

  if (!existsSync(nativeDir)) {
    return { cleaned: false, reason: 'missing', fingerprint: currentFingerprint };
  }

  if (forceClean) {
    rmSync(nativeDir, { recursive: true, force: true });
    return { cleaned: true, reason: 'forced', fingerprint: currentFingerprint };
  }

  const stampPath = join(nativeDir, FINGERPRINT_FILENAME);
  const storedFingerprint = existsSync(stampPath) ? readFileSync(stampPath, 'utf8').trim() : null;

  if (storedFingerprint === currentFingerprint) {
    return { cleaned: false, reason: 'up-to-date', fingerprint: currentFingerprint };
  }

  rmSync(nativeDir, { recursive: true, force: true });
  return {
    cleaned: true,
    reason: storedFingerprint ? 'stale' : 'unstamped',
    fingerprint: currentFingerprint,
  };
}

export function writeNativeFingerprint(projectRoot, platform, fingerprint) {
  const nativeDir = join(projectRoot, platform);
  if (!existsSync(nativeDir)) return false;
  writeFileSync(join(nativeDir, FINGERPRINT_FILENAME), `${fingerprint}\n`, 'utf8');
  return true;
}

function main() {
  const args = process.argv.slice(2);
  const platform = args[0];
  if (platform !== 'ios' && platform !== 'android') {
    console.error('Usage: node ./scripts/run-native.mjs <ios|android> [--clean] [expo run args...]');
    process.exit(1);
  }

  const passthroughArgs = [];
  let forceClean = false;
  for (const arg of args.slice(1)) {
    if (arg === '--clean') {
      forceClean = true;
    } else {
      passthroughArgs.push(arg);
    }
  }

  const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const result = ensureFreshNativeDir(projectRoot, platform, { forceClean });

  if (result.cleaned) {
    console.log(
      `[run-native] Removed ${platform}/ (${result.reason}); Expo will run a fresh prebuild.`,
    );
  }

  const expoBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const child = spawnSync(expoBin, ['expo', `run:${platform}`, ...passthroughArgs], {
    cwd: projectRoot,
    stdio: 'inherit',
  });

  if (child.status === 0) {
    writeNativeFingerprint(projectRoot, platform, result.fingerprint);
  }

  process.exit(child.status ?? 1);
}

const isMainModule =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  main();
}
