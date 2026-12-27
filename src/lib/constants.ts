export const LANGS = ['zh', 'en'] as const
export type Lang = (typeof LANGS)[number]
/** 默认语言：根地址和没有语言前缀的地址都进这个语言，不看浏览器语言。中文版从页头的语言切换进入。 */
export const DEFAULT_LANG: Lang = 'en'

/** 整体感受，固定五种。改动需要同时改迁移里的 CHECK、DESIGN.md 的感受色和文案。 */
export const SENTIMENTS = ['optimistic', 'cautious', 'mixed', 'worried', 'indifferent'] as const
export type Sentiment = (typeof SENTIMENTS)[number]

/** 对外联系邮箱：撤下留言、隐私问题。Song Labs 的 Google 群组，不是个人邮箱 */
export const CONTACT_EMAIL = 'songlabs-contact@googlegroups.com'

/** 留言少于这个数时，不画感受占比条、不显示筛选项：两条留言算出的“50%”没有意义，筛选项还会把留言挤到下面 */
export const ENOUGH_FOR_STATS = 10

export const LIMITS = {
  contentMin: 10,
  contentMax: 1000,
  commentMin: 2,
  commentMax: 500,
  occupationNameMax: 60,
  tagsMin: 1,
  tagsMax: 3,
  pageSize: 20,
  maxPage: 50,
  /** 不同设备/IP 的举报达到这个数，自动隐藏等待复核 */
  reportThreshold: 5,
  /** 同一 IP 对同一条留言最多算几个赞（照顾同一网络下的多人，挡住清 Cookie 刷赞） */
  likesPerIpPerMessage: 3,
} as const

/** 每小时上限：按匿名设备、按 IP 哈希 */
export const RATE = {
  messages: { voter: 3, ip: 6 },
  comments: { voter: 10, ip: 30 },
  likes: { voter: 60, ip: 120 },
  reports: { voter: 10, ip: 20 },
} as const

/**
 * 管理登录：同一 IP 每小时最多试几次。登录成功会清零。
 * 密钥至少 16 位，放宽到几十次也试不出来；定得太紧，反而会被共用同一个出口 IP 的人乱试几次就锁在外面。
 * 参照：NIST SP 800-63B 第 4 版 3.2.2 节要求连续失败不超过 100 次，并说明这是上限、可以定得更低。
 */
export const ADMIN_LOGIN_PER_HOUR = 10

/** 密钥最短长度。短于这个长度按没配置处理 */
export const MIN_SECRET_LENGTH = 16

export const PAGE_CACHE_SECONDS = 60

/** 首页空状态和"热门职业"里展示的入口。pnpm occupations 会检查这些 slug 都存在。 */
export const FEATURED_SLUGS = [
  'software-developer',
  'primary-school-teacher',
  'nurse-responsible-for-general-care',
  'graphic-designer',
  'accountant',
  'translator',
  'food-delivery-rider',
  'journalist',
  'lawyer',
  'customer-service-representative',
  'university-student',
  'content-creator',
] as const

/** 用户填写、尚未审核的职业归到这个分组，不进职业目录 */
export const USER_GROUP = 'X9'
