import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function uniqueSorted(values) {
  return [...new Set(values)].sort();
}

export function extractExpectedSchema({ appJsonText, swiftText }) {
  const appConfig = JSON.parse(appJsonText);
  const identifiers =
    appConfig?.expo?.ios?.entitlements?.['com.apple.developer.icloud-container-identifiers'];
  const containerId = Array.isArray(identifiers) ? identifiers[0] : '';
  if (!containerId || typeof containerId !== 'string') {
    throw new Error('app.json 中缺少 ios.entitlements.com.apple.developer.icloud-container-identifiers');
  }

  const swiftContainers = [...swiftText.matchAll(/CKContainer\(\s*identifier:\s*"([^"]+)"\s*\)/g)].map(
    (m) => m[1],
  );
  if (swiftContainers.length === 0) {
    throw new Error('V2PalCloudModule.swift 中未找到 CKContainer(identifier:)');
  }
  const mismatched = swiftContainers.find((id) => id !== containerId);
  if (mismatched) {
    throw new Error(
      `iCloud 容器 ID 不一致：app.json 为 ${containerId}，Swift 代码为 ${mismatched}`,
    );
  }

  const recordTypes = uniqueSorted(
    [...swiftText.matchAll(/recordType:\s*"([^"]+)"/g)].map((m) => m[1]),
  );
  if (recordTypes.length === 0) {
    throw new Error('V2PalCloudModule.swift 中未找到任何 CKRecord recordType');
  }

  const plainFields = uniqueSorted([
    ...[...swiftText.matchAll(/next\["([^"]+)"\]\s*=/g)].map((m) => m[1]),
    ...[...swiftText.matchAll(/record\?\["([^"]+)"\]/g)].map((m) => m[1]),
  ]);

  const protectedLists = [...swiftText.matchAll(/protectedKeys\s*=\s*\[([^\]]+)\]/g)];
  const protectedFields = protectedLists.flatMap((match) =>
    [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]),
  );
  const directEncryptedFields = [
    ...swiftText.matchAll(/\.encryptedValues\["([^"]+)"\]/g),
  ].map((m) => m[1]);
  const encryptedFields = uniqueSorted([...protectedFields, ...directEncryptedFields]);

  if (plainFields.length === 0 && encryptedFields.length === 0) {
    throw new Error('V2PalCloudModule.swift 中未解析到任何 CloudKit 字段');
  }

  return { containerId, recordTypes, plainFields, encryptedFields };
}

export function parseCkdbSchema(schemaText) {
  const cleaned = schemaText
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '');

  const parsed = new Map();
  const recordPattern = /RECORD\s+TYPE\s+(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))\s*\(([\s\S]*?)\)\s*;/g;

  for (const match of cleaned.matchAll(recordPattern)) {
    const recordType = match[1] || match[2];
    const body = match[3];
    const fields = new Map();

    for (const rawEntry of body.split(',')) {
      const entry = rawEntry.trim();
      if (!entry || /^GRANT\b/i.test(entry)) continue;

      const fieldMatch = entry.match(/^(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))\s+(.+)$/s);
      if (!fieldMatch) continue;

      const name = fieldMatch[1] || fieldMatch[2];
      if (name.startsWith('___')) continue;

      const type = fieldMatch[3].replace(/\s+/g, ' ').trim();
      fields.set(name, {
        type,
        encrypted: /\bENCRYPTED\b/i.test(type),
      });
    }

    parsed.set(recordType, fields);
  }

  return parsed;
}

export function validateSchema(expected, parsedSchema) {
  const errors = [];

  for (const recordType of expected.recordTypes) {
    if (!parsedSchema.has(recordType)) {
      errors.push(`Production 缺少 Record Type: ${recordType}`);
      continue;
    }

    const fields = parsedSchema.get(recordType);

    for (const field of expected.plainFields) {
      if (!fields.has(field)) {
        errors.push(`Production 的 ${recordType} 缺少字段: ${field}`);
      } else if (fields.get(field).encrypted) {
        errors.push(
          `Production 的 ${recordType} 字段 ${field} 类型不匹配（代码按普通字段写入，Schema 为加密字段）`,
        );
      }
    }

    for (const field of expected.encryptedFields) {
      if (!fields.has(field)) {
        errors.push(`Production 的 ${recordType} 缺少加密字段: ${field}`);
      } else if (!fields.get(field).encrypted) {
        errors.push(
          `Production 的 ${recordType} 字段 ${field} 不是加密字段（期望 ENCRYPTED）`,
        );
      }
    }
  }

  return errors;
}

export function readTeamId({ env = process.env, envLocalText = '' } = {}) {
  const fromEnv = env.APPLE_TEAM_ID?.trim();
  if (fromEnv) return fromEnv;

  for (const line of envLocalText.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?APPLE_TEAM_ID\s*=\s*(.+?)\s*$/);
    if (!match) continue;

    let raw = match[1].trim();
    if (
      (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) ||
      (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2)
    ) {
      raw = raw.slice(1, -1).trim();
    } else {
      raw = raw.replace(/\s+#.*$/, '').trim();
    }

    if (raw) return raw;
  }

  return '';
}

export function main() {
  if (process.env.SKIP_CLOUDKIT_SCHEMA_CHECK === '1') {
    console.log('已跳过 CloudKit Production Schema 检查 (SKIP_CLOUDKIT_SCHEMA_CHECK=1)');
    return;
  }

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const appJsonText = fs.readFileSync(path.join(rootDir, 'app.json'), 'utf8');
  const swiftText = fs.readFileSync(
    path.join(rootDir, 'modules/v2pal-cloud/ios/V2PalCloudModule.swift'),
    'utf8',
  );
  const expected = extractExpectedSchema({ appJsonText, swiftText });

  const envLocalPath = path.join(rootDir, '.env.local');
  const envLocalText = fs.existsSync(envLocalPath) ? fs.readFileSync(envLocalPath, 'utf8') : '';
  const teamId = readTeamId({ env: process.env, envLocalText });

  if (!teamId) {
    console.error(
      [
        '错误：未找到 APPLE_TEAM_ID，无法校验 CloudKit Production Schema。',
        '请按以下方式配置（均不会提交到 Git）：',
        '1. 在 .env.local（已被 .gitignore 忽略）中添加：APPLE_TEAM_ID=<你的 Apple Team ID>',
        '2. 在 CloudKit Console 生成 Management Token，并在终端运行一次存入 macOS 钥匙串：',
        '   xcrun cktool save-token --type management',
        '如果是开源 Fork 本地自行构建、暂不需要校验 Production Schema，可设置：',
        '   SKIP_CLOUDKIT_SCHEMA_CHECK=1',
      ].join('\n'),
    );
    process.exitCode = 1;
    return;
  }

  let schemaOutput = '';
  try {
    schemaOutput = execFileSync(
      'xcrun',
      [
        'cktool',
        'export-schema',
        '--team-id',
        teamId,
        '--container-id',
        expected.containerId,
        '--environment',
        'production',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (error) {
    const rawStderr = error?.stderr;
    const stderr =
      typeof rawStderr === 'string'
        ? rawStderr.trim()
        : rawStderr instanceof Uint8Array
          ? new TextDecoder().decode(rawStderr).trim()
          : '';
    const isAuthFailure = /token|unauthorized|401|authentication|save-token/i.test(stderr);
    if (isAuthFailure) {
      console.error(
        [
          '错误：CloudKit Management Token 缺失或已失效，无法读取 Production Schema。',
          '请在 CloudKit Console 重新生成 Management Token，并在终端运行一次（存入 macOS 钥匙串）：',
          '  xcrun cktool save-token --type management',
        ].join('\n'),
      );
    } else {
      console.error(
        [
          '错误：调用 xcrun cktool export-schema 失败，未能验证 Production Schema。',
          stderr ? `详细信息：${stderr}` : '',
          '如确认无需校验（例如开源 Fork 自行打包），可设置 SKIP_CLOUDKIT_SCHEMA_CHECK=1 跳过。',
        ]
          .filter(Boolean)
          .join('\n'),
      );
    }
    process.exitCode = 1;
    return;
  }

  const parsedSchema = parseCkdbSchema(schemaOutput);
  const errors = validateSchema(expected, parsedSchema);

  if (errors.length > 0) {
    console.error(
      [
        `CloudKit Production Schema 校验失败（容器：${expected.containerId}）：`,
        ...errors.map((err) => `  - ${err}`),
        '',
        '请按以下步骤修复后再打包：',
        '  1. 在开发版中开启全部 iCloud 同步开关（包含自定义 Imgur Client-ID 与 API Token）并成功同步一次，或在控制台 Development 环境手动补齐字段；',
        '  2. 打开 CloudKit Console -> Schema，点击 Deploy Schema Changes 将变更部署到 Production；',
        '  3. 重新运行 pnpm run check:cloudkit-schema 确认通过。',
      ].join('\n'),
    );
    process.exitCode = 1;
    return;
  }

  console.log(
    [
      `CloudKit Production Schema 校验通过（容器：${expected.containerId}）`,
      `  Record Types: ${expected.recordTypes.join(', ')}`,
      `  Plain Fields: ${expected.plainFields.join(', ') || '(无)'}`,
      `  Encrypted Fields: ${expected.encryptedFields.join(', ') || '(无)'}`,
    ].join('\n'),
  );
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);

if (isDirectRun) {
  main();
}
