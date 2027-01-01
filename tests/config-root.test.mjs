import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {brokenConfigs,configPath,readScopedConfig,writeConfig} from '../src/config.mjs';

for (const raw of ['null','[]','[{"mode":3}]','true','5','"x"']) {
  test('invalid persisted config root is diagnosed and preserved: '+raw,()=>{
    const root=mkdtempSync(join(tmpdir(),'bm-config-root-'));
    try {
      const path=configPath('project',root);
      mkdirSync(join(root,'.bm'));
      writeFileSync(path,raw);
      assert.ok(brokenConfigs(root).includes(path));
      assert.throws(()=>writeConfig({mode:2},'project',root),/JSON/);
      assert.equal(readFileSync(path,'utf8'),raw);
    } finally {rmSync(root,{recursive:true,force:true});}
  });
}
for (const value of [null,[],true,5,'x']) {
  test('reject invalid config root before creating files: '+JSON.stringify(value),()=>{
    const root=mkdtempSync(join(tmpdir(),'bm-config-root-'));
    try {
      assert.throws(()=>writeConfig(value,'project',root),/JSON/);
      assert.ok(!existsSync(configPath('project',root)));
    } finally {rmSync(root,{recursive:true,force:true});}
  });
}
test('BOM object config still loads and can be updated',()=>{
  const root=mkdtempSync(join(tmpdir(),'bm-config-root-'));
  try {
    const path=configPath('project',root);
    mkdirSync(join(root,'.bm'));
    writeFileSync(path,'\uFEFF{"mode":4}');
    assert.equal(readScopedConfig('project',root).mode,4);
    assert.ok(!brokenConfigs(root).includes(path));
    writeConfig({mode:2},'project',root);
    assert.equal(readScopedConfig('project',root).mode,2);
  } finally {rmSync(root,{recursive:true,force:true});}
});
