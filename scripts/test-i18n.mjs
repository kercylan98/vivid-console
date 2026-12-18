import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { loadI18n } from './load-i18n.mjs';

const saved = new Map(), writes = [];
const browser = {
  navigator: { language: 'zh-CN' },
  localStorage: { getItem: key => saved.get(key), setItem: (key, value) => { writes.push([key, value]); saved.set(key, value); } },
};
const load = loadI18n(browser), locale = load('locale'), { observationText } = load('observation');
const { messages } = load('messages');
const { clusterLabel, clusterDescription } = load('cluster');
const customCluster = { displayName: '用户节点', description: '用户描述' };
const presetCluster = { displayName: 'Primary', displayNameZh: '主集群', description: 'Live cluster', descriptionZh: '实时集群' };
assert.equal(locale.getLocale(), 'en', 'fresh visits default to English regardless of browser language');
assert.equal(clusterLabel(customCluster), '用户节点', 'custom names retain their original language');
assert.equal(clusterDescription(customCluster), '用户描述');
assert.equal(clusterLabel(presetCluster), 'Primary');
assert.equal(clusterDescription({ description: '' }), 'Cluster connected through Vivid Admin Gateway');
locale.initializeLocale();
assert.equal(load.document.documentElement.lang, 'en');
assert.match(load.document.title, /Distributed Actor Cluster Console/);
assert.equal(locale.t('动态拓扑'), 'Live topology');
assert.equal(locale.t('未观测'), 'Unobserved');
assert.equal(locale.t('目标节点 {0}{1}{2}', '节点-A', ' / host:9100', ' $& {0}'), 'Target node 节点-A / host:9100 $& {0}', 'parameters are not translated or interpolated twice');
assert.equal(locale.t(' 刚刚 '), ' Just now ', 'intentional surrounding spaces are preserved');
const compile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const navigation = {}, rbac = {};
vm.runInNewContext(compile(readFileSync(new URL('../src/config/navigation.ts', import.meta.url), 'utf8')), { exports: navigation, require: load });
vm.runInNewContext(compile(readFileSync(new URL('../src/config/rbac.ts', import.meta.url), 'utf8')), { exports: rbac, require: load });
assert.equal(navigation.CONSOLE_NAV_ITEMS[0].label, 'Live topology');
const permissions = [...rbac.ROLE_DEFINITIONS.operator.permissions];
const raw = '服务-节点 → 10.0.0.1:9100：连接失败 ×2';
assert.equal(observationText(raw), '服务-节点 → 10.0.0.1:9100: connection failed ×2');
assert.equal(observationText('Gossip 同步 ACK · 发送 · remoting'), 'Gossip sync ACK · dispatched · remoting');
assert.equal(observationText('观测节点=n · 远端=peer · 本窗口新增=2 · 来源=Vivid Remoting EventStream · custom 原始 error'), 'Observer=n · Peer=peer · Added in window=2 · Source=Vivid Remoting EventStream · custom 原始 error');
assert.equal(observationText('任意用户业务值：不应替换'), '任意用户业务值：不应替换');
const knownEvent = '成员视图更新至 Rev #12（当前保留 5 条记录）';
assert.equal(observationText(knownEvent), 'Membership view updated to Rev #12 (5 retained records)');
assert.equal(observationText('协调观测：Term 1 → 2 · Leader 未知 → NodeID 3'), 'Coordination observed: Term 1 → 2 · Leader Unknown → NodeID 3');
let notified = 0;
const unsubscribe = locale.subscribeLocale(() => notified++);
locale.setLocale('zh-CN');
assert.equal(clusterLabel(presetCluster), '主集群');
assert.equal(clusterDescription(presetCluster), '实时集群');
assert.equal(clusterDescription({ description: '' }), '通过 Vivid Admin Gateway 接入的集群');
assert.equal(notified, 1);
assert.equal(locale.t('动态拓扑'), '动态拓扑');
assert.equal(locale.t('未观测'), '未观测');
assert.equal(load.document.documentElement.lang, 'zh-CN');
assert.match(load.document.title, /分布式/);
assert.equal(navigation.CONSOLE_NAV_ITEMS[0].label, '动态拓扑', 'module-level metadata follows language changes');
assert.deepEqual([...rbac.ROLE_DEFINITIONS.operator.permissions], permissions, 'language changes cannot alter authorization IDs');
assert.equal(observationText(raw), raw, 'previously cached observations follow language changes');
assert.equal(observationText('Membership view updated to Rev #12 (5 retained records)'), knownEvent);
locale.setLocale('zh-CN');
assert.equal(notified, 1, 'selecting the current language is a no-op');
assert.equal(loadI18n(browser)('locale').getLocale(), 'zh-CN', 'an explicit preference survives reloads');
locale.setLocale('en');
assert.equal(observationText(raw), '服务-节点 → 10.0.0.1:9100: connection failed ×2');
unsubscribe(); locale.setLocale('zh-CN');
assert.equal(notified, 2, 'unsubscribed views are not notified');
assert.deepEqual(writes.map(([key]) => key), Array(3).fill('vivid_console.locale.v1'), 'only the language preference is persisted');
const denied = loadI18n({ localStorage: { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); } } })('locale');
assert.equal(denied.getLocale(), 'en');
denied.setLocale('zh-CN'); assert.equal(denied.t('未观测'), '未观测', 'blocked storage does not prevent switching');

for (const [key, value] of Object.entries(messages)) {
  assert.ok(value.trim(), 'English translation is empty: ' + key);
  const parameters = text => [...text.matchAll(/\{\d+\}/g)].map(match => match[0]).sort();
  assert.deepEqual(parameters(value), parameters(key), 'placeholder mismatch: ' + key);
  assert.doesNotMatch(value, /[\u3400-\u9fff]/u, 'untranslated English catalog entry: ' + key);
}

// Check all literal UI translation keys and prevent raw Chinese JSX/templates.
function checkDirectory(url) {
  for (const entry of readdirSync(url, { withFileTypes: true })) {
    const child = new URL(entry.name + (entry.isDirectory() ? '/' : ''), url);
    if (entry.isDirectory()) { checkDirectory(child); continue; }
    if (!/\.tsx?$/.test(entry.name)) continue;
    const tree = ts.createSourceFile(child.pathname, readFileSync(child, 'utf8'), ts.ScriptTarget.Latest, true);
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't' && ts.isStringLiteral(node.arguments[0])) {
        assert.ok(Object.hasOwn(messages, node.arguments[0].text.trim()), 'missing translation: ' + node.arguments[0].text);
      }
      if (ts.isJsxText(node) && /[\u3400-\u9fff]/u.test(node.text)) assert.equal(node.text.trim(), '简体中文', 'raw Chinese JSX: ' + child.pathname);
      if (ts.isTemplateExpression(node)) assert.doesNotMatch(node.head.text + node.templateSpans.map(span => span.literal.text).join(''), /[\u3400-\u9fff]/u, 'raw Chinese template: ' + child.pathname);
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
}
for (const folder of ['components', 'features', 'config', 'utils']) checkDirectory(new URL('../src/' + folder + '/', import.meta.url));
console.log('English default, persisted language switching, metadata, safe interpolation, observed events, authorization stability and catalog coverage passed.');
