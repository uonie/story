export const FULLSCREEN_CLASS='app-fullscreen';
export const FULLSCREEN_ICON='<svg class="fullscreen-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="fullscreen-enter" d="M3 8V3h5M12 3h5v5M17 12v5h-5M8 17H3v-5"/><path class="fullscreen-exit" d="M8 3v5H3M17 8h-5V3M12 17v-5h5M3 12h5v5"/></svg>';

// The root class drives the layout; the Fullscreen API only hides the browser chrome when it is available.
// iPhone browsers have no element fullscreen, so there the class alone fills the window.
export function createFullscreen(doc=globalThis.document) {
  const root=doc.documentElement, listeners=new Set();
  let active=false, native=false;
  const element=()=>doc.fullscreenElement??doc.webkitFullscreenElement??null;
  const set=next=>{
    if(next===active)return;
    active=next;root.classList.toggle(FULLSCREEN_CLASS,next);
    for(const listener of listeners)listener(next);
  };
  const changed=()=>{
    if(element()){native=true;set(true);}
    else if(native){native=false;set(false);}
  };
  doc.addEventListener('fullscreenchange',changed);
  doc.addEventListener('webkitfullscreenchange',changed);
  doc.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||!active||native||event.defaultPrevented)return;
    if(event.target?.closest?.('input,textarea,select,dialog,[contenteditable],details[open]'))return;
    event.preventDefault();exit();
  });
  function enter() {
    set(true);
    const request=root.requestFullscreen||root.webkitRequestFullscreen;
    if(!request||element())return;
    try {
      const result=request.call(root,{navigationUI:'hide'});
      result?.catch?.(()=>{});
    }catch{}
  }
  function exit() {
    const wasNative=native||!!element();
    native=false;set(false);
    if(!wasNative||!element())return;
    const leave=doc.exitFullscreen||doc.webkitExitFullscreen;
    try {leave?.call(doc)?.catch?.(()=>{});}catch{}
  }
  return {
    enter,exit,
    toggle:()=>active?exit():enter(),
    isActive:()=>active,
    isNative:()=>native,
    onChange(listener){listeners.add(listener);return ()=>listeners.delete(listener);},
  };
}

let shared;
export const appFullscreen=()=>shared||=createFullscreen();
