import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export function parseEnvFile(text = '') {
  const result = {};
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;

    const key = match[1];
    let raw = match[2].trim();
    if (
      (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) ||
      (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2)
    ) {
      raw = raw.slice(1, -1).trim();
    } else {
      raw = raw.replace(/\s+#.*$/, '').trim();
    }

    if (raw) {
      result[key] = raw;
    }
  }
  return result;
}

export function readMergedEnv({ env = process.env, envLocalText = '' } = {}) {
  const fromFile = parseEnvFile(envLocalText);
  const merged = { ...fromFile };
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' && value.trim()) {
      merged[key] = value.trim();
    }
  }
  return merged;
}

function expandHome(filePath, homeDir = os.homedir()) {
  if (!filePath) return filePath;
  if (filePath === '~') return homeDir;
  if (filePath.startsWith('~/')) {
    return path.join(homeDir, filePath.slice(2));
  }
  return filePath;
}

export function resolveIosLocalUploadConfig({
  env = process.env,
  envLocalText = '',
  homeDir = os.homedir(),
  fileExists = (p) => fs.existsSync(p),
} = {}) {
  const values = readMergedEnv({ env, envLocalText });

  const apiKeyId = values.ASC_API_KEY_ID || '';
  const apiIssuerId = values.ASC_API_ISSUER_ID || '';
  const apiKeyPathRaw = values.ASC_API_KEY_PATH || '';

  if (apiKeyId && apiIssuerId) {
    const extraEnv = {};
    let keyFilePath = '';

    if (apiKeyPathRaw) {
      const resolvedPath = path.resolve(expandHome(apiKeyPathRaw, homeDir));
      if (!fileExists(resolvedPath)) {
        return {
          ready: false,
          mode: 'invalid',
          reason: `ASC_API_KEY_PATH 指向的密钥文件不存在: ${resolvedPath}`,
        };
      }
      keyFilePath = resolvedPath;
      extraEnv.API_PRIVATE_KEYS_DIR = path.dirname(resolvedPath);
    } else {
      const defaultKeyPath = path.join(
        homeDir,
        '.appstoreconnect',
        'private_keys',
        `AuthKey_${apiKeyId}.p8`,
      );
      if (fileExists(defaultKeyPath)) {
        keyFilePath = defaultKeyPath;
      }
    }

    return {
      ready: true,
      mode: 'apiKey',
      label: '本地 altool (API Key)',
      apiKeyId,
      apiIssuerId,
      keyFilePath,
      extraEnv,
    };
  }

  const appleId = values.APPLE_ID || '';
  const appSpecificPassword = values.APPLE_APP_SPECIFIC_PASSWORD || '';
  if (appleId && appSpecificPassword) {
    return {
      ready: true,
      mode: 'appleId',
      label: '本地 altool (Apple ID)',
      appleId,
      appSpecificPassword,
      extraEnv: {},
    };
  }

  return {
    ready: false,
    mode: 'missing',
    reason:
      '未检测到本地 iOS 上传凭据（请在 .env.local 配置 ASC_API_KEY_ID + ASC_API_ISSUER_ID，或配置 APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD）',
  };
}

export function buildAltoolUploadCommand({ ipaPath, config }) {
  if (!config?.ready) {
    throw new Error(config?.reason || '未配置本地 iOS 上传凭据');
  }

  const baseArgs = ['altool', '--upload-app', '--type', 'ios', '--file', ipaPath];

  if (config.mode === 'apiKey') {
    return {
      cmd: 'xcrun',
      args: [...baseArgs, '--apiKey', config.apiKeyId, '--apiIssuer', config.apiIssuerId],
      env: { ...process.env, ...config.extraEnv },
      display: `xcrun altool --upload-app --type ios --file ${ipaPath} --apiKey *** --apiIssuer ***`,
    };
  }

  return {
    cmd: 'xcrun',
    args: [...baseArgs, '-u', config.appleId, '-p', config.appSpecificPassword],
    env: { ...process.env, ...config.extraEnv },
    display: `xcrun altool --upload-app --type ios --file ${ipaPath} -u *** -p ***`,
  };
}

export function formatIosLocalUploadSetupHelp() {
  return [
    '本地 iOS 上传（xcrun altool）配置方式（均不会提交到 Git）：',
    '  方式 1（推荐，App Store Connect API Key，免二次验证）：',
    '    1. 在 App Store Connect -> 用户和访问 -> 集成 -> App Store Connect API 生成密钥（权限选 App 管理），下载 AuthKey_<KEY_ID>.p8',
    '    2. 将 .p8 文件放到 ~/.appstoreconnect/private_keys/AuthKey_<KEY_ID>.p8（或在 .env.local 中通过 ASC_API_KEY_PATH 指定路径）',
    '    3. 在 .env.local 中添加：',
    '       ASC_API_KEY_ID=<你的 Key ID>',
    '       ASC_API_ISSUER_ID=<你的 Issuer ID>',
    '  方式 2（Apple ID + App 专用密码）：',
    '    1. 在 account.apple.com 生成 App 专用密码（可存入 macOS 钥匙串）',
    '    2. 在 .env.local 中添加：',
    '       APPLE_ID=<你的 Apple ID 邮箱>',
    '       APPLE_APP_SPECIFIC_PASSWORD=<App 专用密码 或 @keychain:AC_PASSWORD>',
  ].join('\n');
}

export function uploadIosIpaLocally({
  ipaPath,
  rootDir = ROOT_DIR,
  env = process.env,
  homeDir = os.homedir(),
} = {}) {
  const resolvedIpa = path.resolve(rootDir, ipaPath);
  if (!fs.existsSync(resolvedIpa)) {
    throw new Error(`未找到 iOS 安装包: ${resolvedIpa}`);
  }

  const envLocalPath = path.join(rootDir, '.env.local');
  const envLocalText = fs.existsSync(envLocalPath) ? fs.readFileSync(envLocalPath, 'utf8') : '';
  const config = resolveIosLocalUploadConfig({ env, envLocalText, homeDir });
  if (!config.ready) {
    throw new Error(`${config.reason}\n\n${formatIosLocalUploadSetupHelp()}`);
  }

  const command = buildAltoolUploadCommand({ ipaPath: resolvedIpa, config });
  console.log(`\n$ ${command.display}`);
  const result = spawnSync(command.cmd, command.args, {
    cwd: rootDir,
    env: command.env,
    stdio: 'inherit',
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`本地 iOS 上传失败 (exit ${result.status})`);
  }
}

function findLatestIpa(rootDir) {
  const pkgPath = path.join(rootDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg?.version) {
      const candidate = path.join(
        rootDir,
        'releases',
        `v${pkg.version}`,
        `build-v${pkg.version}-ios.ipa`,
      );
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

export function main(argv = process.argv.slice(2)) {
  const args = argv.filter((arg) => arg !== '--');
  if (args.includes('-h') || args.includes('--help')) {
    console.log(
      [
        '用法: pnpm run submit:ios -- [ipa路径]',
        '未传路径时默认读取 releases/v<package.json version>/build-v<version>-ios.ipa',
        '',
        formatIosLocalUploadSetupHelp(),
      ].join('\n'),
    );
    return;
  }

  const ipaPath = args[0] || findLatestIpa(ROOT_DIR);
  if (!ipaPath) {
    throw new Error(
      '请提供 .ipa 文件路径，例如: pnpm run submit:ios -- releases/v1.12.0/build-v1.12.0-ios.ipa',
    );
  }

  uploadIosIpaLocally({ ipaPath, rootDir: ROOT_DIR });
  console.log('\n✅ iOS IPA 已通过本地 altool 成功上传至 App Store Connect！');
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);

if (isDirectRun) {
  try {
    main();
  } catch (error) {
    console.error(`\n❌ ${error.message}`);
    process.exit(1);
  }
}
