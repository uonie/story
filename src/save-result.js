// Local storage remains synchronous; Hosted runs the same completion only after a server acknowledgment.
import { setText, t } from './i18n.js';

export function afterSave(result, complete, failed) {
  return result?.then ? result.then(complete,failed) : complete(result);
}

// The same icon chip as the header #save-state, for editors that show their own save status.
export const SAVE_STATES = ['saved','saving','draft','error'];
// The header's wording for a save the store rejected while the edits stay in the editor.
export const SAVE_FAILED = 'account.notSaved';
const SAVE_ICON = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7.5"/><path data-save-icon="saved" d="m6.8 10.1 2.2 2.2 4.2-4.4"/><path data-save-icon="saving" d="M10 6.4V10l2.4 1.5"/><path data-save-icon="draft" d="m7.4 11.6-.5 1.5 1.6-.4 3.8-3.8-1.1-1.1z"/><path data-save-icon="error" d="M10 6.6v3.7m0 2.6v.1"/></svg>';
export function saveChip(className='',attributes='') {
  return `<span class="save-chip${className ? ` ${className}` : ''}" role="status" tabindex="0" ${attributes}>${SAVE_ICON}<span class="save-state-message"></span></span>`;
}
export function paintSaveChip(chip,state,key,params={}) {
  if (!chip) return;
  if (!SAVE_STATES.includes(state)) throw new Error(`Unknown save state: ${state}`);
  const message = chip.querySelector('.save-state-message'), text = t(key,params);
  // Rewrite the live region only when the announced text actually changes.
  if (message.textContent !== text) setText(message,key,params);
  if (chip.dataset.state !== state) chip.dataset.state = state;
  chip.dataset.i18nAriaLabel = key; chip.dataset.i18nAriaLabelParams = JSON.stringify(params);
  chip.setAttribute('aria-label',text);
  if (chip.dataset.fitTip !== undefined) placeSaveTip(chip);
}

// Keeps a chip's tooltip inside the viewport and every clipping ancestor, wherever the chip sits.
function clipBounds(chip) {
  const view = chip.ownerDocument.defaultView;
  let left = 0, right = chip.ownerDocument.documentElement.clientWidth;
  for (let box = chip.parentElement; box; box = box.parentElement) {
    if (view.getComputedStyle(box).overflowX === 'visible') continue;
    const rect = box.getBoundingClientRect();
    left = Math.max(left,rect.left+box.clientLeft);
    right = Math.min(right,rect.left+box.clientLeft+box.clientWidth);
  }
  return {left,right};
}
export function placeSaveTip(chip) {
  const tip = chip?.querySelector('.save-state-message');
  if (!tip) return;
  tip.style.translate = ''; tip.style.maxWidth = '';
  if (!chip.matches(':hover,:focus')) return;
  const gap = 4, {left,right} = clipBounds(chip);
  let rect = tip.getBoundingClientRect();
  if (rect.width > right-left-gap*2) { tip.style.maxWidth = `${Math.max(0,right-left-gap*2)}px`; rect = tip.getBoundingClientRect(); }
  const shift = rect.left < left+gap ? left+gap-rect.left : rect.right > right-gap ? right-gap-rect.right : 0;
  if (shift) tip.style.translate = `${shift}px 0`;
}
export function fitSaveTip(chip) {
  if (!chip) return () => {};
  const view = chip.ownerDocument.defaultView, place = () => placeSaveTip(chip);
  chip.dataset.fitTip = '';
  for (const type of ['pointerenter','focus','pointerleave','blur']) chip.addEventListener(type,place);
  view.addEventListener('resize',place);
  return () => view.removeEventListener('resize',place);
}