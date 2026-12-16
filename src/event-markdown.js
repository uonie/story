import { Marked } from './vendor/marked.esm.js';

const eventReferenceText = part => part.type === 'page' ? `[[${part.label}]]` : `${part.type === 'person' ? '@' : '#'}${part.label}`;

const markdown = new Marked({gfm:true,breaks:true});
const containers = {paragraph:'p',strong:'strong',em:'em',del:'del',blockquote:'blockquote'};
const entities = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\u00a0'};
const decodeText = text => text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(entity,value) => {
  if (value[0] !== '#') return entities[value.toLowerCase()] ?? entity;
  const code = /^#x/i.test(value) ? Number.parseInt(value.slice(2),16) : Number(value.slice(1));
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '\ufffd';
});

export function eventMarkdownURL(value,base) {
  if (typeof value !== 'string' || /[\\\u0000-\u0020\u007f]/.test(value)) return null;
  if (!/^https?:\/\//i.test(value) && !/^\/(?!\/)/.test(value)) return null;
  try {
    const url = new URL(value,base);
    return ['http:','https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}

export function markdownLinkHrefs(source) {
  const hrefs = new Set();
  markdown.walkTokens(markdownTokens(source),token => { if (token.type === 'link') hrefs.add(token.href); });
  return hrefs;
}

export const markdownTokens = source => markdown.lexer(source);

export function planEventMarkdownEdit(value,start,end,command,columns = ['Column 1','Column 2']) {
  const selected = value.slice(start,end);
  const wrap = (left,right) => start === end ?
    {edits:[{start,end,text:left+right}],selection:[start+left.length,start+left.length]} :
    {edits:[{start,end:start,text:left},{start:end,end,text:right}],selection:[start+left.length,end+left.length]};
  if (command === 'bold') return wrap('**','**');
  if (command === 'italic') return wrap('_','_');
  if (command === 'strike') return wrap('~~','~~');
  if (command === 'webLink') {
    const plan = wrap('[','](https://)');
    if (selected) plan.selection = [end+3,end+11];
    return plan;
  }
  if (['code','inlineCode','blockCode'].includes(command)) {
    let longest = 0;
    for (const match of selected.matchAll(/`+/g)) longest = Math.max(longest,match[0].length);
    if (command === 'inlineCode' || (command === 'code' && !selected.includes('\n'))) {
      const marker = '`'.repeat(longest+1), pad = longest ? ' ' : '';
      return wrap(`${marker}${pad}`,`${pad}${marker}`);
    }
    const fence = '`'.repeat(Math.max(3,longest+1));
    return wrap(`\n\n${fence}\n`,`\n${fence}\n\n`);
  }
  const blocks = {table:`| ${columns[0]} | ${columns[1]} |\n| --- | --- |\n|  |  |`,toc:'{{toc}}',subpages:'{{children}}',rule:'---'};
  if (Object.hasOwn(blocks,command)) {
    const block = blocks[command];
    const text = `${end ? '\n\n' : ''}${block}\n\n`, caret = end+text.length;
    return {edits:[{start:end,end,text}],selection:[caret,caret]};
  }
  const heading = /^heading([1-6])$/.exec(command);
  const format = command === 'paragraph' || command === 'quote' || !!heading;
  if (!format && !['bullets','numbers','tasks'].includes(command)) return null;
  const first = start ? value.lastIndexOf('\n',start-1)+1 : 0;
  const lines = [first];
  for (let at=value.indexOf('\n',first); at>=0 && at+1<end; at=value.indexOf('\n',at+1)) lines.push(at+1);
  const prefix = index => format ? heading ? `${'#'.repeat(Number(heading[1]))} ` : command === 'quote' ? '> ' : '' :
    command === 'bullets' ? '- ' : command === 'numbers' ? `${index+1}. ` : '- [ ] ';
  const edits = lines.map((from,index) => {
    const previous = format ? /^(?:#{1,6}[ \t]+|>[ \t]?)/.exec(value.slice(from))?.[0].length ?? 0 : 0;
    return {start:from,end:from+previous,text:prefix(index)};
  });
  const project = offset => {
    let delta = 0;
    for (const edit of edits) {
      if (edit.start > offset) break;
      if (offset < edit.end) return edit.start+delta+edit.text.length;
      delta += edit.text.length-(edit.end-edit.start);
    }
    return offset+delta;
  };
  return {edits,selection:[project(start),project(end)]};
}

export function renderEventMarkdown(target,body,makeReference,previewError,outline = {}) {
  const doc = target.ownerDocument, refs = [];
  // Keep structured references opaque until after lexing so their labels cannot add Markdown syntax.
  const marker = `\ue000${doc.defaultView.crypto.randomUUID()}:`;
  const references = new RegExp(`${marker}(\\d+)\ue001`,'g');
  const source = body.map(part => part.type === 'text' ? part.text : `${marker}${refs.push(part)-1}\ue001`).join('');
  const headings = [], contents = [];
  const create = (parent,tag) => {
    const node = doc.createElement(tag); parent.append(node); return node;
  };
  function appendText(parent,text,interactive,decode = true) {
    const put = value => parent.append(decode ? decodeText(value) : value);
    let start = 0;
    for (const match of text.matchAll(references)) {
      put(text.slice(start,match.index));
      const ref = refs[Number(match[1])];
      if (ref) parent.append(ref.type==='unavailable' ? outline.unavailable : interactive ? makeReference(ref) : eventReferenceText(ref));
      start = match.index+match[0].length;
    }
    put(text.slice(start));
  }
  function render(parent,tokens,interactive = true) {
    for (const token of tokens) {
      switch (token.type) {
        case 'space': break;
        case 'heading': {
          const heading = create(parent,`h${Math.min(6,Math.max(1,token.depth))}`);
          render(heading,token.tokens,interactive); headings.push({heading,depth:token.depth}); break;
        }
        case 'paragraph':
          if (outline.toc && token.text.trim() === '{{toc}}') { contents.push(create(parent,'div')); break; }
          if (outline.subpages && token.text.trim() === '{{children}}') {
            const section = create(parent,'div'); section.className = 'event-markdown-outline';
            create(section,'strong').textContent = outline.subpages.label;
            if (!outline.subpages.references.length) create(section,'p').textContent = outline.subpages.empty;
            else {
              const list = create(section,'ul');
              for (const reference of outline.subpages.references) create(list,'li').append(makeReference(reference));
            }
            break;
          }
          render(create(parent,'p'),token.tokens,interactive); break;
        case 'strong': case 'em': case 'del': case 'blockquote':
          render(create(parent,containers[token.type]),token.tokens,interactive); break;
        case 'br': case 'hr': create(parent,token.type); break;
        case 'codespan': appendText(create(parent,'code'),token.text,false,false); break;
        case 'code': appendText(create(create(parent,'pre'),'code'),token.text,false,false); break;
        case 'html': appendText(token.block ? create(parent,'pre') : parent,token.text,false,false); break;
        case 'text': case 'escape':
          if (token.tokens) render(parent,token.tokens,interactive);
          else appendText(parent,token.text,interactive);
          break;
        case 'share-unavailable':
          if (outline.mask) parent.append(outline.mask()); else create(parent,'span').textContent = outline.unavailable;
          break;
        case 'link': {
          if (interactive && !token.href.includes(marker) && outline.link?.(parent,token.href,node=>render(node,token.tokens,false))) break;
          const href = !token.href.includes(marker) && eventMarkdownURL(token.href,doc.baseURI);
          const link = href ? create(parent,'a') : parent;
          if (href) { link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer'; }
          render(link,token.tokens,false);
          break;
        }
        case 'image': appendText(parent,token.text,false); break;
        case 'list': {
          const list = create(parent,token.ordered ? 'ol' : 'ul');
          if (token.ordered && Number.isSafeInteger(token.start)) list.start = token.start;
          for (const item of token.items) render(create(list,'li'),item.tokens,interactive);
          break;
        }
        case 'checkbox': {
          const box = create(parent,'input'); box.type = 'checkbox'; box.checked = token.checked; box.disabled = true;
          break;
        }
        case 'table': {
          const scroll = create(parent,'div'); scroll.className = 'event-markdown-table';
          const table = create(scroll,'table');
          const addRow = (section,cells,tag) => {
            const row = create(section,'tr');
            for (const cell of cells) render(create(row,tag),cell.tokens,interactive);
          };
          addRow(create(table,'thead'),token.header,'th');
          const contents = create(table,'tbody');
          for (const row of token.rows) addRow(contents,row,'td');
          break;
        }
        default: appendText(parent,token.raw ?? '',false,false);
      }
    }
  }
  const fragment = doc.createDocumentFragment();
  try {
    render(fragment,outline.tokens ?? markdownTokens(source));
    for (const section of contents) {
      section.className = 'event-markdown-outline';
      create(section,'strong').textContent = outline.toc.label;
      if (!headings.length) { create(section,'p').textContent = outline.toc.empty; continue; }
      const list = create(section,'ul'), firstLevel = Math.min(...headings.map(item=>item.depth));
      for (const {heading,depth} of headings) {
        heading.tabIndex = -1;
        const li = create(list,'li'); li.dataset.depth = Math.min(5,depth-firstLevel);
        const button = create(li,'button'); button.type = 'button'; button.className = 'event-work-link';
        button.textContent = heading.textContent;
        button.onclick = () => { heading.focus({preventScroll:true}); heading.scrollIntoView({block:'nearest'}); };
      }
    }
    target.replaceChildren(fragment);
    return headings;
  } catch (error) {
    const warning = doc.createElement('p'); warning.textContent = previewError;
    warning.className = 'event-error'; warning.title = error instanceof Error ? error.message : String(error);
    target.replaceChildren(warning);
    appendText(create(target,'pre'),source,true,false);
    return [];
  }
}
