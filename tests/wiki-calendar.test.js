import assert from 'node:assert/strict';
import test from 'node:test';
import { setLocale } from '../src/i18n.js';
import { wikiDayTitle, wikiMonthStart, wikiMonthTitle } from '../src/wiki-calendar.js';
import { shiftWikiDate, taggedWiki, wikiDayPages, wikiDayTags, wikiWeekGrid, wikiWeeksToReveal } from '../src/wiki-model.js';

const at = '2026-03-17T02:03:04.567Z';
const page = (id,fields={}) => ({id,parentId:null,title:id,markdown:'',createdAt:at,updatedAt:at,...fields});

test('the week grid is 42 consecutive days from a Sunday with the centre week in row 4',()=>{
  for (const center of ['2026-12-16','2026-12-13','2026-12-19','2024-02-29','2027-01-01']) {
    const grid = wikiWeekGrid(center);
    assert.equal(grid.length,42);
    assert.equal(new Date(`${grid[0]}T00:00:00Z`).getUTCDay(),0,'starts on Sunday');
    for (let index = 1; index < 42; index++) assert.equal(grid[index],shiftWikiDate(grid[index-1],1),'continuous across months');
    assert.equal(Math.floor(grid.indexOf(center)/7),3,`${center} sits in the fourth row`);
  }
  assert.deepEqual(wikiWeekGrid('2026-02-30'),[]);
  assert.equal(shiftWikiDate('2026-12-31',1),'2027-01-01');
  assert.equal(shiftWikiDate('2024-03-01',-1),'2024-02-29');
  assert.equal(shiftWikiDate('nope',1),null);
});

test('keyboard focus leaving the 42 days moves the grid by the fewest weeks',()=>{
  const center = '2026-12-16', grid = wikiWeekGrid(center);
  assert.equal(wikiWeeksToReveal(center,grid[0]),0);
  assert.equal(wikiWeeksToReveal(center,grid[41]),0);
  assert.equal(wikiWeeksToReveal(center,shiftWikiDate(grid[0],-1)),-1);
  assert.equal(wikiWeeksToReveal(center,shiftWikiDate(grid[41],1)),1);
  assert.equal(wikiWeeksToReveal(center,shiftWikiDate(grid[41],15)),3);
  assert.equal(wikiWeeksToReveal(center,shiftWikiDate(grid[0],-8)),-2);
});

test('day dots follow the fixed M/E/I order with at most one per tag; the day list is sorted by time',()=>{
  const pages = [
    page('i',{tag:'incident',date:'2026-05-05'}),
    page('e2',{tag:'event',date:'2026-05-05',time:'08:00'}),
    page('m',{tag:'meeting',date:'2026-05-05',time:'10:00'}),
    page('e1',{tag:'event',date:'2026-05-05',time:'10:00'}),
    page('plain',{date:'2026-05-05'})
  ];
  const day = taggedWiki(pages).byDate.get('2026-05-05');
  assert.deepEqual(wikiDayTags(day),['meeting','event','incident']);
  assert.deepEqual(wikiDayTags(day.filter(item=>item.tag !== 'meeting')),['event','incident']);
  assert.deepEqual(wikiDayTags(undefined),[]);
  assert.deepEqual(wikiDayPages(day).map(item=>item.id),['i','e2','m','e1'],'all-day first, then time, then M/E/I');
});

test('month titles, month starts and day titles follow the locale',()=>{
  try {
    setLocale('en');
    assert.equal(wikiMonthTitle('2026-09-15'),'September 2026');
    assert.equal(wikiMonthStart('2026-09-01'),'Sep');
    assert.equal(wikiDayTitle('2026-12-05'),'Dec 5');
    setLocale('zh');
    assert.equal(wikiMonthTitle('2026-12-15'),'2026年12月');
    assert.equal(wikiMonthStart('2026-09-01'),'9月');
    assert.equal(wikiDayTitle('2026-12-05'),'12月5日');
  } finally { setLocale('en'); }
});
