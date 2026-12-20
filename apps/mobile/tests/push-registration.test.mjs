import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Exercise the actual registration sequence with no device, permissions or network.
function setup({ granted = true, rejectCategory = false, rpcError = null } = {}) {
  const categories = new Map();
  const calls = [];
  const modules = {
    'react-native': { Platform: { OS: 'android' } },
    'expo-constants': { __esModule: true, default: { easConfig: { projectId: 'test' } } },
    'expo-notifications': {
      AndroidImportance: { HIGH: 4 },
      setNotificationChannelAsync: async () => calls.push('channel'),
      getPermissionsAsync: async () => ({ granted }),
      requestPermissionsAsync: async () => ({ granted }),
      setNotificationCategoryAsync: async (id, actions) => {
        categories.set(id, actions);
        if (!actions.length || rejectCategory) throw new Error('Category rejected');
      },
      getExpoPushTokenAsync: async () => { calls.push('token'); return { data: 'mock' }; },
    },
    'expo-secure-store': {
      setItemAsync: async () => calls.push('saved'),
      deleteItemAsync: async () => calls.push('opt-in'),
    },
    './supabase': { supabase: { rpc: async name => { calls.push(name); return { error: rpcError }; } } },
  };
  function load(name) {
    const source = readFileSync(new URL('../src/lib/' + name + '.ts', import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const exports = {};
    runInNewContext(outputText, { exports, require: id => modules[id], console: { warn: () => calls.push('warning') } });
    return exports;
  }
  modules['./notificationActions'] = load('notificationActions');
  return { enable: load('pushRegistration').registerThisDeviceForPush, categories, calls };
}

test('checkout and extension categories register valid foreground actions before push enrollment', async () => {
  const { enable, categories, calls } = setup();
  assert.equal(await enable(), 'mock');
  assert.deepEqual(Array.from(categories.get('qcity_checkout_admin'), a => a.identifier), ['view_daily_log']);
  assert.deepEqual(Array.from(categories.get('qcity_session_extend'), a => a.identifier), ['extend_30','extend_60']);
  for (const actions of categories.values()) {
    assert.ok(actions.length && actions.every(a => a.buttonTitle && a.options.opensAppToForeground));
  }
  assert.deepEqual(calls, ['channel','token','mobile_push_register_device','saved','opt-in']);
});

test('a native category error still allows delivery enrollment', async () => {
  const { enable, calls } = setup({rejectCategory:true});
  await enable();
  assert.deepEqual(calls, ['channel','warning','token','mobile_push_register_device','saved','opt-in']);
});

test('denied permission and failed device registration still stop enrollment', async () => {
  const denied = setup({granted:false});
  await assert.rejects(denied.enable(), /Allow notifications/);
  assert.deepEqual(denied.calls, ['channel']);
  const failed = setup({rpcError:new Error('Registration failed')});
  await assert.rejects(failed.enable(), /Registration failed/);
  assert.equal(failed.calls.at(-1), 'mobile_push_register_device');
});
