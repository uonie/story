import { renderEventMarkdown } from './event-markdown.js';
import { t } from './i18n.js';
import { wikiMailto } from './wiki-mailto.js';
import { parseWikiReference, wikiReferenceHref, WIKI_REFERENCE_SCHEME } from './wiki-references.js';

export { wikiLinkMarkdown } from './wiki-references.js';

export function wikiHeadingEntries(labels) {
  const used = new Set(), next = new Map();
  return labels.map(label=>{
    const base = label.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu,'')
      .trim().replace(/\s+/g,'-') || 'section';
    let slug = base, suffix = next.get(base) ?? 2;
    while (used.has(slug)) slug = `${base}-${suffix++}`;
    used.add(slug); next.set(base,suffix);
    return {kind:'anchor',label,href:`#${encodeURIComponent(slug)}`};
  });
}

export function renderWikiMarkdown(target,markdown,{wiki,pageId,mentions,openPage,openMention,contents,tokens}) {
  const doc = target.ownerDocument, headingsByHref = new Map(), pendingAnchors = [];
  function button(label,onClick) {
    const control = doc.createElement('button');
    control.type = 'button'; control.className = 'wiki-reference';
    control.textContent = label;
    control.onclick = onClick;
    return control;
  }
  function jump(heading) {
    heading.tabIndex = -1;
    heading.focus({preventScroll:true}); heading.scrollIntoView({block:'nearest'});
  }
  function unavailable(node) {
    node.className = 'wiki-unavailable';
    node.dataset.wikiUnavailable = t('wiki.unavailable');
    node.title = t('wiki.unavailable');
    return node;
  }
  function mask() {
    const node = doc.createElement('span');
    node.className = 'wiki-chip wiki-mask';
    node.textContent = t('wiki.masked');
    return node;
  }
  function chip(node,kind,paused) {
    node.classList.add('wiki-chip');
    node.dataset.kind = kind;
    if (paused) node.classList.add('is-paused');
    return node;
  }
  function link(parent,href,renderLabel) {
    if (href.startsWith('#')) {
      let key;
      try { key = `#${encodeURIComponent(decodeURIComponent(href.slice(1)))}`; }
      catch (error) { if (!(error instanceof URIError)) throw error; }
      const marker = doc.createElement('span');
      renderLabel(marker); parent.append(marker);
      pendingAnchors.push({marker,key});
      return true;
    }
    if (wikiMailto(href)) {
      const anchor = doc.createElement('a');
      anchor.href = href; anchor.rel = 'noopener noreferrer';
      renderLabel(anchor); parent.append(anchor);
      return true;
    }
    if (!href.toLowerCase().startsWith(WIKI_REFERENCE_SCHEME)) return false;
    const ref = parseWikiReference(href), page = ref?.kind === 'page' && wiki.byId.get(ref.ids[0]);
    const current = ref && mentions.get(ref.href);
    if (!page && !current) { parent.append(mask()); return true; }
    const node = page ? chip(button('',()=>openPage(page.id)),'page') :
      chip(button('',()=>openMention(current.href)),current.kind,current.paused);
    node.title = page ? page.title : [current.context,current.label].filter(Boolean).join(' / ');
    // References store only ids; show the current title so renames update every mention.
    node.textContent = page ? page.title : current.label;
    if (current?.paused) {
      const badge = doc.createElement('span');
      badge.className = 'wiki-paused'; badge.textContent = t('wiki.paused');
      node.append(badge);
    }
    parent.append(node);
    return true;
  }
  const headings = renderEventMarkdown(target,[{type:'text',text:markdown}],
    ({id})=>{
      const page = wiki.byId.get(id);
      return button(page.title,()=>openPage(id));
    },t('wiki.error.preview'),{
      link,
      tokens,unavailable:t('wiki.masked'),mask,
      toc:{label:t('wiki.toc'),empty:t('wiki.noHeadings')},
      subpages:{label:t('wiki.subpages'),empty:t('wiki.noChildren'),
        references:pageId === null || wiki.byId.get(pageId)?.tag ? [] : wiki.children(pageId).map(({id})=>({id}))}
    });
  for (const item of target.querySelectorAll('.event-markdown-outline > ul > li[data-depth]')) {
    item.style.setProperty('--wiki-depth',item.dataset.depth);
  }
  const entries = wikiHeadingEntries(headings.map(({heading})=>heading.textContent));
  entries.forEach(({href},i)=>{
    const {heading} = headings[i];
    headingsByHref.set(href,heading);
    heading.dataset.wikiAnchor = href;
  });
  for (const {marker,key} of pendingAnchors) {
    const heading = headingsByHref.get(key);
    if (!heading) { unavailable(marker); continue; }
    const control = button('',()=>jump(heading));
    control.append(...marker.childNodes);
    marker.replaceWith(control);
  }
  if (contents) {
    contents.hidden = !entries.length;
    const title = doc.createElement('strong'); title.textContent = t('wiki.toc');
    const list = doc.createElement('ul'), firstLevel = entries.length ? Math.min(...headings.map(item=>item.depth)) : 0;
    entries.forEach(({href,label},i)=>{
      const item = doc.createElement('li');
      item.style.setProperty('--wiki-depth',headings[i].depth-firstLevel);
      item.append(button(label,()=>jump(headingsByHref.get(href))));
      list.append(item);
    });
    contents.replaceChildren(title,list);
  }
  return entries;
}

export function wikiPageEntries(wiki) {
  return [...wiki.byId.values()].map(({id,title})=>({
    kind:'page',label:title,href:wikiReferenceHref('page',id),ids:[id],
    context:wiki.ancestors(id).map(page=>page.title).join(' / ')
  }));
}
