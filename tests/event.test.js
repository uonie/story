import assert from 'node:assert/strict';
import test from 'node:test';
import {eventMarkdownURL,planEventMarkdownEdit} from '../src/event-markdown.js';

// EVENT was folded into WIKI; only the shared Markdown helpers remain in event-markdown.js.
test('Markdown links allow explicit web URLs and rooted local paths but no other schemes or credentials',()=>{
  const base = 'http://127.0.0.1:5173/';
  assert.equal(eventMarkdownURL('https://example.invalid/docs?a=1',base),'https://example.invalid/docs?a=1');
  assert.equal(eventMarkdownURL('/guide',base),'http://127.0.0.1:5173/guide');
  for (const unsafe of ['javascript:alert(1)','javascript&#58;alert(1)','data:text/html,test','file:///c:/note','//example.invalid','/\\example.invalid',
    'https://user@example.invalid','https://','\thttps://example.invalid']) assert.equal(eventMarkdownURL(unsafe,base),null,unsafe);
});

test('Markdown toolbar adds working block syntax and keeps the edited selection',()=>{
  const apply = (value,start,end,command) => {
    const plan = planEventMarkdownEdit(value,start,end,command);
    for (const edit of [...plan.edits].sort((a,b)=>b.start-a.start)) value = value.slice(0,edit.start)+edit.text+value.slice(edit.end);
    return {value,selection:plan.selection};
  };
  assert.equal(apply('Ask Alex\nnext',4,8,'bold').value,'Ask **Alex**\nnext');
  assert.match(apply('Ask Alex\nnext',0,13,'tasks').value,/^- \[ \] Ask Alex\n- \[ \] next$/);
  const title = apply('## Details',3,10,'heading1');
  assert.equal(title.value,'# Details');
  assert.deepEqual(title.selection,[2,9]);
  assert.match(apply('a\n`b`',0,5,'code').value,/```\na\n`b`\n```/);
});
