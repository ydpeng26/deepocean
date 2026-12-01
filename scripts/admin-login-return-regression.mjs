import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function load(path,imports){const module={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../'+path,import.meta.url),'utf8'),{compilerOptions:{module:1,target:9,jsx:4}}).outputText,{URL,module,exports:module.exports,require:name=>imports[name]??{}});return module.exports;}
const returns=load('src/lib/auth-return.ts',{});
let session=null,storage=true;
const {Route}=load('src/routes/_authenticated/route.tsx',{'@tanstack/react-router':{createFileRoute:()=>config=>config,redirect:options=>({redirect:options})},'@/lib/auth-return':returns,'@/lib/tab-auth-storage':{authStorageAvailable:()=>storage},'@/integrations/supabase/client':{supabase:{auth:{getSession:async()=>({data:{session},error:null})}}}});
for(const href of ['/admin','/admin-inbox','/dives/logs?year=2024']){await assert.rejects(Route.beforeLoad({location:{href}}),e=>e.redirect.to==='/auth'&&e.redirect.search.next===href);}
storage=false;await assert.rejects(Route.beforeLoad({location:{href:'/admin'}}),e=>e.redirect.search.next==='/admin');storage=true;
session={user:{id:'admin'}};assert.equal((await Route.beforeLoad({location:{href:'/admin'}})).user.id,'admin');
for(const bad of ['//evil.example','https://evil.example','/\\evil.example'])assert.equal(returns.safeAuthReturn(bad),undefined);
console.log('PASS actual member gate preserves login destinations, signed-in admin navigation, storage denial and safe same-origin return policy');
