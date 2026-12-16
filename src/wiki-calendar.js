import { attr, getLocale, t, ui } from './i18n.js';
import { isWikiDate, shiftWikiDate, wikiDayPages, wikiDayTags, wikiWeekGrid, wikiWeeksToReveal } from './wiki-model.js';

const utc = date=>new Date(`${date}T00:00:00Z`);
const format = (date,options)=>new Intl.DateTimeFormat(getLocale() === 'zh' ? 'zh-CN' : 'en-US',{timeZone:'UTC',...options}).format(utc(date));
const monthNumber = date=>Number(date.slice(5,7));
const dayNumber = date=>Number(date.slice(8,10));
const weekday = date=>utc(date).getUTCDay();
export const wikiWeekdayShort = date=>format(date,{weekday:'short'});

export function wikiMonthTitle(date) {
  return getLocale() === 'zh' ? `${date.slice(0,4)}年${monthNumber(date)}月` : format(date,{month:'long',year:'numeric'});
}
export function wikiMonthStart(date) {
  return getLocale() === 'zh' ? `${monthNumber(date)}月` : format(date,{month:'short'});
}
export function wikiDayTitle(date) {
  return getLocale() === 'zh' ? `${monthNumber(date)}月${dayNumber(date)}日` : format(date,{month:'short',day:'numeric'});
}

// A 42-day grid that scrolls by whole weeks. The 42 day buttons are created once and reused in place,
// so a tap that ends a swipe still lands on a button.
export function createWikiCalendar({slot,getIndex,today,openPage,openNew,readOnly=false,folded=false}) {
  const doc = slot.ownerDocument, listeners = new AbortController();
  const on = (element,type,handler,options={})=>element.addEventListener(type,handler,{...options,signal:listeners.signal});
  slot.innerHTML = `
    <div class="wiki-cal-head">
      <h3 class="wiki-cal-label">${ui('wiki.cal.title')}</h3>
      <button type="button" class="wiki-cal-fold" aria-expanded="true"><svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m4 6 4 4 4-4"/></svg></button>
      <span class="wiki-cal-month"></span>
      <button type="button" class="wiki-cal-today" ${attr('title','wiki.cal.todayHint')}>${ui('wiki.cal.today')}</button>
    </div>
    <div class="wiki-cal-body">
      <div class="wiki-cal-weekdays" aria-hidden="true"></div>
      <div class="wiki-cal-grid" role="group" ${attr('aria-label','wiki.cal.grid')} ${attr('title','wiki.cal.gridHint')}></div>
      <section class="wiki-cal-list" hidden></section>
    </div>`;
  const find = selector=>slot.querySelector(selector);
  const foldButton = find('.wiki-cal-fold'), month = find('.wiki-cal-month'), todayButton = find('.wiki-cal-today');
  const weekdays = find('.wiki-cal-weekdays'), grid = find('.wiki-cal-grid'), list = find('.wiki-cal-list');
  const days = Array.from({length:42},()=>{
    const day = doc.createElement('button');
    day.type = 'button'; day.className = 'wiki-cal-day';
    grid.append(day);
    return day;
  });
  let center = today(), active = center, selected = null, listOpen = false, isFolded = !!folded, weekdayKey;

  function make(tag,className,text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function set(node,name,value) {
    if (value === null || value === undefined || value === false) { if (node.hasAttribute(name)) node.removeAttribute(name); }
    else if (node.getAttribute(name) !== String(value)) node.setAttribute(name,String(value));
  }
  function paintDay(node,date,row,pagesOnDay,{focusMonth,todayValue}) {
    const tags = wikiDayTags(pagesOnDay), first = dayNumber(date) === 1;
    const label = first ? wikiMonthStart(date) : String(dayNumber(date));
    set(node,'data-date',date); set(node,'data-row',row);
    set(node,'data-other-month',date.slice(0,7) !== focusMonth && '');
    set(node,'aria-pressed',String(date === selected));
    set(node,'aria-current',date === todayValue && 'date');
    set(node,'tabindex',date === active ? 0 : -1);
    const full = format(date,{dateStyle:'full'}), count = pagesOnDay.length;
    set(node,'aria-label',count === 0 ? full : t(count === 1 ? 'wiki.cal.dayWithPage' : 'wiki.cal.dayWithPages',{date:full,count}));
    set(node,'title',count ? wikiDayPages(pagesOnDay).map(page=>`${page.time ?? t('wiki.cal.allDay')} ${page.title}`).join('\n') : null);
    const key = `${label}|${first}|${tags.join(',')}`;
    if (node.dataset.key === key) return;
    node.dataset.key = key;
    const number = make('span',first ? 'wiki-cal-number wiki-cal-month-start' : 'wiki-cal-number',label);
    const dots = make('span','wiki-cal-dots');
    for (const tag of tags) { const dot = make('i'); dot.dataset.tag = tag; dots.append(dot); }
    node.replaceChildren(number,dots);
  }
  function paintList(byDate) {
    if (!listOpen || !selected) { list.hidden = true; list.replaceChildren(); return; }
    const pagesOnDay = wikiDayPages(byDate.get(selected)), count = pagesOnDay.length, date = wikiDayTitle(selected);
    const key = count === 0 ? 'wiki.cal.dayHeadingNone' : count === 1 ? 'wiki.cal.dayHeadingOne' : 'wiki.cal.dayHeading';
    const heading = make('h4','wiki-cal-list-heading',t(key,{date,count}));
    const items = pagesOnDay.map(page=>{
      const item = make('button','wiki-cal-item');
      item.type = 'button'; item.dataset.id = page.id; item.dataset.tag = page.tag; item.title = page.title;
      item.append(make('i','wiki-cal-item-dot'),make('span','wiki-cal-item-time',page.time ?? t('wiki.cal.allDay')),make('span','wiki-cal-item-title',page.title));
      return item;
    });
    const children = [heading,...items];
    if (!readOnly) {
      const add = make('button','wiki-cal-add',t('wiki.cal.newOnDay'));
      add.type = 'button'; add.dataset.date = selected;
      children.push(add);
    }
    list.setAttribute('aria-label',t('wiki.cal.dayList'));
    list.replaceChildren(...children); list.hidden = false;
  }
  function paintChrome() {
    const key = t('wiki.cal.weekdays');
    if (key !== weekdayKey) {
      weekdayKey = key;
      weekdays.replaceChildren(...key.split(',').map(name=>make('span','',name)));
    }
    slot.dataset.folded = String(isFolded);
    const foldLabel = t(isFolded ? 'wiki.cal.show' : 'wiki.cal.hide');
    set(foldButton,'aria-label',foldLabel); set(foldButton,'title',foldLabel);
    set(foldButton,'aria-expanded',String(!isFolded));
  }
  function render() {
    const byDate = getIndex()?.byDate ?? new Map(), dates = wikiWeekGrid(center), todayValue = today();
    const focused = grid.contains(doc.activeElement);
    if (!isWikiDate(active)) active = center;
    const weeks = wikiWeeksToReveal(center,active);
    if (weeks) active = shiftWikiDate(active,-weeks*7) ?? center;
    paintChrome();
    month.textContent = wikiMonthTitle(center);
    const focusMonth = center.slice(0,7);
    dates.forEach((date,index)=>paintDay(days[index],date,Math.floor(index/7)+1,byDate.get(date) ?? [],{focusMonth,todayValue}));
    paintList(byDate);
    if (focused) focusActive();
  }
  function focusActive() { days.find(day=>day.dataset.date === active)?.focus({preventScroll:true}); }
  function stepWeeks(count) {
    const next = shiftWikiDate(center,count*7);
    if (!next) return;
    center = next; render();
  }
  function centerOn(date,{select=true}={}) {
    if (!isWikiDate(date)) return;
    center = date; active = date; listOpen = false;
    if (select) selected = date;
    render();
  }
  function pick(date) {
    if (selected === date) { selected = null; listOpen = false; active = date; render(); return; }
    selected = date; active = date;
    const pagesOnDay = getIndex()?.byDate.get(date) ?? [];
    listOpen = pagesOnDay.length !== 1;
    render();
    if (pagesOnDay.length === 1) openPage(pagesOnDay[0].id);
  }
  function setFolded(next) { isFolded = !!next; paintChrome(); }
  const rowHeight = ()=>(days[0].getBoundingClientRect().height || 26)+1;

  on(foldButton,'click',()=>setFolded(!isFolded));
  on(todayButton,'click',()=>centerOn(today()));
  on(grid,'click',event=>{
    const day = event.target.closest?.('.wiki-cal-day');
    if (day && grid.contains(day)) pick(day.dataset.date);
  });
  on(list,'click',event=>{
    const item = event.target.closest?.('.wiki-cal-item, .wiki-cal-add');
    if (!item) return;
    if (item.classList.contains('wiki-cal-add')) openNew({tag:'event',date:item.dataset.date});
    else openPage(item.dataset.id);
  });
  on(grid,'focusin',event=>{
    const day = event.target.closest?.('.wiki-cal-day');
    if (!day || day.dataset.date === active) return;
    active = day.dataset.date;
    for (const node of days) node.setAttribute('tabindex',node === day ? 0 : -1);
  });
  const moves = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};
  on(grid,'keydown',event=>{
    if (event.ctrlKey || event.metaKey) return;
    if (event.altKey) {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault(); stepWeeks(event.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    let next;
    if (event.key in moves) next = shiftWikiDate(active,moves[event.key]);
    else if (event.key === 'Home') next = shiftWikiDate(active,-weekday(active));
    else if (event.key === 'End') next = shiftWikiDate(active,6-weekday(active));
    else return;
    event.preventDefault();
    if (!next) return;
    const weeks = wikiWeeksToReveal(center,next);
    if (weeks) center = shiftWikiDate(center,weeks*7) ?? center;
    active = next; render(); focusActive();
  });
  let wheelSum = 0, wheelAt = -Infinity;
  on(grid,'wheel',event=>{
    if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    event.preventDefault();
    if (event.deltaMode) { wheelSum = 0; wheelAt = event.timeStamp; stepWeeks(Math.sign(event.deltaY)); return; }
    if (event.timeStamp-wheelAt > 250 || Math.sign(wheelSum) === -Math.sign(event.deltaY)) wheelSum = 0;
    wheelAt = event.timeStamp; wheelSum += event.deltaY;
    if (Math.abs(wheelSum) >= rowHeight()) { const step = Math.sign(wheelSum); wheelSum = 0; stepWeeks(step); }
  },{passive:false});
  let touchY = null, touchSum = 0;
  on(grid,'touchstart',event=>{
    touchSum = 0; touchY = event.touches.length === 1 ? event.touches[0].clientY : null;
  },{passive:true});
  on(grid,'touchmove',event=>{
    if (touchY === null || event.touches.length !== 1) return;
    event.preventDefault();
    const y = event.touches[0].clientY, row = rowHeight();
    touchSum += touchY-y; touchY = y;
    while (Math.abs(touchSum) >= row) { const step = Math.sign(touchSum); touchSum -= step*row; stepWeeks(step); }
  },{passive:false});
  for (const type of ['touchend','touchcancel']) on(grid,type,()=>{ touchY = null; touchSum = 0; },{passive:true});

  render();
  return {
    refresh:render,
    center:date=>centerOn(date),
    today:()=>centerOn(today()),
    stepWeeks,
    setFolded,
    followDefaultFold(next) { setFolded(next); },
    get folded() { return isFolded; },
    get centerDate() { return center; },
    get selectedDate() { return selected; },
    destroy() { listeners.abort(); slot.replaceChildren(); }
  };
}
