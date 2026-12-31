import { PALETTE, MIN_WIDTH, MAX_WIDTH, WIDTH } from './model.js';
import { t } from './i18n.js';

// One lattice for position, size and spacing, so neighbouring cards always line up.
export const KNOW_ME_GRID = 12;
export const KNOW_ME_SIZE_GRID = KNOW_ME_GRID;
export const KNOW_ME_GAP = KNOW_ME_GRID;
// Boards saved on the earlier 8px lattice stay put; only tighter cards are pushed to the full gap.
export const KNOW_ME_LEGACY_GAP = 8;
// Saved cards keep the shared 160..640 range; NOTE gestures and new cards use the lattice-aligned subset.
export const KNOW_ME_MIN_WIDTH = Math.ceil(MIN_WIDTH/KNOW_ME_GRID)*KNOW_ME_GRID;
export const KNOW_ME_MAX_WIDTH = Math.floor(MAX_WIDTH/KNOW_ME_GRID)*KNOW_ME_GRID;
export const KNOW_ME_DEFAULT_WIDTH = Math.round(WIDTH/KNOW_ME_GRID)*KNOW_ME_GRID;
// Neighbour edges within half a grid step win over the lattice so gaps stay exact.
export const KNOW_ME_SNAP = KNOW_ME_GRID/2;
export const KNOW_ME_MIN_HEIGHT = 120;
export const KNOW_ME_MAX_HEIGHT = 200080;
export const KNOW_ME_MAX_POSITION = 1000000;
export const KNOW_ME_MAX_CARDS = 500;
export const KNOW_ME_MAX_TITLE = 100;
export const KNOW_ME_MAX_CONTENT = 10000;
export const KNOW_ME_BACKGROUNDS = Object.freeze(['matrix','white','dots','gray']);
const fields = new Set(['id','title','content','color','x','y','width','height']);
const colors = new Set(PALETTE.map(color=>color.value));
const snap = value => Math.max(0,Math.round(value/KNOW_ME_GRID)*KNOW_ME_GRID);
const ceilGrid = value => Math.ceil(value/KNOW_ME_GRID)*KNOW_ME_GRID;
const visualOrder = (a,b) => a.y-b.y || a.x-b.x;
const nextX = card => card.x+card.width+KNOW_ME_GAP;
const nextY = card => card.y+card.height+KNOW_ME_GAP;

function magnet(raw,candidates,fallback) {
  let best = fallback, distance = Infinity;
  for (const value of candidates) {
    const delta = Math.abs(value-raw);
    if (delta<=KNOW_ME_SNAP && delta<distance) { best = value; distance = delta; }
  }
  return best;
}

// Drop a moved card onto a neighbour's edge or exact gap when close, else onto the lattice.
export function snapKnowMeMove(card,others) {
  const xs = others.flatMap(o=>[o.x,nextX(o),o.x-KNOW_ME_GAP-card.width,o.x+o.width-card.width]).filter(x=>x>=0);
  const ys = others.flatMap(o=>[o.y,nextY(o),o.y-KNOW_ME_GAP-card.height,o.y+o.height-card.height]).filter(y=>y>=0);
  return {x:magnet(card.x,xs,snap(card.x)),y:magnet(card.y,ys,snap(card.y))};
}

// Resize so the right/bottom edge meets a neighbour's edge, size or gap when close, else the lattice.
export function snapKnowMeResize(card,others,minHeight=KNOW_ME_MIN_HEIGHT) {
  const fitsWidth = width => width>=KNOW_ME_MIN_WIDTH && width<=KNOW_ME_MAX_WIDTH;
  const lowest = Math.max(KNOW_ME_MIN_HEIGHT,minHeight);
  const fitsHeight = height => height>=lowest && height<=KNOW_ME_MAX_HEIGHT;
  const widths = others.flatMap(o=>[o.width,o.x+o.width-card.x,o.x-KNOW_ME_GAP-card.x]).filter(fitsWidth);
  const heights = others.flatMap(o=>[o.height,o.y+o.height-card.y,o.y-KNOW_ME_GAP-card.y]).filter(fitsHeight);
  const width = Math.max(KNOW_ME_MIN_WIDTH,Math.min(KNOW_ME_MAX_WIDTH,snap(card.x+card.width)-card.x));
  const height = Math.min(KNOW_ME_MAX_HEIGHT,ceilGrid(card.y+Math.max(lowest,card.height))-card.y);
  return {width:magnet(card.width,widths,width),height:magnet(Math.max(lowest,card.height),heights,height)};
}
export function validateKnowMeCards(input) {
  if (!Array.isArray(input) || input.length > KNOW_ME_MAX_CARDS) throw new Error(t('信息卡片列表无效，最多 {max} 张。',{max:KNOW_ME_MAX_CARDS}));
  const ids = new Set();
  return input.map(card=>{
    if (!card || typeof card !== 'object' || Array.isArray(card) || Object.keys(card).some(key=>!fields.has(key))) {
      throw new Error(t('信息卡片字段无效。'));
    }
    if (typeof card.id !== 'string' || !card.id.trim() || card.id.length > 100) throw new Error(t('信息卡片 ID 无效。'));
    if (ids.has(card.id)) throw new Error(t('信息卡片 ID 重复。'));
    ids.add(card.id);
    if (typeof card.title !== 'string' || card.title.length > KNOW_ME_MAX_TITLE || /[\r\n]/.test(card.title)) {
      throw new Error(t('信息卡片标题必须为单行，最多 {max} 字。',{max:KNOW_ME_MAX_TITLE}));
    }
    if (typeof card.content !== 'string' || card.content.length > KNOW_ME_MAX_CONTENT) {
      throw new Error(t('信息卡片内容最多 {max} 字。',{max:KNOW_ME_MAX_CONTENT}));
    }
    if (typeof card.color !== 'string' || !colors.has(card.color.toUpperCase())) throw new Error(t('颜色必须使用预设色卡中的有效颜色。'));
    if (![card.x,card.y,card.width,card.height].every(Number.isFinite) ||
      Math.abs(card.x) > KNOW_ME_MAX_POSITION || Math.abs(card.y) > KNOW_ME_MAX_POSITION ||
      card.width < MIN_WIDTH || card.width > MAX_WIDTH ||
      card.height < KNOW_ME_MIN_HEIGHT || card.height > KNOW_ME_MAX_HEIGHT) {
      throw new Error(t('信息卡片位置和尺寸无效。'));
    }
    return {...card,color:card.color.toUpperCase()};
  });
}

export function knowMeOverlaps(a,b,gap=KNOW_ME_GAP) {
  return a.x < b.x+b.width+gap && a.x+a.width+gap > b.x &&
    a.y < b.y+b.height+gap && a.y+a.height+gap > b.y;
}

// Keep the edited card anchored; use another column only when downward space runs out.
export function layoutKnowMe(cards,priorityId=null,{snapToGrid=true}={}) {
  const result = validateKnowMeCards(cards), placed = [];
  const order = priorityId ? [...result.filter(card=>card.id===priorityId),...result.filter(card=>card.id!==priorityId)] : result;
  const placeEdge = snapToGrid ? ceilGrid : value=>value;
  for (const card of order) {
    let collisions;
    while ((collisions = placed.filter(other=>knowMeOverlaps(card,other,KNOW_ME_LEGACY_GAP))).length) {
      // Push exactly one gap below the blocker so stacked neighbours keep the shared spacing.
      const top = Math.max(...collisions.map(nextY));
      if (top <= KNOW_ME_MAX_POSITION) { card.y = top; continue; }
      const columns = [...new Set([0,...placed.map(other=>placeEdge(nextX(other)))])]
        .filter(x=>x<=KNOW_ME_MAX_POSITION).sort((a,b)=>a-b);
      let available = null;
      for (const x of columns) {
        const candidate = {...card,x,y:0};
        let blockers;
        while ((blockers = placed.filter(other=>knowMeOverlaps(candidate,other,KNOW_ME_LEGACY_GAP))).length) {
          candidate.y = placeEdge(Math.max(...blockers.map(nextY)));
          if (candidate.y > KNOW_ME_MAX_POSITION) break;
        }
        if (candidate.y <= KNOW_ME_MAX_POSITION) { available = candidate; break; }
      }
      if (!available) throw new Error(t('信息卡片位置和尺寸无效。'));
      card.x = available.x; card.y = available.y;
    }
    placed.push(card);
  }
  return validateKnowMeCards(result);
}

// `sorted` lets pack reuse one visual-order index instead of re-sorting every card per slot.
function findSlot(cards,width,height,availableWidth,left=0,after=null,sorted=null) {
  const right = Math.min(KNOW_ME_MAX_POSITION,left+Math.max(availableWidth-width,0));
  if (left>right) return null;
  const positions = [...new Set([left,...cards.map(nextX).filter(x=>x>=left&&x<=right)])].sort((a,b)=>a-b);
  const obstacles = sorted?.cards ?? [...cards].sort(visualOrder);
  const earliest = Math.max(0,after?.y ?? 0);
  // Cards ending at or above `earliest` can never move y (y only grows from there), so skip them.
  const tallest = sorted?.tallest ?? Math.max(0,...cards.map(card=>card.height));
  const first = lowerBound(obstacles,earliest-tallest-KNOW_ME_GAP);
  let best = null;
  for (const x of positions) {
    const overlapsX = card => x<nextX(card) && x+width+KNOW_ME_GAP>card.x;
    let y = earliest;
    // At a wrap, consider the lowest occupied edge here, not the tallest card in the row.
    // Starting to the left on the same line would put this card before its predecessor.
    if (after && x<after.x && after.y>=0) {
      y = nextY(after);
      for (let i = first; i<obstacles.length; i++) {
        const card = obstacles[i];
        if (card.y>earliest) break;
        const bottom = nextY(card);
        if (bottom>earliest && overlapsX(card)) y = Math.min(y,bottom);
      }
    }
    for (let i = first; i<obstacles.length; i++) {
      const card = obstacles[i];
      if (y+height+KNOW_ME_GAP<=card.y) break;
      if (y<nextY(card) && overlapsX(card)) y = nextY(card);
    }
    if (y<=KNOW_ME_MAX_POSITION && (!best || y<best.y)) best = {x,y};
    if (best?.y===earliest) break;
  }
  return best;
}

function lowerBound(cards,y) {
  let low = 0, high = cards.length;
  while (low<high) { const middle = (low+high)>>1; if (cards[middle].y<=y) low = middle+1; else high = middle; }
  return low;
}

function pack(cards,width,anchor=null) {
  const placed = anchor ? [anchor] : [];
  const sorted = {cards:[...placed],tallest:anchor?.height ?? 0};
  let left = 0, after = null, farthest = anchor ? nextX(anchor) : 0;
  for (const card of cards) {
    if (card===anchor) continue;
    let slot = findSlot(placed,card.width,card.height,width,left,after,sorted);
    if (!slot) {
      left = Math.max(0,farthest);
      slot = findSlot([],card.width,card.height,width,left);
    }
    if (!slot) throw new Error(t('信息卡片位置和尺寸无效。'));
    Object.assign(card,slot);
    after = card;
    placed.push(card);
    // Insert after equal keys, matching the stable sort findSlot would otherwise perform.
    let index = sorted.cards.length;
    while (index>0 && visualOrder(sorted.cards[index-1],card)>0) index--;
    sorted.cards.splice(index,0,card);
    sorted.tallest = Math.max(sorted.tallest,card.height);
    farthest = Math.max(farthest,nextX(card));
  }
}

export function responsiveKnowMeLayout(cards,availableWidth,priorityId=null,measureHeight=card=>card.height) {
  const width = Math.max(MIN_WIDTH,availableWidth);
  const source = validateKnowMeCards(cards);
  const fits = source.every(card=>card.x>=0&&card.y>=0&&card.x+card.width<=width);
  for (const card of source) {
    card.width = Math.min(card.width,width);
    card.height = Math.max(card.height,measureHeight(card));
  }
  if (fits) return layoutKnowMe(source,priorityId,{snapToGrid:false});
  const anchor = source.find(card=>card.id===priorityId&&card.x>=0&&card.y>=0&&card.x+card.width<=width);
  pack([...source].sort(visualOrder),width,anchor);
  return validateKnowMeCards(source);
}

export function knowMeNextSlot(cards,availableWidth,width=28,height=28) {
  const last = cards.reduce((after,card)=>!after||visualOrder(after,card)<0 ? card : after,null);
  const slot = findSlot(cards,width,height,availableWidth,0,last) ??
    findSlot([],width,height,availableWidth,Math.max(0,...cards.map(nextX))) ??
    findSlot(cards,width,height,availableWidth);
  if (!slot) throw new Error(t('信息卡片位置和尺寸无效。'));
  return {...slot,width,height};
}

export function arrangeKnowMeCards(cards,availableWidth,visualCards=cards,measureHeight=card=>card.height) {
  const source = validateKnowMeCards(cards), positions = new Map(validateKnowMeCards(visualCards).map(card=>[card.id,card]));
  if (!Number.isFinite(availableWidth) || availableWidth<=0) throw new Error(t('信息卡片位置和尺寸无效。'));
  // Legacy cards are rounded up onto the lattice so arranged cards share edges and gaps.
  const fitHeight = height=>Math.min(KNOW_ME_MAX_HEIGHT,ceilGrid(height));
  const aligned = source.map(card=>({...card,width:Math.min(KNOW_ME_MAX_WIDTH,ceilGrid(card.width)),height:fitHeight(card.height)}));
  const measured = aligned.map(card=>({...card,height:fitHeight(Math.max(card.height,measureHeight(card)))}));
  pack([...measured].sort((a,b)=>visualOrder(positions.get(a.id)??a,positions.get(b.id)??b)),availableWidth);
  return validateKnowMeCards(aligned.map((card,index)=>({...card,x:measured[index].x,y:measured[index].y})));
}
