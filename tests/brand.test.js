import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { staticHandler } from '../scripts/static.js';

const icons={'/src/brand/story.svg':'image/svg+xml','/src/brand/story-32.png':'image/png','/src/brand/apple-touch-icon.png':'image/png','/src/brand/story-192.png':'image/png','/src/brand/story-512.png':'image/png','/src/brand/manifest.webmanifest':'application/manifest+json; charset=utf-8'};

async function serve(root,options,run){
  const server=createServer(staticHandler(root,options)).listen(0,'127.0.0.1');
  await once(server,'listening');
  try{await run(`http://127.0.0.1:${server.address().port}`);}finally{server.close();}
}

async function checkBrand(root,options){
  await serve(root,options,async base=>{
    const html=await (await fetch(`${base}/`)).text();
    for(const href of ['/src/brand/story.svg','/src/brand/story-32.png','/src/brand/apple-touch-icon.png','/src/brand/manifest.webmanifest'])assert(html.includes(`href="${href}"`),`index.html links ${href}`);
    for(const [path,type] of Object.entries(icons)){
      const response=await fetch(base+path);
      assert.equal(response.status,200,path);
      assert.equal(response.headers.get('content-type'),type,path);
      assert.equal(response.headers.get('x-content-type-options'),'nosniff');
    }
    const manifest=await (await fetch(`${base}/src/brand/manifest.webmanifest`)).json();
    assert.equal(manifest.name,'Story');assert.equal(manifest.short_name,'Story');
    assert.equal(manifest.start_url,'/');assert.equal(manifest.scope,'/');
    for(const icon of manifest.icons)assert.equal((await fetch(new URL(icon.src,`${base}/src/brand/manifest.webmanifest`))).status,200,icon.src);
    assert.equal((await fetch(`${base}/favicon.svg`)).status,404,'the static allow-list stays limited to /src/');
  });
}

test('brand icons and manifest are served with their own content types', ()=>checkBrand(resolve('.')));

test('PNG icons have the declared square sizes', async ()=>{
  for(const [file,size] of [['story-32.png',32],['apple-touch-icon.png',180],['story-192.png',192],['story-512.png',512]]){
    const png=await readFile(`src/brand/${file}`);
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[size,size],file);
  }
});

test('the build ships the brand assets for hosted mode', async ()=>{
  await promisify(execFile)(process.execPath,['scripts/build.js']);
  await checkBrand(resolve('dist'),{hosted:true});
});
