const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { compileFunction } = require('node:vm');
const ts = require('typescript');

// Compile the real TS/TSX implementation. Every runtime import must be explicitly
// supplied. Each call gets fresh module state without altering the process require cache.
function fixture(relative, imports, globals = {}) {
  const filename = resolve(__dirname, '../..', relative);
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    },
  });
  const load = name => {
    if (name === 'react/jsx-runtime') return require('react/jsx-runtime');
    if (!Object.hasOwn(imports, name)) throw new Error(relative + ' needs a fixture for ' + name);
    return imports[name];
  };
  const exports = {};
  compileFunction(outputText, ['exports', 'require', ...Object.keys(globals)], { filename })(
    exports, load, ...Object.values(globals));
  return exports;
}

function memoryStore() {
  const values = new Map();
  return {
    values,
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async key => { values.delete(key); },
  };
}

// Pause a particular read until the test explicitly resumes it.
function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

module.exports = { fixture, memoryStore, deferred };
