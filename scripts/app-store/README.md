# V2Pal App Store 素材生成工具

基于本地 Headless Chrome（CDP 管道模式，零外部依赖）一键生成符合 Apple [App Store Asset Best Practices](https://developer.apple.com/app-store/asset-best-practices/) 的全部 15 张高分辨率不透明 RGB PNG 素材，单次全量渲染仅需约 **4~6 秒**。

## 快速运行

```bash
# 重新生成全部 15 张（截图 + Header + Search），并自动校验尺寸与无 Alpha 通道
node scripts/app-store/generate.mjs

# 仅生成某一部分
node scripts/app-store/generate.mjs --only=screenshots
node scripts/app-store/generate.mjs --only=dynamic-island
node scripts/app-store/generate.mjs --only=duo
node scripts/app-store/generate.mjs --only=banners
```

> 默认调用 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`，如需自定义浏览器路径可设置环境变量 `CHROME_PATH`。

## 目录说明

- `generate.mjs`：统一入口与 `sips` 尺寸/透明通道校验
- `cdp-render.mjs`：单进程 Chrome CDP 管道渲染器（输出精确 2x Retina 像素，无透明通道）
- `render-screenshots.mjs`：iPhone Dynamic Island (`1206×2622`) 与 iPhone Duo (`1398×2034`) 共 12 张截图模板
- `render-banners.mjs`：严格对齐 Apple 官方 Art Safe Area 的 Header (`5244×2950`) 与 Search (`3840×1646`、`3840×2560`) 模板
- `extract-widgets.swift`：从 `1260×2736` iPhone 桌面截图中无损拆出 3 张圆角小组件 + 节点配置卡片
- `sources/`：已裁切/清洗好的界面与小组件底图（直接替换同名文件即可更新画面）

## 后续更新素材流程

1. **只改文案 / 颜色 / 布局**：直接编辑 `render-screenshots.mjs` 或 `render-banners.mjs`，然后运行 `node scripts/app-store/generate.mjs`。
2. **替换真机截图**：把新图覆盖 `scripts/app-store/sources/` 下的对应文件（如 `screen_home_light_clean.png`、`screen_dark_mode_clean.png`、`duo_split.png`），再运行生成命令。
3. **重拆小组件截图**：如果重截了 iPhone 桌面小组件，可执行：
   ```bash
   swift scripts/app-store/extract-widgets.swift /path/to/桌面小组件截图.png /path/to/节点配置截图.png
   node scripts/app-store/generate.mjs
   ```

## Apple Art Safe Area 参数参考

| 资产 | 输出尺寸 (px) | Art Safe Area (px) | Safe Area 起点 (x, y) |
| --- | --- | --- | --- |
| Universal Header | `5244 × 2950` | `1402 × 962` | `(1921, 660)` |
| 21:9 Header / Search | `3840 × 1646` | `1646 × 661` | `(1097, 493)` |
| 3:2 Search Results | `3840 × 2560` | `2168 × 1030` | `(836, 765)` |
