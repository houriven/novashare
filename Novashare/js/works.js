/* ============================================================
   作品数据
   ------------------------------------------------------------
   每条作品就是一个对象。字段说明：

   id        唯一标识，随意但不要重复
   title     片名
   en        英文名（可留空 ""）
   category  分类，需在 CATEGORIES 里出现
   tags      标签数组 —— 首页「你现在想看什么」就靠它做匹配，
             多写几个你想到的词，匹配才准
   year      年份
   duration  时长（秒）。填 0 会尝试自动读取真实时长
   src       视频路径。留 "" 表示还没有片源
   thumb     封面图路径。留 "" 会自动生成渐变封面
   author    作者昵称
   desc      简介
   views     播放数
   comments  讨论数
   palette   两段渐变色（无封面时使用）
   featured  在网格中占两列
   ============================================================ */

const WORKS = [
  {
    id: "w1",
    title: "潮汐之间",
    en: "Between Tides",
    category: "纪录片",
    tags: ["海边", "纪录片", "安静", "慢", "老人", "渔民", "自然", "长镜头", "十分钟以上", "无人声"],
    year: 2025,
    duration: 0,
    src: "",
    thumb: "",
    author: "林岸",
    desc: "一位在海岸线上生活了四十年的渔民，和他每天清晨五点出海的习惯。全片几乎没有对白，靠潮水的声音讲故事。",
    views: 1284,
    comments: 37,
    palette: ["rgba(28,78,70,.55)", "rgba(212,73,42,.42)"],
    featured: true
  },
  {
    id: "w2",
    title: "夜班",
    en: "Night Shift",
    category: "剧情短片",
    tags: ["剧情", "夜晚", "便利店", "城市", "孤独", "陌生人", "对话", "十分钟以内"],
    year: 2024,
    duration: 0,
    src: "",
    thumb: "",
    author: "周然",
    desc: "凌晨三点的便利店，两个陌生人在收银台前完成了一次没有说出口的对话。",
    views: 942,
    comments: 51,
    palette: ["rgba(60,40,90,.55)", "rgba(212,73,42,.35)"]
  },
  {
    id: "w3",
    title: "一平方米的春天",
    en: "One Square Meter of Spring",
    category: "广告",
    tags: ["广告", "花店", "春天", "温暖", "明亮", "自然光", "三十秒", "低成本"],
    year: 2025,
    duration: 0,
    src: "",
    thumb: "",
    author: "陈野",
    desc: "为一个本地花店拍的三十秒短片。预算很低，全部自然光，机器放在窗台上就没动过。",
    views: 2310,
    comments: 88,
    palette: ["rgba(200,90,70,.5)", "rgba(28,120,80,.45)"]
  },
  {
    id: "w4",
    title: "轨道",
    en: "Orbit",
    category: "实验影像",
    tags: ["实验", "城市", "夜晚", "延时", "慢节奏", "抽象", "声音", "街道"],
    year: 2023,
    duration: 0,
    src: "",
    thumb: "",
    author: "K",
    desc: "把一段城市夜间的延时素材重组成更慢、更长的呼吸节奏，试着让街道看起来像一条河。",
    views: 764,
    comments: 19,
    palette: ["rgba(30,60,110,.55)", "rgba(180,60,90,.4)"]
  },
  {
    id: "w5",
    title: "幕后：潮汐之间",
    en: "Making of: Between Tides",
    category: "幕后花絮",
    tags: ["幕后", "纪录片", "拍摄", "花絮", "海边", "低成本", "团队", "真实"],
    year: 2025,
    duration: 0,
    src: "",
    thumb: "",
    author: "林岸",
    desc: "六天拍摄，三个人，两台机器。记录下那些没有成功的镜头，以及我们最后选的那一个。",
    views: 531,
    comments: 24,
    palette: ["rgba(90,80,70,.5)", "rgba(40,70,90,.45)"]
  },
  {
    id: "w6",
    title: "白噪音",
    en: "White Noise",
    category: "实验影像",
    tags: ["实验", "声音", "安静", "极简", "固定机位", "日常", "家居", "无叙事"],
    year: 2024,
    duration: 0,
    src: "",
    thumb: "",
    author: "水墨",
    desc: "完全由家电的嗡鸣声构建的一段影像，没有剪辑痕迹，只有一个固定机位和一台会呼吸的冰箱。",
    views: 402,
    comments: 12,
    palette: ["rgba(70,70,80,.55)", "rgba(220,220,210,.28)"]
  },
  {
    id: "w7",
    title: "回家路上",
    en: "On the Way Home",
    category: "剧情短片",
    tags: ["剧情", "家庭", "城市", "夜晚", "公交车", "温情", "十五分钟"],
    year: 2024,
    duration: 0,
    src: "",
    thumb: "",
    author: "周然",
    desc: "一个下了夜班的男人在末班公交上遇见一位老人，两人聊了四十分钟，谁也没问对方的名字。",
    views: 1533,
    comments: 64,
    palette: ["rgba(140,80,50,.5)", "rgba(40,60,100,.5)"]
  },
  {
    id: "w8",
    title: "冬天的厨房",
    en: "Winter Kitchen",
    category: "纪录片",
    tags: ["纪录片", "日常", "家庭", "食物", "温暖", "安静", "冬天", "十分钟以内"],
    year: 2023,
    duration: 0,
    src: "",
    thumb: "",
    author: "陈野",
    desc: "外婆在冬天做饭。没有解说，只有刀碰到砧板、油进了锅、窗外下雪的声音。",
    views: 1890,
    comments: 73,
    palette: ["rgba(180,110,60,.5)", "rgba(60,50,45,.5)"]
  },
  {
    id: "w9",
    title: "八楼",
    en: "Eighth Floor",
    category: "剧情短片",
    tags: ["剧情", "城市", "孤独", "公寓", "夜晚", "悬念", "十分钟以内"],
    year: 2025,
    duration: 0,
    src: "",
    thumb: "",
    author: "K",
    desc: "一个人搬进八楼的新家，每晚都能听见楼上有人在走。可中介说，这栋楼只有八层。",
    views: 3172,
    comments: 141,
    palette: ["rgba(50,50,60,.6)", "rgba(140,40,40,.4)"]
  },
  {
    id: "w10",
    title: "车窗外",
    en: "Out the Window",
    category: "实验影像",
    tags: ["实验", "旅行", "风景", "公路", "慢", "无叙事", "自然", "长镜头"],
    year: 2024,
    duration: 0,
    src: "",
    thumb: "",
    author: "水墨",
    desc: "一次两千公里的自驾，只拍车窗外的风景。剪辑时没有删掉任何一个隧道。",
    views: 688,
    comments: 31,
    palette: ["rgba(60,90,80,.5)", "rgba(180,150,100,.4)"]
  }
];

/* 分类顺序 —— 想调整筛选按钮顺序改这里 */
const CATEGORIES = ["全部", "剧情短片", "纪录片", "广告", "实验影像", "幕后花絮"];

/* 首页「或者随便点一个」的推荐标签 */
const SUGGESTED_CHIPS = [
  "十分钟以内",
  "安静",
  "夜晚",
  "海边",
  "纪录片",
  "城市",
  "温暖",
  "实验",
  "低成本"
];
const WORKS_MARKER_12345 = true;
