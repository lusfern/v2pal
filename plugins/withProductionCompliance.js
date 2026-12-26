const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const {
  IOSConfig,
  withBaseMod,
  withFinalizedMod,
  withGradleProperties,
} = require('expo/config-plugins');
const withWidgetLiveFetch = require('./withWidgetLiveFetch');

/**
 * Wrap a mod so `action` runs AFTER all normal `withMod` handlers in the chain.
 */
function withPostMod(config, { platform, mod, isIntrospective = false, action }) {
  return withBaseMod(config, {
    platform,
    mod,
    isProvider: false,
    isIntrospective,
    async action({ modRequest: { nextMod, ...modRequest }, ...rest }) {
      const results = await nextMod({ ...rest, modRequest });
      return action(results);
    },
  });
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Convert an 8-bit non-interlaced RGBA PNG (colorType 6) to opaque RGB PNG (colorType 2).
 * Returns true if the file was modified.
 */
function stripPngAlphaIfNeeded(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return false;
  }

  let ihdr = null;
  const idatChunks = [];
  let offset = 8;

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataEnd = offset + 8 + length;
    if (dataEnd + 4 > buf.length) {
      return false;
    }
    const data = buf.subarray(offset + 8, dataEnd);
    if (type === 'IHDR') {
      ihdr = Buffer.from(data);
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!ihdr || ihdr.length < 13 || idatChunks.length === 0) {
    return false;
  }

  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const bitDepth = ihdr[8];
  const colorType = ihdr[9];
  const compression = ihdr[10];
  const filterMethod = ihdr[11];
  const interlace = ihdr[12];

  if (
    colorType !== 6 ||
    bitDepth !== 8 ||
    compression !== 0 ||
    filterMethod !== 0 ||
    interlace !== 0 ||
    width === 0 ||
    height === 0
  ) {
    return false;
  }

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const bpp = 4;
  const stride = width * bpp;
  if (inflated.length !== height * (stride + 1)) {
    return false;
  }

  const outStride = width * 3;
  const outRaw = Buffer.allocUnsafe(height * (outStride + 1));
  let prev = Buffer.alloc(stride);
  let curr = Buffer.allocUnsafe(stride);

  for (let y = 0; y < height; y += 1) {
    const inRowOffset = y * (stride + 1);
    const filterType = inflated[inRowOffset];
    const scanlineOffset = inRowOffset + 1;

    for (let i = 0; i < stride; i += 1) {
      const x = inflated[scanlineOffset + i];
      const a = i >= bpp ? curr[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;

      if (filterType === 0) {
        curr[i] = x;
      } else if (filterType === 1) {
        curr[i] = (x + a) & 0xff;
      } else if (filterType === 2) {
        curr[i] = (x + b) & 0xff;
      } else if (filterType === 3) {
        curr[i] = (x + ((a + b) >> 1)) & 0xff;
      } else if (filterType === 4) {
        curr[i] = (x + paethPredictor(a, b, c)) & 0xff;
      } else {
        return false;
      }
    }

    const outRowOffset = y * (outStride + 1);
    outRaw[outRowOffset] = 0;
    for (let px = 0; px < width; px += 1) {
      const srcIdx = px * 4;
      const dstIdx = outRowOffset + 1 + px * 3;
      const r = curr[srcIdx];
      const g = curr[srcIdx + 1];
      const b = curr[srcIdx + 2];
      const alpha = curr[srcIdx + 3];

      if (alpha === 255) {
        outRaw[dstIdx] = r;
        outRaw[dstIdx + 1] = g;
        outRaw[dstIdx + 2] = b;
      } else {
        outRaw[dstIdx] = Math.round((r * alpha + 255 * (255 - alpha)) / 255);
        outRaw[dstIdx + 1] = Math.round((g * alpha + 255 * (255 - alpha)) / 255);
        outRaw[dstIdx + 2] = Math.round((b * alpha + 255 * (255 - alpha)) / 255);
      }
    }

    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  ihdr[9] = 2;
  const compressed = zlib.deflateSync(outRaw);
  const output = Buffer.concat([
    PNG_SIGNATURE,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(filePath, output);
  return true;
}

const WIDGET_TARGET_NAME = 'ExpoWidgetsTarget';
const PRIVACY_FILE_NAME = 'PrivacyInfo.xcprivacy';
const POSTER_PREVIEW_ASSET_SRC = path.join(
  'assets',
  'widget-previews',
  'ios',
  'hot_topic_poster_preview.jpg',
);
const POSTER_PREVIEW_FILE_NAME = 'hot_topic_poster_preview.jpg';

const WIDGET_PRIVACY_MANIFEST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>NSPrivacyAccessedAPITypes</key>
	<array>
		<dict>
			<key>NSPrivacyAccessedAPIType</key>
			<string>NSPrivacyAccessedAPICategoryUserDefaults</string>
			<key>NSPrivacyAccessedAPITypeReasons</key>
			<array>
				<string>CA92.1</string>
				<string>1C8F.1</string>
			</array>
		</dict>
	</array>
	<key>NSPrivacyCollectedDataTypes</key>
	<array/>
	<key>NSPrivacyTracking</key>
	<false/>
</dict>
</plist>
`;

function isProductionBuild() {
  return (
    process.env.EAS_BUILD_PROFILE === 'production' ||
    process.env.EAS_BUILD_PROFILE === 'production-apk' ||
    process.env.EXPO_PRODUCTION_BUILD === '1'
  );
}

function isAndroidApkBuild() {
  return (
    process.env.EAS_BUILD_PROFILE === 'production-apk' ||
    process.env.EXPO_ANDROID_APK_BUILD === '1'
  );
}

/**
 * Clean up development-only Info.plist keys injected by expo-dev-client when building for production.
 */
function withProductionInfoPlistCleanup(config) {
  return withPostMod(config, {
    platform: 'ios',
    mod: 'infoPlist',
    isIntrospective: true,
    action: (modConfig) => {
      const plist = modConfig.modResults;

      // Remove unused Face ID permission description if still present from defaults
      if (
        typeof plist.NSFaceIDUsageDescription === 'string' &&
        plist.NSFaceIDUsageDescription.includes('Face ID biometric data')
      ) {
        delete plist.NSFaceIDUsageDescription;
      }

      if (!isProductionBuild()) {
        return modConfig;
      }

      // Strip expo-dev-launcher local network description
      if (
        typeof plist.NSLocalNetworkUsageDescription === 'string' &&
        plist.NSLocalNetworkUsageDescription.includes('Expo Dev Launcher')
      ) {
        delete plist.NSLocalNetworkUsageDescription;
      }

      // Strip _expo._tcp Bonjour service
      if (Array.isArray(plist.NSBonjourServices)) {
        const filtered = plist.NSBonjourServices.filter(
          (service) => typeof service === 'string' && service !== '_expo._tcp',
        );
        if (filtered.length > 0) {
          plist.NSBonjourServices = filtered;
        } else {
          delete plist.NSBonjourServices;
        }
      }

      // Strip development-only exp+* URL schemes
      if (Array.isArray(plist.CFBundleURLTypes)) {
        plist.CFBundleURLTypes = plist.CFBundleURLTypes.map((entry) => {
          if (!entry || !Array.isArray(entry.CFBundleURLSchemes)) {
            return entry;
          }
          return {
            ...entry,
            CFBundleURLSchemes: entry.CFBundleURLSchemes.filter(
              (scheme) => typeof scheme === 'string' && !scheme.startsWith('exp+'),
            ),
          };
        }).filter(
          (entry) =>
            entry && Array.isArray(entry.CFBundleURLSchemes) && entry.CFBundleURLSchemes.length > 0,
        );
      }

      // Remove NSAllowsLocalNetworking from ATS in production builds
      if (plist.NSAppTransportSecurity && typeof plist.NSAppTransportSecurity === 'object') {
        delete plist.NSAppTransportSecurity.NSAllowsLocalNetworking;
      }

      return modConfig;
    },
  });
}

function getBuildPhaseForTarget(xcodeProject, buildPhaseType, targetUuid) {
  const objects = xcodeProject.hash.project.objects;
  const phaseSection = objects[buildPhaseType];
  const target = xcodeProject.pbxNativeTargetSection()[targetUuid];
  if (!phaseSection || !target || !Array.isArray(target.buildPhases)) {
    return null;
  }
  const match = target.buildPhases.find((phase) => phaseSection[phase.value]);
  return match ? phaseSection[match.value] : null;
}

function addResourceFileToWidgetTarget(project, targetUuid, fileName, lastKnownFileType) {
  const groupKey =
    project.findPBXGroupKey({ name: WIDGET_TARGET_NAME }) ||
    project.findPBXGroupKey({ path: WIDGET_TARGET_NAME });
  if (!groupKey) {
    return;
  }

  const group = project.getPBXGroupByKey(groupKey);
  const fileRefs = project.pbxFileReferenceSection();

  let fileRefUuid = null;
  if (group && Array.isArray(group.children)) {
    for (const child of group.children) {
      const ref = fileRefs[child.value];
      const rawPath = ref && typeof ref.path === 'string' ? ref.path.replace(/^"|"$/g, '') : '';
      if (rawPath === fileName || rawPath.endsWith(`/${fileName}`)) {
        fileRefUuid = child.value;
        break;
      }
    }
  }

  if (!fileRefUuid) {
    fileRefUuid = project.generateUuid();
    fileRefs[fileRefUuid] = {
      isa: 'PBXFileReference',
      includeInIndex: 1,
      lastKnownFileType,
      name: fileName,
      path: fileName,
      sourceTree: '"<group>"',
    };
    fileRefs[`${fileRefUuid}_comment`] = fileName;

    if (group && Array.isArray(group.children)) {
      group.children.push({
        value: fileRefUuid,
        comment: fileName,
      });
    }
  }

  let resourcesPhase = getBuildPhaseForTarget(project, 'PBXResourcesBuildPhase', targetUuid);
  if (!resourcesPhase) {
    project.addBuildPhase(
      [],
      'PBXResourcesBuildPhase',
      'Resources',
      targetUuid,
      'app_extension',
      '""',
    );
    resourcesPhase = getBuildPhaseForTarget(project, 'PBXResourcesBuildPhase', targetUuid);
  }

  if (resourcesPhase) {
    const buildFiles = project.pbxBuildFileSection();
    const alreadyLinked = resourcesPhase.files.some(
      (entry) => buildFiles[entry.value]?.fileRef === fileRefUuid,
    );
    if (!alreadyLinked) {
      const buildFileUuid = project.generateUuid();
      buildFiles[buildFileUuid] = {
        isa: 'PBXBuildFile',
        fileRef: fileRefUuid,
        fileRef_comment: fileName,
      };
      buildFiles[`${buildFileUuid}_comment`] = `${fileName} in Resources`;
      resourcesPhase.files.push({
        value: buildFileUuid,
        comment: `${fileName} in Resources`,
      });
    }
  }
}

/**
 * Ensure ExpoWidgetsTarget includes its own PrivacyInfo.xcprivacy declaring App Group UserDefaults (1C8F.1)
 * and the bundled preview cover image for HotTopicPosterWidget gallery previews.
 */
function withWidgetPrivacyManifest(config) {
  return withPostMod(config, {
    platform: 'ios',
    mod: 'xcodeproj',
    action: (modConfig) => {
      const project = modConfig.modResults;
      const targetUuid = project.findTargetKey(WIDGET_TARGET_NAME);
      if (!targetUuid) {
        return modConfig;
      }

      const widgetDir = path.join(modConfig.modRequest.platformProjectRoot, WIDGET_TARGET_NAME);
      const privacyFilePath = path.join(widgetDir, PRIVACY_FILE_NAME);
      fs.mkdirSync(widgetDir, { recursive: true });
      fs.writeFileSync(privacyFilePath, WIDGET_PRIVACY_MANIFEST_XML, 'utf8');
      addResourceFileToWidgetTarget(project, targetUuid, PRIVACY_FILE_NAME, 'text.xml');

      const posterPreviewSrcPath = path.join(
        modConfig.modRequest.projectRoot,
        POSTER_PREVIEW_ASSET_SRC,
      );
      if (fs.existsSync(posterPreviewSrcPath)) {
        const posterPreviewDestPath = path.join(widgetDir, POSTER_PREVIEW_FILE_NAME);
        fs.copyFileSync(posterPreviewSrcPath, posterPreviewDestPath);
        addResourceFileToWidgetTarget(project, targetUuid, POSTER_PREVIEW_FILE_NAME, 'image.jpeg');
      }

      return modConfig;
    },
  });
}

/**
 * Strip alpha channel from all iOS appiconset PNGs to satisfy App Store ITMS-90717.
 */
function withOpaqueAppIcons(config) {
  return withFinalizedMod(config, [
    'ios',
    async (modConfig) => {
      const projectName = IOSConfig.XcodeUtils.getProjectName(modConfig.modRequest.projectRoot);
      const xcassetsDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        projectName,
        'Images.xcassets',
      );
      if (!fs.existsSync(xcassetsDir)) {
        return modConfig;
      }

      const entries = fs.readdirSync(xcassetsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.endsWith('.appiconset')) {
          continue;
        }
        const iconSetDir = path.join(xcassetsDir, entry.name);
        for (const file of fs.readdirSync(iconSetDir)) {
          if (file.toLowerCase().endsWith('.png')) {
            stripPngAlphaIfNeeded(path.join(iconSetDir, file));
          }
        }
      }
      return modConfig;
    },
  ]);
}

function setGradleProperty(properties, key, value) {
  const existing = properties.find((item) => item.type === 'property' && item.key === key);
  if (existing) {
    existing.value = value;
  } else {
    properties.push({ type: 'property', key, value });
  }
}

function applyProductionAndroidGradleProperties(properties, { production, apkBuild }) {
  if (!production) {
    return properties;
  }

  // Target 64-bit ARM devices for both Play AAB and direct APK to drop unused x86/x86_64/32-bit ABIs.
  setGradleProperty(properties, 'reactNativeArchitectures', 'arm64-v8a');

  if (apkBuild) {
    // Shrink direct-download APK size by compressing native libraries.
    setGradleProperty(properties, 'expo.useLegacyPackaging', 'true');
  } else {
    // Google Play AAB requires uncompressed 16 KB-aligned native libs.
    setGradleProperty(properties, 'expo.useLegacyPackaging', 'false');
  }

  return properties;
}

/**
 * Configure Android native library packaging for production APK vs Google Play AAB builds.
 */
function withProductionAndroidApkSize(config) {
  return withGradleProperties(config, (modConfig) => {
    applyProductionAndroidGradleProperties(modConfig.modResults, {
      production: isProductionBuild(),
      apkBuild: isAndroidApkBuild(),
    });
    return modConfig;
  });
}

function applyProductionAndroidManifestCleanup(androidManifest, { production }) {
  if (!production || !androidManifest?.manifest) {
    return androidManifest;
  }

  const manifest = androidManifest.manifest;
  manifest.$ = manifest.$ || {};
  if (!manifest.$['xmlns:tools']) {
    manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
  }

  // Ensure dev-only SYSTEM_ALERT_WINDOW is removed even if a library merges it in.
  const permissions = Array.isArray(manifest['uses-permission'])
    ? manifest['uses-permission']
    : [];
  const existingAlertPermission = permissions.find(
    (entry) => entry?.$?.['android:name'] === 'android.permission.SYSTEM_ALERT_WINDOW',
  );
  if (existingAlertPermission) {
    existingAlertPermission.$['tools:node'] = 'remove';
  } else {
    permissions.push({
      $: {
        'android:name': 'android.permission.SYSTEM_ALERT_WINDOW',
        'tools:node': 'remove',
      },
    });
  }
  manifest['uses-permission'] = permissions;

  // Strip development-only exp+* URL schemes from activity intent-filters.
  const applications = Array.isArray(manifest.application) ? manifest.application : [];
  for (const app of applications) {
    const activities = Array.isArray(app?.activity) ? app.activity : [];
    for (const activity of activities) {
      const filters = Array.isArray(activity?.['intent-filter']) ? activity['intent-filter'] : [];
      for (const filter of filters) {
        if (!Array.isArray(filter?.data)) {
          continue;
        }
        filter.data = filter.data.filter((item) => {
          const scheme = item?.$?.['android:scheme'];
          return typeof scheme !== 'string' || !scheme.startsWith('exp+');
        });
      }
    }
  }

  return androidManifest;
}

function applyAndroidDistributionChannelMetadata(androidManifest, { production, apkBuild }) {
  if (!production || !androidManifest?.manifest) {
    return androidManifest;
  }

  const applications = Array.isArray(androidManifest.manifest.application)
    ? androidManifest.manifest.application
    : [];
  const mainApp = applications[0];
  if (!mainApp) {
    return androidManifest;
  }

  const channelValue = apkBuild ? 'apk' : 'play';
  const metaDataList = Array.isArray(mainApp['meta-data']) ? mainApp['meta-data'] : [];
  const existing = metaDataList.find(
    (entry) => entry?.$?.['android:name'] === 'com.v2pal.distribution_channel',
  );
  if (existing) {
    existing.$['android:value'] = channelValue;
  } else {
    metaDataList.push({
      $: {
        'android:name': 'com.v2pal.distribution_channel',
        'android:value': channelValue,
      },
    });
  }
  mainApp['meta-data'] = metaDataList;

  return androidManifest;
}

/**
 * Clean up development-only AndroidManifest permissions and exp+* schemes in production builds,
 * and stamp the native distribution channel ("apk" vs "play") so OTA updates never overwrite it.
 */
function withProductionAndroidManifestCleanup(config) {
  return withPostMod(config, {
    platform: 'android',
    mod: 'manifest',
    isIntrospective: true,
    action: (modConfig) => {
      const production = isProductionBuild();
      applyProductionAndroidManifestCleanup(modConfig.modResults, {
        production,
      });
      applyAndroidDistributionChannelMetadata(modConfig.modResults, {
        production,
        apkBuild: isAndroidApkBuild(),
      });
      return modConfig;
    },
  });
}

function withProductionCompliance(config) {
  config = withProductionInfoPlistCleanup(config);
  config = withWidgetPrivacyManifest(config);
  config = withWidgetLiveFetch(config);
  config = withOpaqueAppIcons(config);
  config = withProductionAndroidApkSize(config);
  config = withProductionAndroidManifestCleanup(config);
  return config;
}

withProductionCompliance.stripPngAlphaIfNeeded = stripPngAlphaIfNeeded;
withProductionCompliance.applyProductionAndroidGradleProperties =
  applyProductionAndroidGradleProperties;
withProductionCompliance.applyProductionAndroidManifestCleanup =
  applyProductionAndroidManifestCleanup;
withProductionCompliance.applyAndroidDistributionChannelMetadata =
  applyAndroidDistributionChannelMetadata;

module.exports = withProductionCompliance;
