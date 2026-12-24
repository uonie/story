// ARCH v3 shape catalogue. Every shape is a generic, self-drawn path (no vendor stencils or icons).
// path(w,h) is drawn at default size; the X6 adapter rescales it on resize.
import { getLocale } from './i18n.js';
const S={};const GROUPS=[['General','通用'],['Basic','基础'],['Arrows','箭头'],['Flowchart','流程图'],['Containers','容器'],['Cloud','云']];
const DEF_STYLE={fill:'#FFFFFF',stroke:'#091F2C',sw:1,dash:'',fs:12,fc:'#091F2C',fw:400};
function def(group,kind,zh,en,w,h,path,o){S[kind]=Object.assign({group,kind,n:[zh,en],w,h,path},o||{});}
const P=(pts)=>(w,h)=>'M'+pts.map(([x,y])=>`${+(x*w).toFixed(2)} ${+(y*h).toFixed(2)}`).join(' L')+' Z';
const rect=(w,h)=>`M0 0 H${w} V${h} H0 Z`;
const rr=(w,h,r)=>`M${r} 0 H${w-r} Q${w} 0 ${w} ${r} V${h-r} Q${w} ${h} ${w-r} ${h} H${r} Q0 ${h} 0 ${h-r} V${r} Q0 0 ${r} 0 Z`;
const ell=(w,h)=>`M0 ${h/2} A${w/2} ${h/2} 0 1 0 ${w} ${h/2} A${w/2} ${h/2} 0 1 0 0 ${h/2} Z`;
// path() is the closed, filled silhouette; deco() holds interior detail lines that are stroked only, so an
// inner sub-path can never punch a hole into the fill (nonzero winding) or be filled itself.
const cyl=(w,h)=>{const e=h*.12;return `M0 ${e} A${w/2} ${e} 0 0 1 ${w} ${e} V${h-e} A${w/2} ${e} 0 0 1 0 ${h-e} Z`;};
const cylDeco=(w,h)=>{const e=h*.12;return `M0 ${e} A${w/2} ${e} 0 0 0 ${w} ${e}`;};
const doc_=(w,h)=>`M0 0 H${w} V${h*.85} C${w*.75} ${h*.7} ${w*.25} ${h*1.05} 0 ${h*.88} Z`;
const star=(w,h)=>{let p=[];for(let i=0;i<10;i++){const a=-Math.PI/2+i*Math.PI/5,r=i%2?.4:1;p.push([.5+.5*r*Math.cos(a),.52+.5*r*Math.sin(a)]);}return P(p)(w,h);};
def('General','rect','矩形','Rectangle',120,60,rect);
def('General','rounded','圆角矩形','Rounded',120,60,(w,h)=>rr(w,h,10));
def('General','ellipse','椭圆','Ellipse',120,80,ell);
def('General','square','正方形','Square',80,80,rect);
def('General','circle','圆','Circle',80,80,ell);
def('General','text','文本','Text',100,30,rect,{txt:['文本','Text'],style:{fill:'none',stroke:'none'}});
def('General','note','便签','Note',100,90,P([[0,0],[.8,0],[1,.2],[1,1],[0,1]]),{deco:(w,h)=>`M${w*.8} 0 V${h*.2} H${w}`,style:{fill:'#FFE399',stroke:'#FFB900'}});
def('General','cylinder','圆柱','Cylinder',70,90,cyl,{deco:cylDeco});
def('General','cloud','云','Cloud',130,80,(w,h)=>`M${w*.25} ${h*.85} C${w*.02} ${h*.85} ${w*.02} ${h*.45} ${w*.22} ${h*.45} C${w*.22} ${h*.1} ${w*.6} ${h*.05} ${w*.65} ${h*.3} C${w*.95} ${h*.2} ${w} ${h*.6} ${w*.85} ${h*.85} Z`);
def('General','actor','人物','Actor',36,70,(w,h)=>`M${w*.3} ${h*.14} A${w*.2} ${h*.14} 0 1 0 ${w*.7} ${h*.14} A${w*.2} ${h*.14} 0 1 0 ${w*.3} ${h*.14} Z`,{lbl:'below',deco:(w,h)=>`M${w/2} ${h*.28} V${h*.65} M0 ${h*.4} H${w} M${w/2} ${h*.65} L0 ${h} M${w/2} ${h*.65} L${w} ${h}`});
def('General','document','文档','Document',110,80,doc_);
def('General','container','容器','Container',260,180,(w,h)=>rr(w,h,8),{ct:1,rank:9,style:{fill:'#FFFFFF',stroke:'#8C8279',dash:'4 3',fc:'#454142',fw:600}});
def('General','hline','直线','Line',140,10,(w,h)=>`M0 ${h/2} H${w}`,{style:{fill:'none'}});
def('Basic','triangle','三角形','Triangle',80,70,P([[.5,0],[1,1],[0,1]]));
def('Basic','diamond','菱形','Diamond',90,90,P([[.5,0],[1,.5],[.5,1],[0,.5]]));
def('Basic','hexagon','六边形','Hexagon',110,70,P([[.2,0],[.8,0],[1,.5],[.8,1],[.2,1],[0,.5]]));
def('Basic','parallelogram','平行四边形','Parallelogram',120,60,P([[.2,0],[1,0],[.8,1],[0,1]]));
def('Basic','trapezoid','梯形','Trapezoid',120,60,P([[.2,0],[.8,0],[1,1],[0,1]]));
def('Basic','pentagon','五边形','Pentagon',90,86,P([[.5,0],[1,.38],[.81,1],[.19,1],[0,.38]]));
def('Basic','octagon','八边形','Octagon',90,90,P([[.3,0],[.7,0],[1,.3],[1,.7],[.7,1],[.3,1],[0,.7],[0,.3]]));
def('Basic','star','星形','Star',90,86,star);
def('Basic','cross','十字','Cross',80,80,P([[.35,0],[.65,0],[.65,.35],[1,.35],[1,.65],[.65,.65],[.65,1],[.35,1],[.35,.65],[0,.65],[0,.35],[.35,.35]]));
def('Basic','callout','标注','Callout',120,80,P([[0,0],[1,0],[1,.7],[.45,.7],[.25,1],[.28,.7],[0,.7]]));
def('Basic','cube','立方体','Cube',100,90,(w,h)=>`M0 ${h*.2} L${w*.2} 0 H${w} V${h*.8} L${w*.8} ${h} H0 Z`,{deco:(w,h)=>`M0 ${h*.2} H${w*.8} V${h} M${w*.8} ${h*.2} L${w} 0`});
def('Basic','step','步骤','Step',120,50,P([[0,0],[.85,0],[1,.5],[.85,1],[0,1],[.15,.5]]));
def('Basic','plus','加号','Plus',60,60,P([[.4,0],[.6,0],[.6,.4],[1,.4],[1,.6],[.6,.6],[.6,1],[.4,1],[.4,.6],[0,.6],[0,.4],[.4,.4]]));
def('Basic','halfcircle','半圆','Half circle',100,50,(w,h)=>`M0 ${h} A${w/2} ${h} 0 0 1 ${w} ${h} Z`);
def('Arrows','arrowR','右箭头','Arrow right',120,60,P([[0,.3],[.65,.3],[.65,0],[1,.5],[.65,1],[.65,.7],[0,.7]]));
def('Arrows','arrowL','左箭头','Arrow left',120,60,P([[1,.3],[.35,.3],[.35,0],[0,.5],[.35,1],[.35,.7],[1,.7]]));
def('Arrows','arrowU','上箭头','Arrow up',60,120,P([[.3,1],[.3,.35],[0,.35],[.5,0],[1,.35],[.7,.35],[.7,1]]));
def('Arrows','arrowD','下箭头','Arrow down',60,120,P([[.3,0],[.3,.65],[0,.65],[.5,1],[1,.65],[.7,.65],[.7,0]]));
def('Arrows','arrow2','双向箭头','Double arrow',140,60,P([[0,.5],[.25,0],[.25,.3],[.75,.3],[.75,0],[1,.5],[.75,1],[.75,.7],[.25,.7],[.25,1]]));
def('Arrows','chevron','V 形箭头','Chevron',100,60,P([[0,0],[.7,0],[1,.5],[.7,1],[0,1],[.3,.5]]));
def('Flowchart','fc.process','处理','Process',120,60,rect);
def('Flowchart','fc.decision','判断','Decision',110,80,P([[.5,0],[1,.5],[.5,1],[0,.5]]));
def('Flowchart','fc.terminator','开始/结束','Terminator',120,50,(w,h)=>rr(w,h,h/2));
def('Flowchart','fc.data','数据','Data',120,60,P([[.15,0],[1,0],[.85,1],[0,1]]));
def('Flowchart','fc.document','文档','Document',120,70,doc_);
def('Flowchart','fc.predefined','预定义过程','Predefined',120,60,rect,{deco:(w,h)=>`M${w*.1} 0 V${h} M${w*.9} 0 V${h}`});
def('Flowchart','fc.manualInput','手动输入','Manual input',120,60,P([[0,.3],[1,0],[1,1],[0,1]]));
def('Flowchart','fc.preparation','准备','Preparation',120,60,P([[.15,0],[.85,0],[1,.5],[.85,1],[.15,1],[0,.5]]));
def('Flowchart','fc.connector','连接点','Connector',50,50,ell);
def('Flowchart','fc.offpage','跨页','Off-page',60,60,P([[0,0],[1,0],[1,.6],[.5,1],[0,.6]]));
def('Flowchart','fc.delay','延迟','Delay',100,60,(w,h)=>`M0 0 H${w*.6} A${w*.4} ${h/2} 0 0 1 ${w*.6} ${h} H0 Z`);
def('Flowchart','fc.database','数据库','Database',80,90,cyl,{deco:cylDeco});
def('Flowchart','fc.display','显示','Display',120,60,(w,h)=>`M0 ${h/2} L${w*.15} 0 H${w*.8} A${w*.2} ${h/2} 0 0 1 ${w*.8} ${h} H${w*.15} Z`);
// Containers — rank enforces region > az > vnet > subnet nesting. Drawn as React Flow-style dashed zones;
// the editor tints an unset fill with the zone colour at 5%.
const CT=(kind,zh,en,stroke,dash,fill,icon,rank)=>def('Containers',kind,zh,en,320,220,(w,h)=>rr(w,h,14),{ct:1,icon,rank,style:{fill,stroke,dash:'6 4',sw:1.5,fs:11,fc:stroke,fw:600}});
CT('ct.region','区域 Region','Region','#0078D4','8 4','#FFFFFF','globe',0);
CT('ct.az','可用区 AZ','Availability zone','#07641D','4 4','#FFFFFF','az',1);
CT('ct.vnet','虚拟网络 VNet','Virtual network','#8661C5','','#F4F3F5','vnet',2);
CT('ct.subnet','子网 Subnet','Subnet','#8661C5','6 3','#FFFFFF','subnet',3);
CT('ct.rg','资源组','Resource group','#454142','3 3','#FFFFFF','rg',1);
CT('ct.account','订阅/账号','Subscription / account','#FF5C39','','#FFFFFF','key',0);
CT('ct.k8s','K8s 集群','K8s cluster','#2A446F','','#F4F3F5','k8s',3);
CT('ct.onprem','本地数据中心','On-prem DC','#8C8279','','#F4F3F5','building',0);
CT('ct.security','安全边界','Security boundary','#F4364C','10 4','#FFFFFF','shield',1);
// Cloud tile glyphs: Udon-original 24-unit line drawings (copied from v2); no vendor icons
const GLYPH={
vm:'M3 4h18v12H3z M8 20h8 M12 16v4',container:'M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10',
k8s:'M12 2l8 4 2 8-5 7H7l-5-7 2-8z M12 9a3 3 0 1 0 .01 0 M12 5v4 M12 15v3',fn:'M13 2L5 14h6l-1 8 8-12h-6z',
db:'M4 6c0-2.7 16-2.7 16 0v12c0 2.7-16 2.7-16 0z M4 6c0 2.7 16 2.7 16 0 M4 12c0 2.7 16 2.7 16 0',
cache:'M6 6h12v12H6z M9 2v4 M15 2v4 M9 18v4 M15 18v4 M2 9h4 M2 15h4 M18 9h4 M18 15h4',
queue:'M2 7h20v10H2z M7 7v10 M12 7v10 M17 7v10',bucket:'M4 6h16l-2 14H6z M4 6c0-2 16-2 16 0',
lb:'M12 4v5 M12 9l-7 8 M12 9v8 M12 9l7 8 M10 4a2 2 0 1 0 4 0a2 2 0 1 0-4 0',apigw:'M4 4h16v16H4z M8 9l-3 3 3 3 M16 9l3 3-3 3 M13 8l-2 8',
cdn:'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M12 3v18 M3 12h18 M7 5.5c3 2 7 2 10 0 M7 18.5c3-2 7-2 10 0',
globe:'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M3 12h18 M12 3c3.5 3.5 3.5 14.5 0 18 M12 3c-3.5 3.5-3.5 14.5 0 18',
firewall:'M3 5h18v14H3z M3 9.7h18 M3 14.3h18 M9 5v4.7 M15 9.7v4.6 M9 14.3V19',dns:'M4 5h16v5H4z M4 14h16v5H4z M7 7.5h.01 M7 16.5h.01',
users:'M9 11a3 3 0 1 0 0-6a3 3 0 1 0 0 6z M3 20c0-4 3-6 6-6s6 2 6 6 M16 5a3 3 0 0 1 0 6 M18 14c2 1 3 3 3 6',
monitor:'M3 4h18v14H3z M6 14l4-4 3 3 5-6',key:'M3 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M11 12h10 M17 12v3 M20 12v2',
bus:'M3 6h18 M3 12h18 M3 18h18 M7 4v4 M14 10v4 M10 16v4',building:'M4 21V5l8-3v19 M12 8h8v13 M7 8h2 M7 12h2 M7 16h2 M15 12h2 M15 16h2',
mobile:'M7 2h10v20H7z M11 18h2',ai:'M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z M19 15l1 2 2 1-2 1-1 2-1-2-2-1 2-1z',
shield:'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z M9 12l2 2 4-4',vnet:'M5 12h14 M5 12a2 2 0 1 0-.01 0 M19 12a2 2 0 1 0 .01 0 M12 5v14',
subnet:'M4 4h16v16H4z M4 12h16 M12 4v16',az:'M4 8l8-5 8 5v8l-8 5-8-5z',rg:'M3 6h18v14H3z M3 10h18',
nat:'M4 12h10 M10 8l4 4-4 4 M18 4v16',vpn:'M6 11V8a6 6 0 0 1 12 0v3 M4 11h16v10H4z',
search:'M4 10a6 6 0 1 0 12 0a6 6 0 1 0-12 0 M15 15l6 6',stream:'M2 8c4-4 6 4 10 0s6 4 10 0 M2 16c4-4 6 4 10 0s6 4 10 0',
log:'M5 3h10l4 4v14H5z M8 9h8 M8 13h8 M8 17h5',web:'M3 4h18v16H3z M3 8h18 M6 6h.01 M8.5 6h.01'};
// Cloud tiles are React Flow-style service cards: white card, light border, the colour fills the icon square.
// Wide tiles lay out icon + title inside; square (legacy 64x64) tiles keep the caption below.
const TILE=(kind,zh,en,glyph,color)=>def('Cloud',kind,zh,en,170,48,(w,h)=>rr(w,h,6),{tile:1,glyph,lbl:'below',style:{fill:'#FFFFFF',stroke:color,sw:1,fs:12,fw:600}});
[['cloud.vm','虚拟机','VM','vm','#0078D4','#F4F3F5'],['cloud.container','容器服务','Container','container','#0078D4','#F4F3F5'],['cloud.k8s','Kubernetes','Kubernetes','k8s','#2A446F','#F4F3F5'],['cloud.fn','函数','Function','fn','#FF5C39','#FFF8F3'],
['cloud.app','应用服务','App service','web','#0078D4','#F4F3F5'],['cloud.db','数据库','Database','db','#07641D','#FFFFFF'],['cloud.cache','缓存','Cache','cache','#07641D','#FFFFFF'],['cloud.storage','对象存储','Object storage','bucket','#07641D','#FFFFFF'],
['cloud.queue','消息队列','Queue','queue','#8661C5','#F4F3F5'],['cloud.bus','事件总线','Event bus','bus','#8661C5','#F4F3F5'],['cloud.stream','数据流','Stream','stream','#8661C5','#F4F3F5'],['cloud.lb','负载均衡','Load balancer','lb','#F4364C','#FFF8F3'],
['cloud.apigw','API 网关','API gateway','apigw','#F4364C','#FFF8F3'],['cloud.cdn','CDN','CDN','cdn','#F4364C','#FFF8F3'],['cloud.dns','DNS','DNS','dns','#F4364C','#FFF8F3'],['cloud.nat','NAT 网关','NAT gateway','nat','#F4364C','#FFF8F3'],
['cloud.vpn','VPN 网关','VPN gateway','vpn','#F4364C','#FFF8F3'],['cloud.firewall','防火墙','Firewall','firewall','#73262F','#FFF8F3'],['cloud.identity','身份认证','Identity','shield','#73262F','#FFF8F3'],['cloud.key','密钥管理','Key vault','key','#73262F','#FFF8F3'],
['cloud.monitor','监控','Monitoring','monitor','#8C8279','#F4F3F5'],['cloud.log','日志','Logs','log','#8C8279','#F4F3F5'],['cloud.search','搜索','Search','search','#8C8279','#F4F3F5'],['cloud.ai','AI 服务','AI service','ai','#8661C5','#F4F3F5'],
['cloud.users','用户','Users','users','#091F2C','#FFFFFF'],['cloud.mobile','移动端','Mobile client','mobile','#091F2C','#FFFFFF'],['cloud.internet','互联网','Internet','globe','#091F2C','#FFFFFF'],['cloud.onprem','本地服务器','On-prem server','building','#091F2C','#FFFFFF']
].forEach(a=>TILE(...a));
def('Cloud','cloud.app1','服务（v1 卡片）','Service (v1 card)',196,100,(w,h)=>rr(w,h,6),{card:1,glyph:'web',hide:1,style:{fill:'#FFFFFF',stroke:'#0078D4',sw:1,fs:12,fw:600}});
def('Cloud','cloud.db1','数据库（v1 卡片）','Database (v1 card)',196,100,(w,h)=>rr(w,h,6),{card:1,glyph:'db',hide:1,style:{fill:'#FFFFFF',stroke:'#07641D',sw:1,fs:12,fw:600}});
export const shapeName=kind=>S[kind]?S[kind].n[getLocale()==='en'?1:0]:kind;
export const shapeText=kind=>S[kind]?.txt?.[getLocale()==='en'?1:0]||'';
export { S as SHAPES, GROUPS, DEF_STYLE, GLYPH };
