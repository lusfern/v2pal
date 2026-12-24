import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

import {
  formatIosLocalUploadSetupHelp,
  resolveIosLocalUploadConfig,
  uploadIosIpaLocally,
} from './submit-ios-local.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

const USAGE = `
V2Pal 本地一键发版脚本

用法:
  pnpm run release -- <patch|minor|major|X.Y.Z> [选项]
  pnpm run release -- --bump-build-only [选项]

常用示例:
  pnpm run release -- minor --dry-run          预览版本号、Release Notes 与执行计划
  pnpm run release -- minor                    完整发版（校验 -> 改版本 -> 本地打 3 包 -> commit/tag/push -> 全渠道上传）
  pnpm run release -- patch --no-upload        仅本地出包 + commit/tag/push，不自动上传
  pnpm run release -- 1.12.0 --skip-ios        跳过 iOS 构建与上传
  pnpm run release -- 1.12.0 --no-build --skip-checks --skip-git
                                               复用 releases/v1.12.0/ 已有产物重新上传
  pnpm run release -- --bump-build-only        保持 version 不变，仅递增构建号重打

选项:
  --bump-build-only        保持 app version 不变，仅递增 iOS buildNumber / Android versionCode
  --dry-run                仅预览计划与 Release Notes，不改文件、不构建、不提交、不上传
  -y, --yes                跳过交互确认，直接执行
  --allow-dirty            允许 Git 工作区有未提交修改（默认拒绝）
  --skip-checks            跳过 lint:src / expo lint / typecheck / test / cloudkit 校验
  --skip-cloudkit          仅跳过 CloudKit Production Schema 校验
  --no-build               跳过全部本地构建
  --skip-ios               跳过 iOS IPA 构建与上传
  --skip-android-aab       跳过 Google Play AAB 构建与上传
  --skip-android-apk       跳过 GitHub 直装 APK 构建
  --skip-git               跳过 git commit / tag / ota 分支 / push
  --no-push                创建本地 commit、tag 与 ota 分支，但不 push 到远端
  --no-upload              跳过全部渠道上传（GitHub Release / App Store / Google Play）
  --skip-github            跳过 GitHub Release 创建与上传
  --skip-submit-ios        跳过 App Store Connect / TestFlight 上传
  --skip-submit-android    跳过 Google Play 上传
  --ios-build <number>     手动指定 iOS buildNumber
  --android-code <number>  手动指定 Android versionCode
  --notes-file <path>      使用自定义 Release Notes 文件替代自动生成
  -h, --help               显示帮助信息
`.trim();

export function parseArgs(argv) {
  const options = {
    versionInput: null,
    bumpBuildOnly: false,
    dryRun: false,
    yes: false,
    allowDirty: false,
    skipChecks: false,
    skipCloudkit: false,
    noBuild: false,
    skipIos: false,
    skipAndroidAab: false,
    skipAndroidApk: false,
    skipGit: false,
    noPush: false,
    noUpload: false,
    skipGithub: false,
    skipSubmitIos: false,
    skipSubmitAndroid: false,
    iosBuild: null,
    androidCode: null,
    notesFile: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') continue;

    switch (arg) {
      case '-h':
      case '--help':
        options.help = true;
        break;
      case '--bump-build-only':
        options.bumpBuildOnly = true;
        break;
      case '--dry-run':
        options.dryRun = true;
        break;
      case '-y':
      case '--yes':
        options.yes = true;
        break;
      case '--allow-dirty':
        options.allowDirty = true;
        break;
      case '--skip-checks':
        options.skipChecks = true;
        break;
      case '--skip-cloudkit':
        options.skipCloudkit = true;
        break;
      case '--no-build':
        options.noBuild = true;
        break;
      case '--skip-ios':
        options.skipIos = true;
        break;
      case '--skip-android-aab':
        options.skipAndroidAab = true;
        break;
      case '--skip-android-apk':
        options.skipAndroidApk = true;
        break;
      case '--skip-git':
        options.skipGit = true;
        break;
      case '--no-push':
        options.noPush = true;
        break;
      case '--no-upload':
        options.noUpload = true;
        break;
      case '--skip-github':
        options.skipGithub = true;
        break;
      case '--skip-submit-ios':
        options.skipSubmitIos = true;
        break;
      case '--skip-submit-android':
        options.skipSubmitAndroid = true;
        break;
      case '--ios-build': {
        const value = argv[++i];
        if (!value || !/^\d+$/.test(value)) {
          throw new Error('--ios-build 需要提供正整数，例如 --ios-build 31');
        }
        options.iosBuild = Number(value);
        break;
      }
      case '--android-code': {
        const value = argv[++i];
        if (!value || !/^\d+$/.test(value)) {
          throw new Error('--android-code 需要提供正整数，例如 --android-code 29');
        }
        options.androidCode = Number(value);
        break;
      }
      case '--notes-file': {
        const value = argv[++i];
        if (!value) {
          throw new Error('--notes-file 需要提供文件路径');
        }
        options.notesFile = value;
        break;
      }
      default:
        if (arg.startsWith('-')) {
          throw new Error(`未知参数: ${arg}`);
        }
        if (options.versionInput) {
          throw new Error(`重复指定了版本参数: ${arg}`);
        }
        options.versionInput = arg;
        break;
    }
  }

  return options;
}

export function resolveNextVersion(currentVersion, input) {
  const match = String(currentVersion).trim().match(SEMVER_RE);
  if (!match) {
    throw new Error(`当前版本号格式无效: ${currentVersion}`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);

  if (!input) {
    throw new Error('请提供版本参数：patch / minor / major / X.Y.Z，或使用 --bump-build-only');
  }

  const normalized = input.trim().replace(/^v/, '');
  if (normalized === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (normalized === 'minor') return `${major}.${minor + 1}.0`;
  if (normalized === 'major') return `${major + 1}.0.0`;

  if (!SEMVER_RE.test(normalized)) {
    throw new Error(`无效的版本号 "${input}"，请使用 patch / minor / major 或 X.Y.Z（如 1.12.0）`);
  }
  return normalized;
}

export function resolveOtaBranchName(version) {
  const match = String(version).trim().replace(/^v/, '').match(SEMVER_RE);
  if (!match) {
    throw new Error(`版本号格式无效，无法推导 OTA 分支名: ${version}`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  return patch === 0 ? `ota/v${major}.${minor}` : `ota/v${major}.${minor}.${patch}`;
}

export function computeVersionPlan({ packageJson, appJson, options }) {
  const currentPkgVersion = packageJson.version;
  const currentAppVersion = appJson?.expo?.version;
  if (currentPkgVersion !== currentAppVersion) {
    throw new Error(
      `package.json (${currentPkgVersion}) 与 app.json (${currentAppVersion}) 版本号不一致，请先对齐`,
    );
  }

  const currentIosBuild = Number(appJson?.expo?.ios?.buildNumber);
  const currentAndroidCode = Number(appJson?.expo?.android?.versionCode);
  if (!Number.isInteger(currentIosBuild) || currentIosBuild < 1) {
    throw new Error(`app.json 中 expo.ios.buildNumber 无效: ${appJson?.expo?.ios?.buildNumber}`);
  }
  if (!Number.isInteger(currentAndroidCode) || currentAndroidCode < 1) {
    throw new Error(
      `app.json 中 expo.android.versionCode 无效: ${appJson?.expo?.android?.versionCode}`,
    );
  }

  const nextVersion = options.bumpBuildOnly
    ? currentPkgVersion
    : resolveNextVersion(currentPkgVersion, options.versionInput);

  const reuseExistingVersion =
    !options.bumpBuildOnly &&
    nextVersion === currentPkgVersion &&
    options.noBuild &&
    options.skipGit;

  const shouldBumpIos = !options.skipIos && !reuseExistingVersion;
  const shouldBumpAndroid =
    (!options.skipAndroidAab || !options.skipAndroidApk) && !reuseExistingVersion;

  const nextIosBuild =
    options.iosBuild ?? (shouldBumpIos ? currentIosBuild + 1 : currentIosBuild);
  const nextAndroidCode =
    options.androidCode ?? (shouldBumpAndroid ? currentAndroidCode + 1 : currentAndroidCode);

  const versionChanged = nextVersion !== currentPkgVersion;
  const buildNumberChanged =
    nextIosBuild !== currentIosBuild || nextAndroidCode !== currentAndroidCode;

  return {
    currentVersion: currentPkgVersion,
    nextVersion,
    tagName: `v${nextVersion}`,
    otaBranch: resolveOtaBranchName(nextVersion),
    currentIosBuild,
    nextIosBuild,
    currentAndroidCode,
    nextAndroidCode,
    versionChanged,
    buildNumberChanged,
    hasManifestChanges: versionChanged || buildNumberChanged,
  };
}

export function applyVersionUpdates({ packageJsonText, appJsonText, plan }) {
  const pkg = JSON.parse(packageJsonText);
  const app = JSON.parse(appJsonText);

  pkg.version = plan.nextVersion;
  app.expo.version = plan.nextVersion;
  app.expo.ios.buildNumber = String(plan.nextIosBuild);
  app.expo.android.versionCode = plan.nextAndroidCode;

  return {
    packageJsonText: `${JSON.stringify(pkg, null, 2)}\n`,
    appJsonText: `${JSON.stringify(app, null, 2)}\n`,
  };
}

export function extractGitHubRepoUrl(remoteUrl) {
  if (!remoteUrl) return null;
  const trimmed = remoteUrl.trim();
  const httpsMatch = trimmed.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (httpsMatch) {
    return `https://github.com/${httpsMatch[1]}/${httpsMatch[2]}`;
  }
  const sshMatch = trimmed.match(/^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (sshMatch) {
    return `https://github.com/${sshMatch[1]}/${sshMatch[2]}`;
  }
  return null;
}

const RELEASE_NOISE_PATTERNS = [
  /^chore(?:\([^)]*\))?:\s*(?:release|bump)\b/i,
  /^merge\s+/i,
  /^revert\s+"/i,
];

const SECTION_CONFIG = [
  { key: 'feat', title: '新功能', types: new Set(['feat']) },
  { key: 'fix', title: '问题修复', types: new Set(['fix']) },
  { key: 'perf', title: '性能优化', types: new Set(['perf']) },
  { key: 'ui', title: '体验与重构', types: new Set(['style', 'refactor']) },
  { key: 'other', title: '其他变更', types: new Set(['chore', 'docs', 'test', 'build', 'ci']) },
];

export function parseCommitSubject(subject) {
  const clean = String(subject || '').trim();
  if (!clean) return null;
  if (RELEASE_NOISE_PATTERNS.some((re) => re.test(clean))) {
    return null;
  }

  const conventional = clean.match(/^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i);
  if (conventional) {
    return {
      type: conventional[1].toLowerCase(),
      scope: conventional[2]?.trim() || null,
      breaking: Boolean(conventional[3]),
      description: conventional[4].trim(),
    };
  }

  return {
    type: 'other',
    scope: null,
    breaking: false,
    description: clean,
  };
}

export function generateReleaseNotes({ version, previousTag, commits, repoUrl }) {
  const buckets = new Map(SECTION_CONFIG.map((s) => [s.key, []]));

  for (const commit of commits) {
    const parsed = parseCommitSubject(commit.subject);
    if (!parsed) continue;

    const section =
      SECTION_CONFIG.find((s) => s.types.has(parsed.type)) ??
      SECTION_CONFIG[SECTION_CONFIG.length - 1];

    const scopePrefix = parsed.scope ? `**${parsed.scope}**: ` : '';
    const breakingPrefix = parsed.breaking ? '[BREAKING] ' : '';
    const shortHash = commit.hash ? ` (\`${commit.hash.slice(0, 7)}\`)` : '';
    buckets.get(section.key).push(`- ${breakingPrefix}${scopePrefix}${parsed.description}${shortHash}`);
  }

  const lines = [`## V2Pal v${version}`, ''];
  let hasEntries = false;

  for (const section of SECTION_CONFIG) {
    const items = buckets.get(section.key);
    if (!items || items.length === 0) continue;
    hasEntries = true;
    lines.push(`### ${section.title}`, '', ...items, '');
  }

  if (!hasEntries) {
    lines.push('- 常规维护与构建更新', '');
  }

  if (repoUrl && previousTag) {
    lines.push(`**Full Changelog**: ${repoUrl}/compare/${previousTag}...v${version}`, '');
  }

  return `${lines.join('\n').trim()}\n`;
}

export function buildExecutionPlan({
  rootDir,
  plan,
  options,
  easJson,
  hasPlayKeyFile,
  iosUploadConfig = null,
}) {
  const releaseDir = path.join(rootDir, 'releases', plan.tagName);
  const artifacts = {
    releaseDir,
    iosIpa: path.join(releaseDir, `build-${plan.tagName}-ios.ipa`),
    androidAab: path.join(releaseDir, `build-${plan.tagName}-play.aab`),
    androidApk: path.join(releaseDir, `build-${plan.tagName}-android.apk`),
    notesFile: options.notesFile
      ? path.resolve(rootDir, options.notesFile)
      : path.join(releaseDir, 'release-notes.md'),
  };

  const buildIos = !options.noBuild && !options.skipIos;
  const buildAndroidAab = !options.noBuild && !options.skipAndroidAab;
  const buildAndroidApk = !options.noBuild && !options.skipAndroidApk;

  const uploadGithub = !options.noUpload && !options.skipGithub && !options.bumpBuildOnly;
  const uploadIos = !options.noUpload && !options.skipIos && !options.skipSubmitIos;
  const iosSubmitReady = Boolean(iosUploadConfig?.ready);
  const iosSubmitLabel = iosUploadConfig?.label || '本地 altool';

  const configuredKeyPath = easJson?.submit?.production?.android?.serviceAccountKeyPath;
  const playSubmitReady = Boolean(configuredKeyPath || hasPlayKeyFile);
  const uploadAndroid =
    !options.noUpload && !options.skipAndroidAab && !options.skipSubmitAndroid;

  return {
    artifacts,
    checks: {
      runLintAndTests: !options.skipChecks,
      runCloudkit: !options.skipChecks && !options.skipCloudkit && buildIos,
    },
    builds: {
      ios: buildIos,
      androidAab: buildAndroidAab,
      androidApk: buildAndroidApk,
    },
    git: {
      commit: !options.skipGit && plan.hasManifestChanges,
      tag: !options.skipGit && !options.bumpBuildOnly,
      otaBranch: !options.skipGit && !options.bumpBuildOnly,
      push: !options.skipGit && !options.noPush,
    },
    uploads: {
      github: uploadGithub,
      ios: uploadIos,
      iosSubmitReady,
      iosSubmitLabel,
      android: uploadAndroid,
      playSubmitReady,
    },
  };
}

function runCapture(cmd, args, cwd = ROOT_DIR) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function runInherited(cmd, args, { cwd = ROOT_DIR, env = process.env } = {}) {
  const display = [cmd, ...args].join(' ');
  console.log(`\n$ ${display}`);
  const result = spawnSync(cmd, args, {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`命令执行失败 (exit ${result.status}): ${display}`);
  }
}

function getLatestVersionTag() {
  try {
    const tags = runCapture('git', ['tag', '--list', 'v*', '--sort=-v:refname'])
      .split('\n')
      .map((t) => t.trim())
      .filter(Boolean);
    return tags[0] || null;
  } catch {
    return null;
  }
}

function tagExists(tagName) {
  try {
    const out = runCapture('git', ['tag', '--list', tagName]);
    return out.split('\n').some((line) => line.trim() === tagName);
  } catch {
    return false;
  }
}

function branchExists(branchName) {
  try {
    const out = runCapture('git', ['branch', '--list', branchName]);
    return out
      .split('\n')
      .map((line) => line.replace(/^\*?\s+/, '').trim())
      .some((line) => line === branchName);
  } catch {
    return false;
  }
}

function getCommitsSince(previousTag) {
  const range = previousTag ? `${previousTag}..HEAD` : 'HEAD';
  const raw = runCapture('git', ['log', range, '--pretty=format:%H%x1f%s']);
  if (!raw) return [];
  return raw
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, subject] = line.split('\x1f');
      return { hash, subject };
    });
}

function getCurrentBranch() {
  return runCapture('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
}

function getDirtyFiles() {
  const status = runCapture('git', ['status', '--porcelain']);
  return status ? status.split('\n').filter(Boolean) : [];
}

function getRemoteRepoUrl() {
  try {
    return extractGitHubRepoUrl(runCapture('git', ['remote', 'get-url', 'origin']));
  } catch {
    return null;
  }
}

function ensureCleanWorkspace(options) {
  if (options.allowDirty) return;
  const dirty = getDirtyFiles();
  if (dirty.length > 0) {
    throw new Error(
      `Git 工作区存在未提交修改，请先提交或暂存（或传 --allow-dirty 跳过）：\n${dirty.join('\n')}`,
    );
  }
}

function printSummary({ plan, execPlan, previousTag, branch, options }) {
  console.log('\n================ 发版计划摘要 ================');
  console.log(`分支:           ${branch}`);
  console.log(
    `应用版本:       ${plan.currentVersion} -> ${plan.nextVersion}${options.bumpBuildOnly ? ' (仅递增构建号)' : ''}`,
  );
  console.log(`iOS build:      ${plan.currentIosBuild} -> ${plan.nextIosBuild}`);
  console.log(`Android code:   ${plan.currentAndroidCode} -> ${plan.nextAndroidCode}`);
  console.log(`Git Tag:        ${execPlan.git.tag ? plan.tagName : '(跳过)'}`);
  console.log(`OTA 分支:       ${execPlan.git.otaBranch ? plan.otaBranch : '(跳过)'}`);
  console.log(`上一个 Tag:     ${previousTag || '(无)'}`);
  console.log(`产物目录:       ${path.relative(ROOT_DIR, execPlan.artifacts.releaseDir)}/`);
  console.log(
    `前置校验:       lint/typecheck/test=${execPlan.checks.runLintAndTests ? '是' : '跳过'}, CloudKit=${execPlan.checks.runCloudkit ? '是' : '跳过'}`,
  );
  console.log(
    `本地构建:       iOS IPA=${execPlan.builds.ios ? '是' : '跳过'}, Play AAB=${execPlan.builds.androidAab ? '是' : '跳过'}, APK=${execPlan.builds.androidApk ? '是' : '跳过'}`,
  );
  console.log(
    `Git 操作:       commit=${execPlan.git.commit ? '是' : '跳过'}, tag=${execPlan.git.tag ? '是' : '跳过'}, otaBranch=${execPlan.git.otaBranch ? '是' : '跳过'}, push=${execPlan.git.push ? '是' : '跳过'}`,
  );
  const iosUploadStatus = !execPlan.uploads.ios
    ? '跳过'
    : execPlan.uploads.iosSubmitReady
      ? `是 (${execPlan.uploads.iosSubmitLabel})`
      : '待配置本地凭据';
  console.log(
    `自动上传:       GitHub Release=${execPlan.uploads.github ? '是' : '跳过'}, iOS 本地上传=${iosUploadStatus}, Google Play=${execPlan.uploads.android ? (execPlan.uploads.playSubmitReady ? '是' : '待配置密钥') : '跳过'}`,
  );
  console.log('==============================================\n');
}

async function confirmProceed(message) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const answer = await rl.question(`${message} [y/N] `);
    return /^y(?:es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

function uploadToGitHubRelease({ plan, execPlan }) {
  const notesPath = execPlan.artifacts.notesFile;
  const apkPath = execPlan.artifacts.androidApk;
  const hasApk = fs.existsSync(apkPath);

  let releaseExists = false;
  try {
    runCapture('gh', ['release', 'view', plan.tagName]);
    releaseExists = true;
  } catch {
    releaseExists = false;
  }

  if (releaseExists) {
    console.log(`\nGitHub Release ${plan.tagName} 已存在，更新说明与附件...`);
    runInherited('gh', ['release', 'edit', plan.tagName, '--notes-file', notesPath]);
    if (hasApk) {
      runInherited('gh', ['release', 'upload', plan.tagName, apkPath, '--clobber']);
    }
    return;
  }

  const createArgs = [
    'release',
    'create',
    plan.tagName,
    '--title',
    `V2Pal ${plan.tagName}`,
    '--notes-file',
    notesPath,
  ];
  if (hasApk) {
    createArgs.push(apkPath);
  }
  runInherited('gh', createArgs);
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return;
  }

  const packageJsonPath = path.join(ROOT_DIR, 'package.json');
  const appJsonPath = path.join(ROOT_DIR, 'app.json');
  const easJsonPath = path.join(ROOT_DIR, 'eas.json');
  const playKeyPath = path.join(ROOT_DIR, 'google-play-service-account.json');
  const envLocalPath = path.join(ROOT_DIR, '.env.local');

  const packageJsonText = fs.readFileSync(packageJsonPath, 'utf8');
  const appJsonText = fs.readFileSync(appJsonPath, 'utf8');
  const easJson = JSON.parse(fs.readFileSync(easJsonPath, 'utf8'));
  const envLocalText = fs.existsSync(envLocalPath) ? fs.readFileSync(envLocalPath, 'utf8') : '';
  const iosUploadConfig = resolveIosLocalUploadConfig({ env: process.env, envLocalText });

  const plan = computeVersionPlan({
    packageJson: JSON.parse(packageJsonText),
    appJson: JSON.parse(appJsonText),
    options,
  });

  const execPlan = buildExecutionPlan({
    rootDir: ROOT_DIR,
    plan,
    options,
    easJson,
    hasPlayKeyFile: fs.existsSync(playKeyPath),
    iosUploadConfig,
  });

  const branch = getCurrentBranch();
  const previousTag = getLatestVersionTag();

  if (!options.dryRun) {
    ensureCleanWorkspace(options);
    if (execPlan.git.tag && tagExists(plan.tagName)) {
      throw new Error(
        `Git tag ${plan.tagName} 已存在。如需重打同版本构建，请使用 --bump-build-only 或 --skip-git。`,
      );
    }
    if (execPlan.git.otaBranch && branchExists(plan.otaBranch)) {
      throw new Error(
        `Git OTA 分支 ${plan.otaBranch} 已存在。如需重打同版本构建，请使用 --bump-build-only 或 --skip-git。`,
      );
    }
  }

  const commits = getCommitsSince(previousTag);
  const releaseNotes = options.notesFile
    ? fs.readFileSync(execPlan.artifacts.notesFile, 'utf8')
    : generateReleaseNotes({
        version: plan.nextVersion,
        previousTag,
        commits,
        repoUrl: getRemoteRepoUrl(),
      });

  printSummary({ plan, execPlan, previousTag, branch, options });
  console.log('--- Release Notes 预览 ---');
  console.log(releaseNotes.trim());
  console.log('--------------------------\n');

  if (easJson?.build?.production?.autoIncrement === true && !options.noBuild) {
    console.warn(
      '⚠️  提示：eas.json 中 build.production.autoIncrement 仍为 true，本地多次构建可能导致版本号被 EAS 额外递增。建议设为 false 并由本脚本统一管理版本号。',
    );
  }

  if (options.dryRun) {
    console.log('[dry-run] 预览完成，未修改任何文件或执行外部命令。');
    return;
  }

  if (!options.yes) {
    const ok = await confirmProceed('确认按上述计划开始发版吗？');
    if (!ok) {
      console.log('已取消发版。');
      return;
    }
  }

  // 1. 跑发版前质量校验（在改版本号前发现问题，避免污染工作区）
  if (execPlan.checks.runLintAndTests) {
    console.log('\n[1/6] 运行代码检查与全量测试...');
    runInherited('pnpm', ['run', 'lint:src']);
    runInherited('npx', ['expo', 'lint']);
    runInherited('npx', ['tsc', '--noEmit']);
    runInherited('pnpm', ['test']);
  }

  if (execPlan.checks.runCloudkit) {
    console.log('\n[1.5/6] 校验 CloudKit Production Schema...');
    runInherited('pnpm', ['run', 'check:cloudkit-schema']);
  }

  // 2. 更新版本号与写入 Release Notes
  fs.mkdirSync(execPlan.artifacts.releaseDir, { recursive: true });
  if (!options.notesFile) {
    fs.writeFileSync(execPlan.artifacts.notesFile, releaseNotes, 'utf8');
  }

  if (plan.hasManifestChanges) {
    console.log('\n[2/6] 同步更新 package.json 与 app.json 版本号...');
    const updated = applyVersionUpdates({ packageJsonText, appJsonText, plan });
    fs.writeFileSync(packageJsonPath, updated.packageJsonText, 'utf8');
    fs.writeFileSync(appJsonPath, updated.appJsonText, 'utf8');
  } else {
    console.log('\n[2/6] 版本号无变化，跳过修改 package.json / app.json。');
  }

  // 3. 本地构建
  if (execPlan.builds.ios || execPlan.builds.androidAab || execPlan.builds.androidApk) {
    console.log('\n[3/6] 开始本地构建...');
  }

  if (execPlan.builds.ios) {
    runInherited('npx', [
      'eas-cli@latest',
      'build',
      '--profile',
      'production',
      '--platform',
      'ios',
      '--local',
      '--non-interactive',
      '--output',
      execPlan.artifacts.iosIpa,
    ]);
  }

  if (execPlan.builds.androidAab) {
    runInherited('npx', [
      'eas-cli@latest',
      'build',
      '--profile',
      'production',
      '--platform',
      'android',
      '--local',
      '--non-interactive',
      '--output',
      execPlan.artifacts.androidAab,
    ]);
  }

  if (execPlan.builds.androidApk) {
    runInherited('npx', [
      'eas-cli@latest',
      'build',
      '--profile',
      'production-apk',
      '--platform',
      'android',
      '--local',
      '--non-interactive',
      '--output',
      execPlan.artifacts.androidApk,
    ]);
  }

  // 4. Git commit + tag + OTA 分支 + push（仅暂存明确的 manifest 文件）
  if (execPlan.git.commit || execPlan.git.tag || execPlan.git.otaBranch || execPlan.git.push) {
    console.log('\n[4/6] 提交版本变更并推送 Git...');
  }

  if (execPlan.git.commit) {
    runInherited('git', ['add', 'package.json', 'app.json']);
    const commitMessage = options.bumpBuildOnly
      ? `chore: bump build numbers (iOS ${plan.nextIosBuild}, Android ${plan.nextAndroidCode})`
      : `chore: release ${plan.tagName}`;
    runInherited('git', ['commit', '-m', commitMessage]);
  }

  if (execPlan.git.tag) {
    runInherited('git', ['tag', '-a', plan.tagName, '-m', `Release ${plan.tagName}`]);
  }

  if (execPlan.git.otaBranch) {
    runInherited('git', ['branch', plan.otaBranch, 'HEAD']);
  }

  if (execPlan.git.push) {
    runInherited('git', ['push', 'origin', branch]);
    if (execPlan.git.tag) {
      runInherited('git', ['push', 'origin', plan.tagName]);
    }
    if (execPlan.git.otaBranch) {
      runInherited('git', ['push', '-u', 'origin', plan.otaBranch]);
    }
  }

  // 5. 多渠道上传
  const uploadFailures = [];

  if (execPlan.uploads.github) {
    console.log('\n[5/6] 创建并上传 GitHub Release...');
    try {
      uploadToGitHubRelease({ plan, execPlan });
    } catch (error) {
      uploadFailures.push(`GitHub Release: ${error.message}`);
    }
  }

  if (execPlan.uploads.ios) {
    console.log('\n[5/6] 通过本地 altool 上传 iOS IPA 到 App Store Connect / TestFlight...');
    if (!execPlan.uploads.iosSubmitReady) {
      console.warn(
        `⚠️  跳过 iOS 本地自动上传：${iosUploadConfig.reason}\n${formatIosLocalUploadSetupHelp()}\n配置完成后可运行：pnpm run submit:ios -- ${path.relative(ROOT_DIR, execPlan.artifacts.iosIpa)}`,
      );
    } else if (!fs.existsSync(execPlan.artifacts.iosIpa)) {
      uploadFailures.push(`iOS 本地上传: 未找到产物 ${execPlan.artifacts.iosIpa}`);
    } else {
      try {
        uploadIosIpaLocally({ ipaPath: execPlan.artifacts.iosIpa, rootDir: ROOT_DIR });
      } catch (error) {
        uploadFailures.push(`iOS 本地上传: ${error.message}`);
      }
    }
  }

  if (execPlan.uploads.android) {
    console.log('\n[5/6] 上传 Android AAB 到 Google Play...');
    if (!execPlan.uploads.playSubmitReady) {
      console.warn(
        '⚠️  跳过 Google Play 自动上传：未检测到 google-play-service-account.json 且 eas.json 未配置 serviceAccountKeyPath。请参考 docs/google-play-release.md 配置后重试。',
      );
    } else if (!fs.existsSync(execPlan.artifacts.androidAab)) {
      uploadFailures.push(`Google Play Submit: 未找到产物 ${execPlan.artifacts.androidAab}`);
    } else {
      try {
        runInherited('npx', [
          'eas-cli@latest',
          'submit',
          '--platform',
          'android',
          '--profile',
          'production',
          '--path',
          execPlan.artifacts.androidAab,
          '--non-interactive',
        ]);
      } catch (error) {
        uploadFailures.push(`Google Play Submit: ${error.message}`);
      }
    }
  }

  // 6. 汇总结果
  console.log('\n[6/6] 发版流程结束');
  console.log(`产物目录: ${execPlan.artifacts.releaseDir}`);
  if (uploadFailures.length > 0) {
    console.error('\n以下上传步骤失败（本地产物与 Git 均已保留，可带 --no-build --skip-checks --skip-git 重试）：');
    for (const item of uploadFailures) {
      console.error(`  - ${item}`);
    }
    process.exitCode = 1;
  } else {
    console.log(`✅ V2Pal ${plan.tagName} 发版完成！`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((error) => {
    console.error(`\n❌ 发版失败: ${error.message}`);
    process.exit(1);
  });
}
