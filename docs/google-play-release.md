# V2Pal Google Play 发布指南与提审资料

本文件整理了 `V2Pal` (`com.lusitong.v2pal`) 上架 Google Play 所需的构建命令、商店文案、数据安全申报、隐私政策模板及合规检查清单。

---

## 一、构建与提审命令

### 1. 打 Google Play 生产包（`.aab`）

```bash
# 本地构建（已配置 buildType=app-bundle，且关闭 useLegacyPackaging 以满足 16 KB 页面对齐）
pnpm run build:android:local

# 或云端 EAS 构建
npx eas-cli@latest build --profile production --platform android
```

如需继续为 GitHub Releases 打直装 `.apk`（单 `arm64-v8a` 紧凑包）：

```bash
pnpm run build:android:apk:local
```

### 2. 首次上传与后续自动化提交

1. **首次版本必须手动上传**：打开 Google Play Console → 创建应用 → 进入 **测试 > 内部测试（Internal Testing）** → 创建版本 → 手动上传生成的 `.aab` 文件。
2. **同步 Firebase Play App Signing 指纹**：
   - 在 Play Console 左侧进入 **测试和发布 > 设置 > 应用签名（App signing）**。
   - 复制 **应用签名密钥证书（App signing key certificate）** 的 `SHA-1` 和 `SHA-256`。
   - 打开 Firebase Console → 项目设置 → Android 应用（`com.lusitong.v2pal`）→ 添加上述两个指纹，确保正式包推送（FCM）正常。
3. **后续版本自动化提交（可选）**：
   - 在 Google Cloud 创建 Service Account 并下载 JSON 密钥保存为项目根目录的 `google-play-service-account.json`（已加入 `.gitignore` 和 `.easignore`，切勿提交到 Git）。
   - 在 Play Console **用户和权限** 中邀请该 Service Account 邮箱并授予发布权限。
   - 在 `eas.json` 的 `submit.production.android` 中补充 `"serviceAccountKeyPath": "./google-play-service-account.json"` 后，即可运行：
     ```bash
     pnpm run submit:android
     ```

---

## 二、商店图形素材清单

已根据现有高分辨率资源自动生成到 `assets/play-store/`（已在 `.easignore` 中排除，不会打进 App）：

| 素材 | 文件路径 | 尺寸要求 | 状态 |
| --- | --- | --- | --- |
| 应用图标 | `assets/play-store/icon-512x512.png` | 512 × 512 px PNG | 已生成 |
| 置顶大图 (Feature Graphic) | `assets/play-store/feature-graphic-1024x500.png` | 1024 × 500 px PNG | 已生成 |
| Android 手机截图 | 需真机/模拟器截取（至少 2 张，建议 4–8 张） | 9:16 或 16:9，320–3840 px | 待补充 |

> 提示：截图建议使用 Android 真机或模拟器截取（避免直接使用带 iPhone 灵动岛/底部 Home Indicator 的 iOS 截图）。

---

## 三、商店商品详情文案（可直接复制）

### 中文（简体）

- **应用名称**：`V2Pal - V2EX 第三方客户端`
- **简短说明**（≤ 80 字符）：
  `简洁流畅的 V2EX 第三方移动客户端，支持热议主题、节点浏览、每日签到、消息提醒与桌面小组件。`
- **完整说明**：
  ```text
  V2Pal 是一款面向 V2EX 社区用户的非官方第三方客户端，专注于流畅的移动端阅读与互动体验。

  【主要功能】
  • 主题浏览与节点探索：快速浏览今日热议、最新主题及全部 V2EX 节点，支持自定义首页标签。
  • 完整社区互动：支持登录 V2EX 账号后发帖、回复、感谢、收藏、每日自动/手动签到及查看消息提醒。
  • 桌面小组件：提供今日热帖、热议画报、每日签到、节点主题等桌面小组件，随时掌握社区动态。
  • 内容过滤与屏蔽：支持忽略不感兴趣的主题、拉黑指定用户，帮助维护清净的阅读环境。
  • 个性化外观：支持浅色/深色模式、字号调节与多款应用图标切换，适配手机与大屏/折叠屏设备。

  【社区规范与免责声明】
  • V2Pal 为独立的第三方客户端，并非 V2EX 官方应用，与 V2EX 网站无隶属关系。
  • 应用内展示的帖子与回复内容均来自 V2EX 社区用户。如遇到不当内容，您可在应用内屏蔽相关用户或忽略对应主题，或通过 V2EX 官网举报通道进行处理。
  • 开源项目与问题反馈：https://github.com/lusfern/v2pal
  ```

### English (Optional / Default if needed)

- **App Name**: `V2Pal - Unofficial V2EX Client`
- **Short Description** (≤ 80 chars):
  `Clean, fast unofficial V2EX client with widgets, daily check-in & notifications.`
- **Full Description**:
  ```text
  V2Pal is an unofficial third-party mobile client for the V2EX community, crafted for a fast and clean reading experience.

  Key Features:
  • Browse hot topics, latest discussions, and all V2EX nodes with customizable tabs.
  • Sign in with your V2EX account to post, reply, thank, bookmark, check in daily, and receive notifications.
  • Home screen widgets for hot topics, daily check-in status, and favorite nodes.
  • User blocking and topic ignoring tools to filter unwanted user-generated content.
  • Dark/light themes, adjustable font sizes, alternate icons, and large-screen support.

  Disclaimer:
  V2Pal is an independent third-party client and is not affiliated with or officially endorsed by V2EX.
  ```

---

## 四、Google Play 合规表单填写参考

### 1. 应用访问权限（App Access）
- 选择：**部分或全部功能受限（All or some functionality is restricted）**。
- 提供一个可供 Google 审核员登录的 V2EX 测试账号（或 Personal Access Token）及登录入口说明（例如：`打开侧边栏或设置 → 登录 V2EX 账号`）。

### 2. 数据安全（Data Safety）
- **是否收集或分享用户数据**：选 **是（Yes）**（因为登录态/消息推送/社区发帖涉及数据传输；若严格界定为“用户主动向第三方 V2EX 站点提交数据 + FCM 推送设备令牌”，勾选“收集”并注明“不与第三方广告商分享”最稳妥）。
- **传输中是否加密**：选 **是（Yes）**（全部走 HTTPS）。
- **是否提供数据删除方式**：选 **是（Yes）**（说明本地数据可通过退出登录/清除缓存删除；V2EX 账号本身由 v2ex.com 官网管理）。
- **涉及数据类型参考**：
  - `应用活动 / 用户生成内容`（发帖/回复，仅用于应用功能，传输至 V2EX）
  - `设备或其他 ID`（Firebase Cloud Messaging 推送令牌，仅用于推送通知功能，不用于广告跟踪）
  - **数据分享**：全部选 **否**（不向第三方出售或用于广告追踪）。

### 3. 内容分级（Content Rating / IARC）
- 类别：**社交或通信（Social / Communication）** 或 **参考/新闻/社区**。
- 涉及用户生成内容（UGC）：如实勾选“允许用户交互/发布内容”，并确保应用内的**拉黑用户**与**忽略主题**功能正常工作。

### 4. 广告 / 目标受众 / 其他声明
- **广告**：选 **否（No, my app does not contain ads）**。
- **目标受众**：选 **18 岁及以上**（或 16+/18+，避免被归类为儿童应用触发 Families Policy 审核）。
- **新闻 / 金融 / 健康 / 政府应用**：均选 **否**。

---

## 五、隐私政策模板（可托管到 GitHub Pages 或个人站点）

Google Play 要求在 Play Console 填写一个可公开访问的 HTTPS 隐私政策网址（例如通过本仓库开启 GitHub Pages 发布 `privacy.html` 或 `PRIVACY.md`）：

```markdown
# V2Pal 隐私政策

更新日期：2026-12-23

V2Pal 是一款非官方的 V2EX 第三方移动客户端。我们非常重视您的隐私保护，本政策说明 V2Pal 如何处理您的数据：

1. 账号与登录凭据
   - 当您登录 V2EX 账号或配置 Personal Access Token 时，您的 Cookie 与 Token 仅加密保存在您设备的本地安全存储（Android Keystore / iOS Keychain）中，仅用于直接向 v2ex.com 发起请求。
   - V2Pal 不运营任何自建账号服务器，不会向开发者服务器上传您的密码、Cookie 或 Token。

2. 相机与相册权限
   - 仅在您主动选择拍照、上传图片、扫描 V2EX Token 或保存图片到相册时请求相机或相册权限。
   - 所选图片仅用于您主动触发的上传或本地保存操作。

3. 通知推送
   - 若您开启消息提醒，应用会使用 Firebase Cloud Messaging (FCM) / 系统通知服务向您推送未读提醒。设备推送标识仅用于发送通知，不用于广告或跨应用追踪。

4. 数据删除
   - 您可以随时在应用内退出登录、清空本地缓存与浏览历史，或卸载应用以彻底删除本地存储的所有数据。
   - 您在 V2EX 社区发布的主题与回复受 v2ex.com 隐私与服务条款约束。

5. 联系我们
   - 如有任何隐私相关问题，请通过 GitHub Issues 联系：https://github.com/lusfern/v2pal/issues
```

---

## 六、个人新账号封闭测试（Closed Testing）清单

如果你的 Google Play 开发者账号是 **2023 年 11 月之后注册的个人账号**：
1. 在 Play Console 进入 **测试 > 封闭测试（Closed testing）**，创建测试轨道并上传通过验证的 `.aab`。
2. 邀请至少 **12 名测试者**（通过 Google Group 或邮箱列表）加入测试并安装 App。
3. 保持这 12 名测试者**连续 14 天**处于已加入（opted-in）状态，期间可根据反馈推送小更新。
4. 满 14 天后，在 Play Console 首页点击 **申请正式版访问权限（Apply for production access）**，回答测试反馈问卷后即可提交正式版审核。
