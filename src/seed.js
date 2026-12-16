const items = [
  ['customer', '澄海零售集团', '进行中', '集团全景 · 数字化转型与服务协作\n演示数据，所有组织与人物均为虚构。', ''],
  ['business', '全渠道经营分析', '进行中', '将门店与线上经营数据汇入统一分析平台。\n下一步：12 月 3 日确认试点范围。', '林知夏'],
  ['business', '会员增长平台', '待客户确认', '打通会员触点，建立统一会员画像。\n下一步：与业务团队确认数据口径。', '周予安'],
  ['organization', '数字化与业务团队', '进行中', '负责集团数字化路线、预算和跨部门协调。', '顾青'],
  ['service', '数据集成服务', '进行中', '接入门店订单和库存数据，每日增量同步。', '陈砚'],
  ['service', '经营分析服务', '有风险', '门店经营看板，支持区域与品类分析。', '林知夏'],
  ['service', '会员数据服务', '进行中', '会员画像与分群，当前处于方案验证阶段。', '周予安'],
  ['person', '顾青', '进行中', '数字化负责人 · 项目发起人\n关注：业务收益、成本与交付节奏。', ''],
  ['person', '林知夏', '进行中', '分析平台主管 · 经营分析业务负责人\n本周安排：组织看板优化评审。', ''],
  ['organization', '远帆技术 · 交付伙伴', '进行中', '负责数据管道实施与日常运维。', '陈砚'],
  ['issue', '高峰时段看板刷新超时', '有风险', '影响：早间区域经营例会。\n进展：已完成慢查询采样，等待验证优化效果。', '林知夏'],
  ['issue', '门店数据同步延迟', '进行中', '部分门店增量数据晚到 30 分钟。\n下一步：核查源端批处理窗口。', '陈砚'],
  ['solution', '分区刷新与容量优化', '待客户确认', '拆分大表刷新窗口，优先更新核心指标。\n已交付：优化建议与验证清单。\n下一步：确认变更窗口。', '林知夏'],
  ['solution', '增量任务错峰调度', '进行中', '错开源端结算高峰，并为延迟任务增加告警。\n目标：将延迟控制在 10 分钟以内。', '陈砚'],
  ['person', '陈砚', '进行中', '交付伙伴 · 数据工程师\n负责数据集成实施与问题排查。', ''],
];
const links = [
  [0,1,'contains'],[0,2,'contains'],[0,3,'contains'],[1,4,'contains'],[1,5,'contains'],[2,6,'contains'],
  [3,7,'contains'],[3,8,'contains'],[3,9,'contains'],[9,14,'contains'],
  [5,10,'contains'],[4,11,'contains'],[10,12,'contains'],[11,13,'contains'],
  [8,1,'owns'],[14,4,'supports'],[7,2,'owns'],[12,10,'resolves'],[13,11,'resolves']
];
export function createSeed() {
  const subtitles = { 7:'数字化负责人 · 项目发起人', 8:'分析平台主管', 9:'数据实施与运维', 14:'数据工程师' };
  return { version: 1, nodes: items.map(([type,title,status,detail,owner], i) => ({ id:`demo-${i}`, type,title,subtitle:subtitles[i]||'',width:WIDTH,leftColor:'',highlighted:false,highlightColor:DEFAULT_HIGHLIGHT_COLOR,isProject:false,workPackages:[],order:i,status,detail,owner,x:0,y:0,collapsed:false })), edges: links.map(([s,t,type], i) => ({ id:`link-${i}`,source:`demo-${s}`,target:`demo-${t}`,type,order:i })) };
}
import { WIDTH, DEFAULT_HIGHLIGHT_COLOR } from './model.js';
