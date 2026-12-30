import { mkdir, copyFile, writeFile } from 'node:fs/promises';
import { buildVersion } from './version.js';
await mkdir('dist/src/vendor',{recursive:true});
await mkdir('dist/src/brand',{recursive:true});
await copyFile('src/user-management.js','dist/src/user-management.js');
await copyFile('src/user-management-messages.js','dist/src/user-management-messages.js');
for (const name of ['home-notice','home-notice-messages']) await copyFile(`src/${name}.js`,`dist/src/${name}.js`);
for (const name of ['customer-import','customer-import-model','customer-import-messages',
  'customer-sharing','shared-adapter','share-modules','share-messages',
  'wiki','wiki-calendar','wiki-model','wiki-messages','wiki-references','wiki-markdown','wiki-editor','wiki-mailto','wiki-migrate']) {
  await copyFile(`src/${name}.js`,`dist/src/${name}.js`);
}
for(const name of ['touch-gestures','fullscreen'])await copyFile(`src/${name}.js`,`dist/src/${name}.js`);
await copyFile('src/wiki.css','dist/src/wiki.css');
await copyFile('src/customer-sharing.css','dist/src/customer-sharing.css');
for(const file of ['index.html','src/main.js','src/model.js','src/relationship-lines.js','src/customers.js','src/customer-logo.js','src/seed.js','src/style.css','src/project-focus.js','src/project-focus.css','src/i18n.js','src/i18n-core.js','src/focus-messages.js','src/know-me.js','src/know-me-model.js','src/know-me.css','src/know-me-messages.js','src/event-markdown.js','src/architecture.js','src/architecture.css','src/architecture-model.js','src/architecture-messages.js','src/architecture-editor.js','src/architecture-shapes.js','src/architecture-cache.js','src/vendor/marked.esm.js','src/vendor/MARKED-LICENSE.txt','src/vendor/arch-x6.esm.js','src/vendor/ARCH-X6-LICENSE.txt','src/hosted.js','src/request-retry.js','src/save-result.js','src/account-messages.js','src/brand/story.svg','src/brand/story-32.png','src/brand/story-192.png','src/brand/story-512.png','src/brand/apple-touch-icon.png','src/brand/manifest.webmanifest'])await copyFile(file,`dist/${file}`);
const { version, source } = await buildVersion();
await writeFile('dist/src/build-info.js',`export const BUILD_VERSION = ${JSON.stringify(version)};\n`);
console.log(`Build version: ${version} (${source})`);
console.log('Build complete: dist (static HTML / CSS / ES modules, no install required)');
