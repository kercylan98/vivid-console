import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Existing isolated regressions share the real locale modules, without a browser.
export function loadI18n(browser = { localStorage: { getItem: () => null, setItem() {} } }) {
  const modules = new Map();
  const document = { documentElement: { lang: '' }, title: '' };
  function load(id) {
    const name = id.split('/').at(-1);
    if (modules.has(name)) return modules.get(name);
    const exports = {};
    modules.set(name, exports);
    const source = readFileSync(new URL('../src/i18n/' + name + '.ts', import.meta.url), 'utf8');
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    vm.runInNewContext(compiled, { exports, require: load, window: browser, document });
    return exports;
  }
  load.document = document;
  return load;
}
