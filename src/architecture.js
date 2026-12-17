// ARCH tab entry point. The X6 bundle and the editor are fetched only when the tab is opened.
import { ui } from './i18n.js';

export function createArchitectureView({host,getDiagrams,getWikiPages,getMentions,onChange,onOpenLink,onConfirmDelete,onDraftChange,scope,readOnly = false,serverStale,deferReload,intent}) {
  let editor = null, destroyed = false, pendingRefresh = false;
  host.replaceChildren();
  const box = host.ownerDocument.createElement('div');
  box.className = 'arch-loading';
  box.setAttribute('role','status');
  box.innerHTML = ui('architecture.loading');
  host.append(box);
  const ready = Promise.all([import('./vendor/arch-x6.esm.js'),import('./architecture-editor.js')]).then(([X6,{createEditor}]) => {
    if (destroyed) return null;
    editor = createEditor(X6,{host,getDiagrams,getWikiPages,getMentions,onChange,onOpenLink,onConfirmDelete,onDraftChange,scope,readOnly,serverStale,deferReload,intent});
    view.editor = editor;
    if (pendingRefresh) editor.refresh();
    onDraftChange?.();
    return editor;
  }).catch(error => {
    if (destroyed) return null;
    console.error(error);
    box.classList.add('arch-load-error');
    box.setAttribute('role','alert');
    box.innerHTML = ui('architecture.error.loadEditor');
    return null;
  });
  const view = {
    editor:null,
    ready,
    refresh() { if (editor) editor.refresh(); else pendingRefresh = true; },
    flush() { return editor ? editor.flush() : true; },
    hasDraft() { return !!editor?.hasDraft(); },
    destroy() { destroyed = true; editor?.destroy(); editor = null; view.editor = null; host.replaceChildren(); }
  };
  // Browser tests inspect the live graph through this element property.
  host.architectureView = view;
  return view;
}