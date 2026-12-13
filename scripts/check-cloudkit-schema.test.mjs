import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  extractExpectedSchema,
  parseCkdbSchema,
  readTeamId,
  validateSchema,
} from './check-cloudkit-schema.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('extractExpectedSchema 解析当前 app.json 与 V2PalCloudModule.swift', () => {
  const appJsonText = fs.readFileSync(path.join(rootDir, 'app.json'), 'utf8');
  const swiftText = fs.readFileSync(
    path.join(rootDir, 'modules/v2pal-cloud/ios/V2PalCloudModule.swift'),
    'utf8',
  );

  const expected = extractExpectedSchema({ appJsonText, swiftText });
  assert.deepEqual(expected, {
    containerId: 'iCloud.com.lusitong.v2pal',
    recordTypes: ['V2PalSettings'],
    plainFields: ['payload'],
    encryptedFields: ['apiTokens', 'imgurID'],
  });
});

test('extractExpectedSchema 在容器 ID 不一致时抛出异常', () => {
  const appJsonText = JSON.stringify({
    expo: {
      ios: {
        entitlements: {
          'com.apple.developer.icloud-container-identifiers': ['iCloud.com.example.app'],
        },
      },
    },
  });
  const swiftText = `
    let container = CKContainer(identifier: "iCloud.com.other.app")
    let next = CKRecord(recordType: "V2PalSettings", recordID: id)
    next["payload"] = payload as CKRecordValue
  `;

  assert.throws(
    () => extractExpectedSchema({ appJsonText, swiftText }),
    /iCloud 容器 ID 不一致/,
  );
});

test('parseCkdbSchema 正确解析注释、系统字段、GRANT 与加密字段', () => {
  const ckdb = `
    -- Header comment
    DEFINE SCHEMA

        /* Block comment */
        RECORD TYPE Users (
            "___createTime" TIMESTAMP,
            GRANT WRITE TO "_creator"
        );

        RECORD TYPE V2PalSettings (
            "___createTime" TIMESTAMP,
            "___createdBy"  REFERENCE,
            "___etag"       STRING,
            apiTokens       ENCRYPTED BYTES,
            imgurID         ENCRYPTED STRING,
            payload         STRING QUERYABLE,
            GRANT CREATE TO "_icloud",
            GRANT READ TO "_creator",
            GRANT WRITE TO "_creator"
        );
  `;

  const parsed = parseCkdbSchema(ckdb);
  assert.equal(parsed.has('V2PalSettings'), true);
  const fields = parsed.get('V2PalSettings');
  assert.equal(fields.has('___createTime'), false);
  assert.deepEqual(fields.get('payload'), { type: 'STRING QUERYABLE', encrypted: false });
  assert.deepEqual(fields.get('apiTokens'), { type: 'ENCRYPTED BYTES', encrypted: true });
  assert.deepEqual(fields.get('imgurID'), { type: 'ENCRYPTED STRING', encrypted: true });
});

test('validateSchema 检测完整 Schema 与各类缺失或类型不匹配问题', () => {
  const expected = {
    containerId: 'iCloud.com.example.app',
    recordTypes: ['V2PalSettings'],
    plainFields: ['payload'],
    encryptedFields: ['apiTokens', 'imgurID'],
  };

  const complete = parseCkdbSchema(`
    RECORD TYPE V2PalSettings (
      payload STRING,
      imgurID ENCRYPTED BYTES,
      apiTokens ENCRYPTED BYTES
    );
  `);
  assert.deepEqual(validateSchema(expected, complete), []);

  const missingRecord = parseCkdbSchema(`RECORD TYPE Users (name STRING);`);
  assert.deepEqual(validateSchema(expected, missingRecord), [
    'Production 缺少 Record Type: V2PalSettings',
  ]);

  const missingAndMismatch = parseCkdbSchema(`
    RECORD TYPE V2PalSettings (
      payload ENCRYPTED STRING,
      imgurID STRING
    );
  `);
  assert.deepEqual(validateSchema(expected, missingAndMismatch), [
    'Production 的 V2PalSettings 字段 payload 类型不匹配（代码按普通字段写入，Schema 为加密字段）',
    'Production 的 V2PalSettings 缺少加密字段: apiTokens',
    'Production 的 V2PalSettings 字段 imgurID 不是加密字段（期望 ENCRYPTED）',
  ]);
});

test('readTeamId 优先读取环境变量并支持 .env.local 多种格式', () => {
  assert.equal(
    readTeamId({
      env: { APPLE_TEAM_ID: ' TEAMID1234 ' },
      envLocalText: 'APPLE_TEAM_ID=OTHER56789\n',
    }),
    'TEAMID1234',
  );

  assert.equal(
    readTeamId({
      env: {},
      envLocalText: '# comment\nexport APPLE_TEAM_ID="TEAMID1234"\n',
    }),
    'TEAMID1234',
  );

  assert.equal(
    readTeamId({
      env: {},
      envLocalText: "APPLE_TEAM_ID='TEAMID9999'\n",
    }),
    'TEAMID9999',
  );

  assert.equal(
    readTeamId({
      env: {},
      envLocalText: 'APPLE_TEAM_ID=TEAMID5555 # inline comment\n',
    }),
    'TEAMID5555',
  );

  assert.equal(readTeamId({ env: {}, envLocalText: 'OTHER_KEY=123\n' }), '');
});
