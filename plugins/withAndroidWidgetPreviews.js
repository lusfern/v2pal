const fs = require('fs');
const path = require('path');
const { withFinalizedMod } = require('expo/config-plugins');

const PREVIEW_ASSETS_DIR = path.join('assets', 'widget-previews', 'android');

const WIDGET_PREVIEWS = [
  {
    infoFile: 'hot_topics_widget_info.xml',
    drawableName: 'hot_topics_widget_preview',
    lightAsset: 'hot_topics_preview_light.png',
    darkAsset: 'hot_topics_preview_dark.png',
  },
  {
    infoFile: 'hot_topic_poster_widget_info.xml',
    drawableName: 'hot_topic_poster_widget_preview',
    lightAsset: 'hot_topic_poster_preview_light.png',
    darkAsset: 'hot_topic_poster_preview_dark.png',
  },
  {
    infoFile: 'daily_checkin_widget_info.xml',
    drawableName: 'daily_checkin_widget_preview',
    lightAsset: 'daily_checkin_preview_light.png',
    darkAsset: 'daily_checkin_preview_dark.png',
  },
  {
    infoFile: 'node_topics_widget_info.xml',
    drawableName: 'node_topics_widget_preview',
    lightAsset: 'node_topics_preview_light.png',
    darkAsset: 'node_topics_preview_dark.png',
  },
];

function upsertPreviewImageAttr(xmlContent, drawableName) {
  const attrValue = `android:previewImage="@drawable/${drawableName}"`;
  if (/android:previewImage="[^"]*"/.test(xmlContent)) {
    return xmlContent.replace(/android:previewImage="[^"]*"/, attrValue);
  }
  return xmlContent.replace(/(\s*\/>)\s*$/, `\n  ${attrValue}$1\n`);
}

/**
 * Copy light/dark widget preview PNGs into drawable-nodpi / drawable-night-nodpi
 * and wire android:previewImage in each generated *_widget_info.xml.
 */
function withAndroidWidgetPreviews(config) {
  return withFinalizedMod(config, [
    'android',
    async (modConfig) => {
      const { projectRoot, platformProjectRoot } = modConfig.modRequest;
      const resDir = path.join(platformProjectRoot, 'app', 'src', 'main', 'res');
      const lightDrawableDir = path.join(resDir, 'drawable-nodpi');
      const darkDrawableDir = path.join(resDir, 'drawable-night-nodpi');
      const xmlDir = path.join(resDir, 'xml');

      fs.mkdirSync(lightDrawableDir, { recursive: true });
      fs.mkdirSync(darkDrawableDir, { recursive: true });

      for (const entry of WIDGET_PREVIEWS) {
        const lightSrc = path.join(projectRoot, PREVIEW_ASSETS_DIR, entry.lightAsset);
        const darkSrc = path.join(projectRoot, PREVIEW_ASSETS_DIR, entry.darkAsset);

        if (!fs.existsSync(lightSrc)) {
          throw new Error(`Missing Android widget light preview asset: ${lightSrc}`);
        }
        if (!fs.existsSync(darkSrc)) {
          throw new Error(`Missing Android widget dark preview asset: ${darkSrc}`);
        }

        const drawableFile = `${entry.drawableName}.png`;
        fs.copyFileSync(lightSrc, path.join(lightDrawableDir, drawableFile));
        fs.copyFileSync(darkSrc, path.join(darkDrawableDir, drawableFile));

        const infoPath = path.join(xmlDir, entry.infoFile);
        if (fs.existsSync(infoPath)) {
          const originalXml = fs.readFileSync(infoPath, 'utf8');
          const updatedXml = upsertPreviewImageAttr(originalXml, entry.drawableName);
          if (updatedXml !== originalXml) {
            fs.writeFileSync(infoPath, updatedXml, 'utf8');
          }
        }
      }

      return modConfig;
    },
  ]);
}

module.exports = withAndroidWidgetPreviews;
