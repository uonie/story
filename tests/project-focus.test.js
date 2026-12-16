import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseFocusDate,focusCardDate,focusCardOverdue,groupFocusBoard,moveFocusCard,reorderFocusColumns,parseFocusTags,resizeFocusPackage,focusBoardLayout,focusCardInsertion,focusColumnColor,focusTrackCounts,focusTrackOverview,summarizeFocusTracks,focusItemState,sortFocusStates,updateFocusComment,sortFocusComments} from '../src/project-focus.js';

const item = (id,boardRole,parentId=null,order=0,columnId='todo') => ({id,boardRole,parentId,order,columnId,completed:columnId==='done',name:id,date:'2028-02-29',endDate:'',detail:'旧内容',tags:[],boardCollapsed:false});
const columns = ['todo','doing','done','custom'].map((id,order) => ({id,name:id,order}));

test('column markers use status defaults and validated shared custom colors',() => {
  assert.deepEqual(columns.map(focusColumnColor),['#22C55E','#3B82F6','#94A3B8','#3B82F6']);
  const custom = {id:'custom',color:'#abcdef'};
  assert.equal(focusColumnColor(custom),'#ABCDEF');
  assert.equal(custom.color,'#abcdef');
  for (const color of ['red','#abc','url(x)',null,42]) assert.throws(()=>focusColumnColor({id:'custom',color}),/颜色/);
});

test('B retains independent, compact completion and overdue states',() => {
  const today = '2028-03-01', lane = {...item('lane','lane'),endDate:'2028-02-29'};
  assert.equal(focusItemState(lane,today),'overdue');
  assert.equal(focusItemState({...lane,completed:true},today),'completed');
  assert.equal(focusItemState({...lane,columnId:'done'},today),'overdue','a lane does not inherit completion from its column');
  assert.equal(focusItemState({...lane,endDate:'',date:'2000-01-01'},today),'','a legacy milestone is not a deadline');
  assert.equal(focusItemState({...lane,endDate:today},today),'');
  assert.equal(focusItemState({...lane,endDate:'2028-03-02'},today),'');
  assert.equal(focusItemState({...lane,progress:'in-progress'},today),'');
  assert.equal(focusItemState({...lane,progress:'overdue',endDate:''},today),'overdue');
  assert.equal(focusItemState({...lane,progress:'auto',columnId:'done'},today),'overdue');
  assert.equal(focusItemState({...lane,progress:'auto',columnId:'done',endDate:''},today),'');
});

test('a Track signals active work only from C cards in the built-in doing column',() => {
  const lane = {...item('lane','lane',null,0,'doing'),progress:'in-progress'};
  const custom = {...item('review','card','lane',1,'custom'),progress:'in-progress'};
  const completed = {...item('done','card','lane',2,'done'),progress:'in-progress'};
  const counts = workPackages=>focusTrackCounts({boardColumns:columns,workPackages});
  assert.equal(counts([lane,custom,completed]).doing,0);
  const nested = {...item('nested','card','review',3,'doing'),progress:'completed',endDate:'2020-01-01'};
  assert.equal(counts([lane,custom,completed,nested]).doing,1);
});

test('workspace totals count C cards across collapsed boards and group only occupied custom columns',() => {
  const lane = {...item('lane','lane'),boardCollapsed:true};
  const boardColumns = columns.map(column=>column.id === 'doing' ? {...column,name:'Working now'} : column.id === 'custom' ? {...column,name:'Review',color:'#101828'} : column);
  const summary = workPackages=>focusTrackCounts({boardColumns,workPackages});
  const tracks = [summary([lane,item('one','card','lane'),item('two','card','lane',0,'custom')]),
    summary([lane,item('one','card','lane',0,'doing')]),summary([lane])];
  const result = summarizeFocusTracks(tracks);
  assert.equal(result.tracks,3);
  assert.equal(result.total,3);
  assert.deepEqual(result.columns.map(({id,count,name})=>[id,count,name]),[['todo',1,undefined],['doing',1,undefined],['done',0,undefined],['other',1,'Review']]);
  const other = focusTrackCounts({boardColumns:[...boardColumns,{id:'different',name:'Review'}],workPackages:[lane,item('other','card','lane',0,'different')]});
  assert.deepEqual(summarizeFocusTracks([...tracks,other]).columns.at(-1),{id:'other',color:'#8B5CB6',count:2});
  assert.deepEqual(summarizeFocusTracks([]).columns.map(column=>column.count),[0,0,0]);
});

test('a Track overview counts B separately and uses actual column order, color and C deadlines',() => {
  const today = '2028-03-01';
  const boardColumns = [
    {id:'todo',name:'Ready',order:2,color:'#bccadc'},
    {id:'done',name:'Delivered',order:4,color:'#0f926e'},
    {id:'doing',name:'Doing',order:1,color:'#3b82f6'},
    {id:'custom',name:'Review',order:0,color:'#8641c5'},
    {id:'empty',name:'No cards yet',order:3,color:'#874a05'}
  ];
  const workPackages = [
    {...item('lane','lane'),boardCollapsed:true,endDate:'2028-02-29'},
    {...item('nested','lane','lane',1,'doing'),completed:true},
    {...item('today','card','lane'),endDate:today},
    {...item('late','card','nested',0,'doing'),endDate:'2028-02-29'},
    {...item('done','card','lane',0,'done'),endDate:'2028-02-29'},
    {...item('review','card','late',0,'custom'),progress:'completed',endDate:'2028-02-29'}
  ];
  const before = structuredClone({workPackages,boardColumns});
  const {sprints,total,overdue,columns:overviewColumns} = focusTrackOverview({workPackages,boardColumns},today);
  assert.deepEqual({sprints,total,overdue},{sprints:2,total:4,overdue:2});
  assert.deepEqual(overviewColumns.map(({id,name,color,count})=>[id,name,color,count]),[
    ['custom','Review','#8641C5',1],['doing','Doing','#3B82F6',1],['todo','Ready','#BCCADC',1],
    ['empty','No cards yet','#874A05',0],['done','Delivered','#0F926E',1]
  ]);
  assert.deepEqual({workPackages,boardColumns},before);
});

test('C only gets an overdue reminder for a past End outside the stable done column',() => {
  const today = '2028-03-01';
  const card = {...item('card','card','lane'),date:'',endDate:'2028-02-29'};
  for (const columnId of ['todo','doing','custom','done']) {
    for (const progress of ['auto','overdue','completed','in-progress']) {
      const current = {...card,columnId,progress};
      assert.equal(focusItemState(current,today),'','C never gets a compact status');
      assert.equal(focusCardOverdue(current,today),columnId !== 'done');
    }
  }
  for (const endDate of ['',today,'2028-03-02']) {
    assert.equal(focusCardOverdue({...card,endDate,progress:'overdue'},today),false);
  }
  assert.equal(focusCardOverdue({...card,boardRole:'lane'},today),false);
});

test('comment edits preserve creation identity, update only changed text and never mutate drafts',() => {
  const created='2026-11-27T10:00:00.000Z', edited='2026-11-27T10:01:00.000Z';
  const comments=updateFocusComment([],'one',' first ',created);
  assert.deepEqual(comments,[{id:'one',text:'first',createdAt:created,updatedAt:created}]);
  const updated=updateFocusComment(comments,'one',' changed ',edited);
  assert.deepEqual(updated,[{id:'one',text:'changed',createdAt:created,updatedAt:edited}]);
  assert.equal(comments[0].text,'first');
  assert.deepEqual(updateFocusComment(updated,'one','changed','2026-11-27T10:02:00.000Z'),updated);
  assert.throws(()=>updateFocusComment(comments,'two','  '),/不能为空/);
  assert.throws(()=>updateFocusComment(comments,'two','x'.repeat(10001)),/10000/);
  assert.throws(()=>updateFocusComment(Array.from({length:100},(_,i)=>({...comments[0],id:String(i)})),'new','text'),/100 条/);
});

test('comment history is newest creation first, stable on ties and unaffected by editing old messages',() => {
  const comments=[
    {id:'old',createdAt:'2026-11-27T10:00:00.000Z',updatedAt:'2026-11-28T10:00:00.000Z'},
    {id:'new',createdAt:'2026-11-27T11:00:00.000Z'},
    {id:'same-time',createdAt:'2026-11-27T11:00:00.000Z'}
  ];
  assert.deepEqual(sortFocusComments(comments).map(comment=>comment.id),['new','same-time','old']);
  assert.deepEqual(comments.map(comment=>comment.id),['old','new','same-time']);
});

test('B compact state ordering moves inactive siblings last without mutating manual order or parent chains',() => {
  const items = [
    item('finished','lane','lane',0,'done'),
    {...item('nested','lane','finished',1),endDate:'2000-01-01'},
    {...item('late','lane','lane',2),endDate:'2000-01-01'},
    item('active','lane','lane',3),
    item('active-next','lane','lane',4)
  ];
  const before = structuredClone(items), view = sortFocusStates(items,'2026-11-27');
  assert.deepEqual(view.map(item=>item.id),['active','nested','active-next','finished','late']);
  assert.deepEqual(items,before);
  assert.deepEqual(view.map(item=>[item.id,item.order,item.parentId]),['active','nested','active-next','finished','late'].map(id=>{
    const source=items.find(item=>item.id===id);return[id,source.order,source.parentId];
  }));
  assert.equal(focusItemState(items[2],'2026-11-27'),'overdue');
  assert.equal(items[2].completed,false);
});

test('board groups deep cards by nearest lane without losing hierarchy, dates or manual order',() => {
  const packages = [item('lane','lane'),item('done','card','lane',0,'done'),item('parent','card','lane',2),item('deep','card','parent',1),item('nested','lane','lane',3),item('nested-card','card','nested')];
  const before = structuredClone(packages), groups = groupFocusBoard(packages);
  assert.deepEqual(groups[0].cards.map(({item,depth}) => [item.id,depth]),[['done',0],['deep',1],['parent',0]]);
  assert.equal(groups[1].depth,1);
  assert.deepEqual(groups[1].cards.map(({item}) => item.id),['nested-card']);
  assert.deepEqual(packages,before);
  assert.throws(() => groupFocusBoard([item('orphan','card')]),/属于/);
  assert.throws(() => groupFocusBoard([item('a','lane','b'),item('b','card','a')]),/循环/);
});

test('card moves preserve independent progress and parent chains, and reject cross-lane moves',() => {
  const packages = [item('lane','lane'),item('parent','card','lane'),item('deep','card','parent',1),item('done','card','lane',2,'done'),item('other','lane',null,1)].map(entry=>({...entry,date:'2020-02-29'}));
  const before = structuredClone(packages);
  let moved = moveFocusCard(packages,columns,'deep','lane','done','done');
  assert.equal(moved.find(item => item.id==='deep').completed,false);
  assert.equal(moved.find(item => item.id==='deep').progress,'auto');
  assert.equal(moved.find(item => item.id==='deep').parentId,'parent');
  assert.equal(moved.find(item => item.id==='deep').date,'2020-02-29');
  assert(moved.find(item => item.id==='deep').order<moved.find(item => item.id==='done').order);
  moved = moveFocusCard(moved,columns,'deep','lane','custom');
  assert.equal(moved.find(item => item.id==='deep').completed,false);
  assert.equal(moved.find(item => item.id==='deep').columnId,'custom');
  const explicit=moveFocusCard([{...item('lane','lane')},{...item('manual','card','lane'),date:'2020-02-29',progress:'completed',completed:true}],columns,'manual','lane','doing');
  assert.equal(explicit.find(item=>item.id==='manual').progress,'completed');
  assert.equal(explicit.find(item=>item.id==='manual').completed,true);
  assert.deepEqual(packages,before);
  assert.throws(() => moveFocusCard(packages,columns,'deep','other','todo'),/所属泳道/);
  assert.throws(() => moveFocusCard(packages,columns,'deep','lane','missing'),/列/);
  assert.throws(() => moveFocusCard(packages,columns,'deep','lane','doing','done'),/插入/);
});

test('card date footers follow stable columns and stored calendar dates without inventing dates',() => {
  const card = {date:'2028-02-29',endDate:'2029-01-01'};
  assert.deepEqual(focusCardDate({...card,columnId:'done'}),{key:'完成于 {date}',date:'2029/01/01'});
  for (const columnId of ['doing','custom']) assert.deepEqual(focusCardDate({...card,columnId}),{key:'开始于 {date}',date:'2028/02/29'});
  assert.equal(focusCardDate({...card,columnId:'todo'}),null);
  assert.equal(focusCardDate({...card,columnId:'done',endDate:''}),null);
  assert.equal(focusCardDate({...card,columnId:'doing',date:''}),null);
  assert.throws(()=>focusCardDate({columnId:'done',endDate:'2028-02-30'}),/日期不存在/);
  assert.deepEqual(card,{date:'2028-02-29',endDate:'2029-01-01'});
});
test('custom and default columns can reorder without changing IDs or input data',() => {
  const result = reorderFocusColumns(columns,'done','todo');
  assert.deepEqual(result.map(column=>column.id),['done','todo','doing','custom']);
  assert.deepEqual(result.map(column=>column.order),[0,1,2,3]);
  assert.deepEqual(columns.map(column=>column.id),['todo','doing','done','custom']);
  assert.deepEqual(reorderFocusColumns(result,'done').map(column=>column.id),['todo','doing','custom','done']);
});

test('tags stay compact, trimmed and bounded with explicit duplicate feedback',() => {
  assert.deepEqual(parseFocusTags(' GPU, Cloud，待确认\n已验证 '),['GPU','Cloud','待确认','已验证']);
  assert.deepEqual(parseFocusTags(''),[]);
  assert.throws(()=>parseFocusTags('GPU,GPU'),/重复/);
  assert.throws(()=>parseFocusTags('x'.repeat(41)),/40/);
  assert.throws(()=>parseFocusTags(Array.from({length:21},(_,i)=>'t'+i).join(',')),/20/);
});

test('legacy calendar dates remain exact and invalid ranges can be detected without timezone shifts',() => {
  assert.equal(parseFocusDate('2028-03-01')-parseFocusDate('2028-02-28'),2);
  assert.equal(parseFocusDate('0100-01-01')-parseFocusDate('0099-12-31'),1);
  for(const date of ['2026-02-29','1900-02-29','0000-01-01','2026-13-01']) assert.throws(()=>parseFocusDate(date),/日期/);
});

test('resizing changes only persisted width, rejects invalid bounds and preserves legacy collapse data',() => {
  const packages = [item('lane','lane'),{...item('card','card','lane'),width:224,boardCollapsed:true}];
  const original = structuredClone(packages), resized = resizeFocusPackage(packages,'card',640);
  assert.deepEqual(resized[0],packages[0]);
  assert.deepEqual(resized[1],{...packages[1],width:640});
  assert.deepEqual(packages,original);
  for (const width of [159,641,NaN,Infinity,'320']) assert.throws(()=>resizeFocusPackage(packages,'card',width),/宽度/);
  assert.throws(()=>resizeFocusPackage(packages,'gone',224),/不存在/);
});

test('one shared grid accommodates resized Sprints and deep cards without crossing column boundaries',() => {
  const packages = [
    {...item('lane','lane'),width:640},
    {...item('small-lane','lane',null,1),width:160},
    {...item('parent','card','lane'),width:224},
    {...item('wide','card','parent',1),width:640},
    {...item('doing','card','small-lane',2,'doing'),width:320}
  ];
  const original = structuredClone(packages), layout = focusBoardLayout(packages,columns);
  assert(layout.labelWidth >= 640+64,'larger collapse target and its surrounding gutter stay inside the label column');
  assert(layout.columnWidths[0] >= 640+10+20,'deep card indentation and cell padding fit alongside its width');
  assert(layout.columnWidths[1] >= 320+20);
  assert.equal(layout.totalWidth,layout.labelWidth+layout.columnWidths.reduce((sum,width)=>sum+width,0));
  assert.deepEqual(packages,original);
  const narrow = focusBoardLayout(resizeFocusPackage(packages,'wide',160),columns);
  assert(narrow.columnWidths[0] < layout.columnWidths[0],'shrinking can reclaim excess column width');
});

test('wrapped card insertion follows left-to-right rows, variable widths and gaps instead of a vertical-only midpoint',() => {
  const cards = [
    {id:'a',left:10,top:20,width:160,height:120},
    {id:'b',left:178,top:20,width:220,height:70},
    {id:'c',left:10,top:148,width:180,height:80},
    {id:'d',left:198,top:148,width:160,height:60}
  ];
  assert.deepEqual(focusCardInsertion(cards,200,40),{beforeId:'b',anchorId:'b',after:false,axis:'x'});
  assert.deepEqual(focusCardInsertion(cards,390,40),{beforeId:'c',anchorId:'b',after:true,axis:'x'});
  assert.deepEqual(focusCardInsertion(cards,400,144),{beforeId:'c',anchorId:'c',after:false,axis:'y'});
  assert.deepEqual(focusCardInsertion(cards,20,180),{beforeId:'c',anchorId:'c',after:false,axis:'x'});
  assert.deepEqual(focusCardInsertion(cards,20,300),{beforeId:null,anchorId:'d',after:true,axis:'y'});
  assert.deepEqual(focusCardInsertion(cards,200,0),{beforeId:'a',anchorId:'a',after:false,axis:'y'});
  assert.equal(focusCardInsertion([],0,0),null);
});
