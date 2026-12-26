import assert from 'node:assert/strict';
import test from 'node:test';

import { reconcile, stampList, threeWay, mergeTabValues } from '../src/services/cloud/merge.ts';

function list(items, at, previous, removedTopic) {
  const raw = JSON.stringify(items);
  return { ...stampList(raw, previous, at, removedTopic), values: [raw] };
}
const values = (field) => JSON.parse(field.values[0]);
const merge = (a, b, kind = 'history') => reconcile(a, b, kind, 'merge', 500);
const topic = (id, viewedAt) => ({ id, viewedAt });
const old = list([topic(1, 20), topic(2, 10)], 20);

test('历史按主题去重，保留最新访问，重复同步结果稳定', () => {
  const other = list([topic(2, 30), topic(3, 15)], 30);
  const result = merge(old, other);
  assert.deepEqual(values(result), [topic(2, 30), topic(1, 20), topic(3, 15)]);
  assert.deepEqual(merge(result, old), result);
  assert.deepEqual(merge(other, old), result);
});
test('单条删除不影响其他设备的记录，重新访问可以恢复', () => {
  const deleted = list([], 40, list([topic(1, 20)], 20), 1);
  assert.deepEqual(values(merge(old, deleted)), [topic(2, 10)]);
  assert.deepEqual(values(merge(deleted, list([topic(1, 60)], 60))), [topic(1, 60)]);
});
test('清空后旧设备只能合入新记录', () => {
  const clear = list([], 40, old);
  assert.deepEqual(values(merge(clear, list([topic(3, 50), topic(1, 20)], 50))), [topic(3, 50)]);
});
test('历史最多 1000 条，搜索和发帖节点最多 12 条', () => {
  const terms = Array.from({ length: 12 }, (_, i) => String(i));
  for (const kind of ['search', 'nodes']) {
    const rows = kind === 'nodes' ? terms.map((name) => ({ name })) : terms;
    const first = kind === 'nodes' ? { name: 'new' } : 'new';
    const result = merge(list(rows, 50), list([first, rows[1]], 100), kind);
    assert.deepEqual(values(result), [first, rows[1], rows[0], ...rows.slice(2, 11)]);
  }
  const many = list(
    Array.from({ length: 1000 }, (_, i) => topic(i + 3, 100 + i)),
    1200,
  );
  assert.equal(values(merge(many, old)).length, 1000);
});
test('标签排序和默认标签始终一起合并和恢复', () => {
  const a = { at: 40, values: ['["hot"]', 'hot'] };
  const b = { at: 30, values: ['["latest"]', 'latest'] };
  assert.deepEqual(reconcile(a, b, undefined, 'merge', 50), a);
  assert.deepEqual(reconcile(a, b, undefined, 'restore', 50), b);
  assert.deepEqual(reconcile(b, a, undefined, 'replace', 50), { ...b, at: 50 });
});
test('覆盖云端后，旧设备不能把被覆盖的历史写回来', () => {
  const replacement = reconcile(old, list([], 200), 'history', 'replace', 300);
  const added = list([topic(4, 400), ...values(old)], 400, replacement);
  assert.deepEqual(values(merge(added, list([topic(3, 250)], 250))), [
    topic(4, 400),
    ...values(old),
  ]);
});

const tabField = (names, selected, at) => ({
  values: [JSON.stringify(names.split(' ').map((key) => ({ key }))), selected],
  at,
});
const tabMerge = (a, b, base) => threeWay(a, b, base?.values, undefined, 'merge', 100, true);
test('基准区分单端修改，设备时钟偏差不会覆盖未冲突的修改', () => {
  const local = { at: 10, values: ['dark'] },
    cloud = { at: 5000, values: ['light'] };
  assert.equal(threeWay(local, cloud, ['light'], undefined, 'merge', 10).values[0], 'dark');
  assert.equal(threeWay(cloud, local, ['light'], undefined, 'merge', 10).values[0], 'dark');
});
test('首页并发添加、删除、移动与切换默认标签互不覆盖', () => {
  const base = tabField('latest a b c', 'a', 1);
  const a = tabField('latest b a c d', 'a', 20);
  const b = tabField('latest a b e', 'b', 10);
  const result = tabMerge(a, b, base);
  assert.deepEqual(result, tabField('latest b a d e', 'b', 20));
  assert.deepEqual(tabMerge(b, a, base), result);
  assert.deepEqual(tabMerge(result, result, base), result);
});
test('两个独立排序同时生效，丢失默认项时回退，最新始终固定', () => {
  const base = tabField('latest a b c d x', 'x', 1);
  const a = tabField('latest b a c d', 'x', 20);
  const b = tabField('latest a b d c x', 'x', 10);
  assert.deepEqual(tabMerge(a, b, base), tabField('latest b a d c', 'latest', 20));
});
test('首次合并保留两端自定义节点，显式覆盖仍按整组处理', () => {
  const a = tabField('latest a', 'a', 5),
    b = tabField('latest b', 'b', 10);
  assert.deepEqual(tabMerge(a, b), tabField('latest b a', 'b', 10));
  assert.deepEqual(threeWay(a, b, undefined, undefined, 'replace', 20, true), { ...a, at: 20 });
});
test('编辑期间收到推送，保存草稿时保留远端新增和默认标签', () => {
  const opened = tabField('latest a b', 'a', 1);
  const draft = tabField('latest b a d', 'a', 2);
  const pushed = tabField('latest a b c', 'c', 3);
  assert.deepEqual(
    mergeTabValues(draft.values, pushed.values, opened.values),
    tabField('latest b a d c', 'c', 4).values,
  );
});

const imgItem = (url, uploadedAt) => ({ url, uploadedAt });
test('已上传图库按 URL 区分大小写去重，保留最新上传且最多保留 200 张', () => {
  const a = list(
    [imgItem('https://i.imgur.com/AbC.png', 20), imgItem('https://i.imgur.com/def.jpg', 10)],
    20,
  );
  const b = list(
    [imgItem('https://i.imgur.com/abc.png', 30), imgItem('https://i.imgur.com/def.jpg', 25)],
    30,
  );
  const merged = merge(a, b, 'images');
  assert.deepEqual(values(merged), [
    imgItem('https://i.imgur.com/abc.png', 30),
    imgItem('https://i.imgur.com/def.jpg', 25),
    imgItem('https://i.imgur.com/AbC.png', 20),
  ]);
  assert.deepEqual(merge(merged, a, 'images'), merged);
  assert.deepEqual(merge(b, a, 'images'), merged);

  const many = list(
    Array.from({ length: 205 }, (_, i) => imgItem(`https://i.imgur.com/img${i}.png`, 100 + i)),
    400,
  );
  assert.equal(values(merge(many, a, 'images')).length, 200);
});

test('已上传图库单条与批量删除不误删其他设备记录，重新上传可恢复', () => {
  const base = list(
    [
      imgItem('https://i.imgur.com/a.png', 20),
      imgItem('https://i.imgur.com/b.png', 15),
      imgItem('https://i.imgur.com/c.png', 10),
    ],
    20,
  );
  const singleDeleted = list(
    [imgItem('https://i.imgur.com/b.png', 15)],
    40,
    list([imgItem('https://i.imgur.com/a.png', 20), imgItem('https://i.imgur.com/b.png', 15)], 20),
    'https://i.imgur.com/a.png',
  );
  assert.deepEqual(values(merge(base, singleDeleted, 'images')), [
    imgItem('https://i.imgur.com/b.png', 15),
    imgItem('https://i.imgur.com/c.png', 10),
  ]);

  const batchDeleted = list(
    [],
    50,
    base,
    ['https://i.imgur.com/a.png', 'https://i.imgur.com/b.png'],
  );
  assert.deepEqual(values(merge(base, batchDeleted, 'images')), [
    imgItem('https://i.imgur.com/c.png', 10),
  ]);

  const reuploaded = list([imgItem('https://i.imgur.com/a.png', 60)], 60);
  assert.deepEqual(values(merge(batchDeleted, reuploaded, 'images')), [
    imgItem('https://i.imgur.com/a.png', 60),
  ]);
});

test('已上传图库清空后仅合入更晚上传的图片', () => {
  const oldImages = list(
    [imgItem('https://i.imgur.com/old1.png', 20), imgItem('https://i.imgur.com/old2.png', 10)],
    20,
  );
  const cleared = list([], 40, oldImages);
  const mixed = list(
    [imgItem('https://i.imgur.com/new.png', 50), imgItem('https://i.imgur.com/old1.png', 20)],
    50,
  );
  assert.deepEqual(values(merge(cleared, mixed, 'images')), [
    imgItem('https://i.imgur.com/new.png', 50),
  ]);
});

const nodeItem = (name, title, viewedAt) => ({ name, title, viewedAt });
test('历史节点按节点名去重、支持单条删除与清空同步', () => {
  const a = list([nodeItem('python', 'Python', 20), nodeItem('ios', 'iOS', 10)], 20);
  const b = list([nodeItem('ios', 'iOS', 30), nodeItem('swift', 'Swift', 15)], 30);
  const merged = merge(a, b, 'history');
  assert.deepEqual(values(merged), [
    nodeItem('ios', 'iOS', 30),
    nodeItem('python', 'Python', 20),
    nodeItem('swift', 'Swift', 15),
  ]);
  assert.deepEqual(merge(merged, a, 'history'), merged);

  const removed = list([], 40, list([nodeItem('python', 'Python', 20)], 20), 'n:python');
  assert.deepEqual(values(merge(a, removed, 'history')), [nodeItem('ios', 'iOS', 10)]);
  assert.deepEqual(values(merge(removed, list([nodeItem('python', 'Python', 60)], 60), 'history')), [
    nodeItem('python', 'Python', 60),
  ]);

  const cleared = list([], 40, a);
  assert.deepEqual(
    values(merge(cleared, list([nodeItem('rust', 'Rust', 50), nodeItem('python', 'Python', 20)], 50), 'history')),
    [nodeItem('rust', 'Rust', 50)],
  );
});

test('单边 JSON 损坏或为空字符串时 merge 不抛异常并保留有效端数据', () => {
  const valid = list([nodeItem('python', 'Python', 20)], 20);
  const corrupted = { at: 30, values: ['{broken-json'] };
  const emptyString = { at: 10, values: [''] };

  assert.deepEqual(values(merge(corrupted, valid, 'history')), [nodeItem('python', 'Python', 20)]);
  assert.deepEqual(values(merge(valid, emptyString, 'history')), [nodeItem('python', 'Python', 20)]);
});
