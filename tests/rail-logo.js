// The decorative Story mark sits first in the rail, above HOME, and never overlaps or widens the page.
export const railLogoProblems=`(()=>{
  const rail=document.querySelector('.rail'),logo=rail.firstElementChild,home=document.querySelector('#home-button'),nav=document.querySelector('#customer-nav');
  const size=innerWidth<=760?30:36,r=rail.getBoundingClientRect(),l=logo.getBoundingClientRect(),h=home.getBoundingClientRect(),n=nav.getBoundingClientRect(),bad=[];
  if(!logo.matches('img.rail-logo[alt=""][aria-hidden=true]'))bad.push('first rail child is '+logo.outerHTML.slice(0,60));
  if(!logo.complete||!logo.naturalWidth)bad.push('image not loaded');
  if(l.width!==size||l.height!==size)bad.push('size '+l.width+'x'+l.height);
  if(Math.abs(l.left+l.width/2-(r.left+r.width/2))>.5)bad.push('not centered');
  if(l.top<r.top||l.bottom>h.top)bad.push('overlaps HOME');
  if(h.bottom>n.top)bad.push('HOME overlaps customers');
  if(getComputedStyle(logo).pointerEvents!=='none')bad.push('interactive');
  if(document.documentElement.scrollWidth>innerWidth)bad.push('horizontal scroll');
  return bad;
})()`;
