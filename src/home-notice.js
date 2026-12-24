import { attr, ui } from './i18n.js';

// Hosted-only confidentiality banner shown above the HOME overview. Button names are interpolated from the real
// share labels so the guidance always matches what users click.
const share = {share:{key:'share.button'}}, accept = {accept:{key:'share.accept'}};
const svg = body => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`;
const icons = {
  private:svg('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.5" r="1.4"/>'),
  shared:svg('<circle cx="8.5" cy="8.5" r="3"/><path d="M3 19a5.5 5.5 0 0 1 11 0"/><path d="M15 9h6m-2.5-2.5L21 9l-2.5 2.5"/>'),
  disclose:svg('<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>'),
  you:svg('<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>'),
  invite:svg('<path d="M4 6h16v12H4z"/><path d="M4 7l8 6 8-6"/>'),
  accept:svg('<circle cx="12" cy="12" r="9"/><path d="M7.5 12.5l3 3 6-6.5"/>'),
  view:svg('<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>')
};
const shield = `<svg class="home-notice-shield" viewBox="0 0 48 56" aria-hidden="true" focusable="false"><path class="home-notice-shield-body" d="M24 2 44 9.5v16c0 13.2-8.4 23.6-20 28.5C12.4 49.1 4 38.7 4 25.5v-16z"/><path class="home-notice-shield-edge" d="M24 7.5 39 13.2v12.3c0 10.2-6.2 18.6-15 22.8-8.8-4.2-15-12.6-15-22.8V13.2z"/><rect class="home-notice-lock" x="16.5" y="25" width="15" height="12" rx="2.2"/><path class="home-notice-shackle" d="M19.5 25v-3.2a4.5 4.5 0 0 1 9 0V25"/><circle class="home-notice-keyhole" cx="24" cy="30.5" r="1.7"/></svg>`;
const point = (name,params = {}) => `<li class="home-notice-point home-notice-${name}">${icons[name]}<p><strong>${ui(`home.notice.${name}Title`)}</strong>${ui(`home.notice.${name}Text`,params)}</p></li>`;
const step = (name,key,params = {}) => `<li class="home-notice-step home-notice-step-${name}">${icons[name]}${ui(key,params)}</li>`;

export function homeNotice() {
  return `<section class="home-notice" role="note" ${attr('aria-label','home.notice.label')}>${shield}<div class="home-notice-body">`
    + `<p class="home-notice-eyebrow" lang="en">${ui('home.notice.eyebrow')}</p><h2 class="home-notice-title">${ui('home.notice.title')}</h2>`
    + `<p class="home-notice-lead">${ui('home.notice.lead')}</p>`
    + `<ul class="home-notice-points">${point('private')}${point('shared',{...share,...accept})}${point('disclose')}</ul>`
    + `<ol class="home-notice-flow" ${attr('aria-label','home.notice.flow')}>${step('you','home.notice.stepYou')}${step('invite','home.notice.stepInvite',share)}`
    + `${step('accept','home.notice.stepAccept',accept)}${step('view','home.notice.stepView')}</ol></div></section>`;
}
