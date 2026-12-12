import { Platform } from 'react-native';

import { SUPPORT_FORM_URL } from '@/utils/moderationActions';

export interface SectionBlock {
  heading: string;
  body: string;
}

const SECURE_STORAGE_NAME =
  Platform.OS === 'ios'
    ? 'iOS Keychain'
    : Platform.OS === 'android'
      ? 'Android Keystore'
      : '系统安全存储';

export const PRIVACY_SECTIONS: SectionBlock[] = [
  {
    heading: '1. 客户端性质说明',
    body: 'V2Pal 是一款独立的非官方第三方 V2EX 社区客户端，与 V2EX 官方不存在隶属或合作关系。你在本应用中浏览、发布和交互的内容均直接来源于 V2EX 社区。',
  },
  {
    heading: '2. 我们如何处理你的数据',
    body: `V2Pal 不设立开发者自有的用户账号服务器，不收集、不追踪、不向任何第三方出售你的个人数据。你的 V2EX Personal Access Token 与网页会话凭证通过系统安全存储（${SECURE_STORAGE_NAME}）保存在本机。网页会话凭证仅用于访问 V2EX。${Platform.OS === 'ios' ? '只有单独开启 API Token 同步后，当前账号的 Token 才会加密同步到你的 iCloud。' : 'Token 仅用于访问 V2EX。'}`,
  },
  {
    heading: '3. 本地偏好与缓存',
    body: Platform.OS === 'ios'
      ? '偏好和历史记录默认保存在本机。开启 iCloud 同步后，所选的外观、字号、首页标签、浏览历史、最近发帖节点和搜索历史将存入你的 iCloud 私有数据库。首页标签、最近发帖节点和搜索历史通过 V2EX 用户名区分账号，浏览历史由本机各账号共享。自定义 Imgur Client-ID 和 API Token 可分别开启加密同步，默认关闭。Cookie 和屏蔽记录不参与同步。你可在「设置 → iCloud 同步」中关闭同步或删除云端数据。'
      : '你的外观主题、字号、首页标签排序、搜索历史及内容屏蔽列表均仅保存在本机，你可随时在「设置 → 清理缓存」或「设置 → 屏蔽管理」中清除。',
  },
  {
    heading: '4. 相机权限说明',
    body: '本应用仅在你主动点击「扫码识别 Token」时请求相机权限，所有文字识别过程均在设备本地实时完成，不会保存照片，也不会向任何服务器上传相机画面。',
  },
  {
    heading: '5. 第三方与扩展服务',
    body: '• V2EX 社区（v2ex.com）：当你浏览、登录或参与社区互动时，请求将直接发送至 V2EX 服务器，受 V2EX 自身的隐私政策与服务条款约束。\n• 主题搜索服务（sov2ex.com）：当你使用关键词搜索主题时，搜索关键词将直接发送至第三方公开搜索接口 SoV2EX 以获取结果。\n• 封面生图服务：如启用内置或自定义封面生图服务（iOS 仅支持 HTTPS 地址），客户端仅传递公开的帖子 ID，不附带任何账号凭证或个人身份信息；你可随时在「设置 → 生图服务」中关闭或切换为纯文字模式。',
  },
];

export const TERMS_SECTIONS: SectionBlock[] = [
  {
    heading: '1. 协议接受',
    body: '下载、安装或使用 V2Pal 即表示你同意遵守本《用户协议与社区规范》（EULA）以及 V2EX 社区的使用条款。如你不同意本协议，请停止使用本应用。',
  },
  {
    heading: '2. 对不当内容的零容忍政策',
    body: '本应用对任何形式的违法违规内容、色情低俗信息、暴力血腥、人身攻击、骚扰霸凌、仇恨言论、欺诈钓鱼及垃圾广告采取零容忍政策。你承诺不在社区中发布或传播上述内容。',
  },
  {
    heading: '3. 内容举报与屏蔽机制',
    body: '如果你在浏览过程中发现令人不适或违反规范的主题、回复或用户，可通过主题页右上角「更多」、回复右侧菜单或用户主页菜单立即进行「举报」或「屏蔽」。举报或屏蔽后，对应内容及用户将立即从你的信息流、回复、通知及小组件中移除，你也可以进一步通过在线表单提交正式举报。',
  },
  {
    heading: '4. 第三方免责声明',
    body: 'V2Pal 仅为内容展示与交互工具，所有社区主题与回复均由 V2EX 注册用户自行发布，不代表本应用开发者立场。因 V2EX 接口变动、网络波动或社区账号限制导致的功能不可用，开发者不承担连带责任。',
  },
  {
    heading: '5. 联系与反馈',
    body: `如对本隐私政策、社区规范或违规内容处理有任何疑问与建议，欢迎通过在线反馈与举报表单（${SUPPORT_FORM_URL}）提交反馈或举报，我们将在 24 小时内响应处理。`,
  },
];
