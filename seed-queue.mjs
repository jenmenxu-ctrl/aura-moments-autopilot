export const DEFAULT_SETTINGS = {
  autopilotEnabled: true,
  intervalDays: 2,          // 默认隔天 1 条，不刷屏
  preferredTime: '20:30',   // 黄金晚间时段
  minCooldownHours: 24,     // 24小时冷却防连发
  quietStartHour: 23,
  quietEndHour: 8,
  loopQueue: true,          // 发完 8 条后自动低频循环
  autoPopupDialog: false,   // 默认系统横幅通知，不打断当前工作
};

const KIT = '/Users/ovo/Desktop/ANT/aura-moments-kit';

export const DEFAULT_POSTS = [
  {
    id: 'post-1',
    brand: 'AURA 香水',
    title: '6款爆品专柜对比卡',
    text: '专柜四位数的大牌香水和底妆，站内中杯/大杯统一 200，顺丰包邮。\n200 款在线挑：https://jenmenxu-ctrl.github.io/aura-store/',
    mediaType: 'image',
    mediaPath: `${KIT}/images/03_aura_perfume_catalog_grid.png`,
    status: 'pending',
    createdAt: '2026-12-07T14:00:00+08:00',
  },
  {
    id: 'post-2',
    brand: 'AURA 素白医美',
    title: '明码底价清单卡',
    text: '做医美别直接团购原价买。\n全国 645 家正规医院同医生扫码验真，走我预约比美团/新氧再低 10%+（30天退差），M22 光子 66 起。\n查城市底价加微：xjm666777999',
    mediaType: 'image',
    mediaPath: `${KIT}/images/05_aura_med_transparent_menu.png`,
    status: 'pending',
    createdAt: '2026-12-07T14:00:01+08:00',
  },
  {
    id: 'post-3',
    brand: 'AURA 香水',
    title: '15秒高定氛围短视频',
    text: '气味是最省心的体面。\n200 款热门大牌香水/粉底，50ml 和 100ml 均 200 顺丰直达：https://jenmenxu-ctrl.github.io/aura-store/',
    mediaType: 'video',
    mediaPath: `${KIT}/videos/01_aura_perfume_showcase.mp4`,
    status: 'pending',
    createdAt: '2026-12-07T14:00:02+08:00',
  },
  {
    id: 'post-4',
    brand: 'AURA 素白医美',
    title: '素白反信息差主张',
    text: '全项明码公开，到院零额外收费。\n上海直约 · 全国主要城市执业医师上门 · 645 家院所比团购再省 10%+。\n有项目想比价直接发我：xjm666777999',
    mediaType: 'image',
    mediaPath: `${KIT}/images/04_aura_med_philosophy.png`,
    status: 'pending',
    createdAt: '2026-12-07T14:00:03+08:00',
  },
  {
    id: 'post-5',
    brand: 'AURA 香水',
    title: '白衬衫晨光种草卡',
    text: '日常闭眼入的三支干净香：大吉岭茶、蔚蓝、自由之水。\n中杯大杯统一 200 顺丰包邮，全馆 200 款自选：https://jenmenxu-ctrl.github.io/aura-store/',
    mediaType: 'image',
    mediaPath: `${KIT}/images/02_aura_perfume_daylight.png`,
    status: 'pending',
    createdAt: '2026-12-07T14:00:04+08:00',
  },
  {
    id: 'post-6',
    brand: 'AURA 素白医美',
    title: '韩国五大院长5折直约',
    text: '上海首尔丽格 5 位常驻韩国颌面院长，走素白直约 5 折（单部位 1.3 万起），四级资质到院零加项。\n排期面诊加微：xjm666777999',
    mediaType: 'image',
    mediaPath: `${KIT}/images/06_aura_med_korea_directors.png`,
    status: 'pending',
    createdAt: '2026-12-07T14:00:05+08:00',
  },
  {
    id: 'post-7',
    brand: 'AURA 香水',
    title: '午夜暗调主视觉大片',
    text: '平时买一瓶的预算，在这够换着喷一整年。\n200 款专柜热门大牌，双规格一口价 200 顺丰直达：https://jenmenxu-ctrl.github.io/aura-store/',
    mediaType: 'image',
    mediaPath: `${KIT}/images/01_aura_perfume_editorial.png`,
    status: 'pending',
    createdAt: '2026-12-07T14:00:06+08:00',
  },
  {
    id: 'post-8',
    brand: 'AURA 素白医美',
    title: '15秒素白透明美学短视频',
    text: '清醒变美，不为信息差买单。\n392 项透明价目 + 全国 645 院团购折上折，查价预约：xjm666777999',
    mediaType: 'video',
    mediaPath: `${KIT}/videos/02_aura_med_showcase.mp4`,
    status: 'pending',
    createdAt: '2026-12-07T14:00:07+08:00',
  },
];
