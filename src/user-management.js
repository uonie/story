import { setText } from './i18n.js';

export function attachUserManagement(app,privateRequest,canManage,onError) {
  const admin=app.querySelector('#account-admin'),dialog=app.querySelector('#approval-dialog');
  const query=selector=>dialog.querySelector(selector);
  const shell=query('[data-users]'),list=shell.querySelector('ul'),notice=query('[data-user-status]');
  const first=query('[data-user-delete-first]'),deletion=query('[data-user-delete]'),confirmation=query('[data-user-delete-final]');
  const cancel=query('[data-user-delete-cancel]'),refresh=query('[data-approval-refresh]');
  const prev=query('[data-user-prev]'),next=query('[data-user-next]'),close=query('[data-user-close]');
  const submit=confirmation.querySelector('[type=submit]'),input=confirmation.elements.username;
  const cursorStack=[];
  let after=null,nextCursor=null,target=null,busy=false;
  const key=name=>`account.management.${name}`;
  const show=message=>setText(notice,message);
  function showList(returnFocus=false) {
    const original=target?.button;
    target=null;
    deletion.hidden=true;shell.hidden=false;cancel.hidden=true;refresh.hidden=false;
    if(returnFocus)original?.focus();
  }
  function startDeletion(user,button) {
    target={user,button};
    show('');shell.hidden=true;deletion.hidden=false;cancel.hidden=false;refresh.hidden=true;
    setText(deletion.querySelector('h3'),key('deleteTitle'),{name:user.username});
    first.hidden=false;confirmation.hidden=true;
    cancel.focus();
  }
  query('[data-user-continue]').onclick=()=>{
    if(!target||busy)return;
    first.hidden=true;confirmation.hidden=false;
    setText(query('[data-user-confirm-label]'),key('typeName'),{name:target.user.username});
    input.value='';submit.disabled=true;input.focus();
  };
  cancel.onclick=()=>{if(!busy){show('');showList(true);}};
  input.oninput=()=>{submit.disabled=input.value!==target?.user.username;};
  confirmation.onsubmit=event=>{
    event.preventDefault();
    if(!target||confirmation.hidden||input.value!==target.user.username)return;
    void update({id:target.user.id,action:'delete',username:input.value});
  };
  function rowFor(user) {
    const row=document.createElement('li'),identity=document.createElement('div'),heading=document.createElement('div');
    const name=document.createElement('strong'),status=document.createElement('span'),metrics=document.createElement('small');
    const date=document.createElement('small'),actions=document.createElement('div');
    row.dataset.userId=user.id;row.dataset.userStatus=user.status;
    name.textContent=user.username;status.className='user-management-status';
    setText(status,key(user.role==='admin'?'admin':user.status));
    heading.append(name,status);
    setText(metrics,key('counts'),{customers:user.customers,tracks:user.tracks});
    setText(date,key('joined'),{date:user.createdAt.slice(0,10)});
    identity.append(heading,metrics,date);actions.className='user-management-actions';
    function button(action,label,handler) {
      const element=document.createElement('button');
      element.type='button';element.dataset.userAction=action;
      setText(element,label);element.onclick=()=>{if(!busy)handler(element);};
      actions.append(element);
      return element;
    }
    if(user.role==='member'){
      if(user.status==='pending')for(const [action,status] of [['approve','approved'],['reject','rejected']]) {
        button(action,`account.${action}`,()=>void update({id:user.id,status},'admin/decision'));
      }
      if(user.status==='approved'||user.status==='disabled'){
        const action=user.status==='disabled'?'enable':'disable';
        button(action,key(action),()=>void update({id:user.id,action}));
      }
      if(user.canDelete)button('delete',key('delete'),element=>startDeletion(user,element)).className='text-danger';
      else {
        const reason=document.createElement('small');
        setText(reason,key('cannotDelete'));identity.append(reason);
      }
    }
    row.append(identity,actions);
    return row;
  }
  async function load() {
    const page=await privateRequest(`admin/users${after?`?after=${encodeURIComponent(after)}`:''}`);
    nextCursor=page.next;
    list.replaceChildren(...page.users.map(rowFor));
    show(page.users.length?'':key('none'));
  }
  async function run(work) {
    if(busy||!dialog.open||!canManage())return;
    busy=true;shell.inert=deletion.inert=true;cancel.disabled=refresh.disabled=close.disabled=true;
    show('account.loading');
    try {await work();}
    catch(error) {show(onError(error));}
    finally {
      busy=false;shell.inert=deletion.inert=false;cancel.disabled=refresh.disabled=close.disabled=false;
      prev.disabled=!cursorStack.length;next.disabled=!nextCursor;
      if(target&&!confirmation.hidden)input.focus();
      else if(dialog.open&&!dialog.contains(document.activeElement))refresh.focus();
    }
  }
  const update=(body,path='admin/users')=>run(async ()=>{
    await privateRequest(path,{method:'POST',body:JSON.stringify(body)});
    showList();after=null;cursorStack.length=0;
    await load();
  });
  refresh.onclick=()=>void run(load);
  prev.onclick=()=>{if(!busy&&cursorStack.length)void run(async ()=>{
    const previous=after;after=cursorStack.at(-1);
    try {await load();cursorStack.pop();}catch(error){after=previous;throw error;}
  });};
  next.onclick=()=>{if(!busy&&nextCursor)void run(async ()=>{
    const previous=after;after=nextCursor;
    try {await load();cursorStack.push(previous);}catch(error){after=previous;throw error;}
  });};
  dialog.addEventListener('cancel',event=>{
    if(busy||target){event.preventDefault();if(!busy){show('');showList(true);}}
  });
  admin.onclick=()=>{
    if(admin.hidden||!canManage()||dialog.open)return;
    after=nextCursor=null;cursorStack.length=0;list.replaceChildren();showList();
    dialog.showModal();void run(load);
  };
}
