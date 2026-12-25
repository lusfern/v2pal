const fs = require('fs');
const path = require('path');
const { withXcodeProject } = require('expo/config-plugins');

const EXTENSION_TARGET_NAME = 'V2PalSafariExtension';
const EXTENSION_BUNDLE_SUFFIX = 'SafariExtension';
const EXTENSION_SOURCE_DIR = path.join(__dirname, 'safari-extension');
const EXTENSION_ICON_SOURCE = path.join(__dirname, '..', 'assets', 'app-icons', 'dark-1.png');

const EXTENSION_RESOURCE_FILES = [
  { relativePath: `${EXTENSION_TARGET_NAME}/PrivacyInfo.xcprivacy`, fileType: 'text.xml' },
  { relativePath: `${EXTENSION_TARGET_NAME}/Resources/manifest.json`, fileType: 'text.json' },
  {
    relativePath: `${EXTENSION_TARGET_NAME}/Resources/content.js`,
    fileType: 'sourcecode.javascript',
  },
  { relativePath: `${EXTENSION_TARGET_NAME}/Resources/popup.html`, fileType: 'text.html' },
  {
    relativePath: `${EXTENSION_TARGET_NAME}/Resources/popup.js`,
    fileType: 'sourcecode.javascript',
  },
  { relativePath: `${EXTENSION_TARGET_NAME}/Resources/icon.png`, fileType: 'image.png' },
];

function getSafariExtensionBundleIdentifier(iosBundleIdentifier) {
  const base =
    typeof iosBundleIdentifier === 'string' && iosBundleIdentifier.trim().length > 0
      ? iosBundleIdentifier.trim()
      : 'com.lusitong.v2pal';
  return `${base}.${EXTENSION_BUNDLE_SUFFIX}`;
}

function copySafariExtensionFiles(platformProjectRoot) {
  const targetDir = path.join(platformProjectRoot, EXTENSION_TARGET_NAME);
  const targetResourcesDir = path.join(targetDir, 'Resources');
  fs.mkdirSync(targetResourcesDir, { recursive: true });

  const staticCopies = [
    ['SafariWebExtensionHandler.swift', 'SafariWebExtensionHandler.swift'],
    ['Info.plist', 'Info.plist'],
    ['PrivacyInfo.xcprivacy', 'PrivacyInfo.xcprivacy'],
    ['Resources/manifest.json', 'Resources/manifest.json'],
    ['Resources/content.js', 'Resources/content.js'],
    ['Resources/popup.html', 'Resources/popup.html'],
    ['Resources/popup.js', 'Resources/popup.js'],
  ];

  for (const [srcRel, dstRel] of staticCopies) {
    fs.copyFileSync(
      path.join(EXTENSION_SOURCE_DIR, srcRel),
      path.join(targetDir, dstRel),
    );
  }

  if (fs.existsSync(EXTENSION_ICON_SOURCE)) {
    fs.copyFileSync(EXTENSION_ICON_SOURCE, path.join(targetResourcesDir, 'icon.png'));
  }

  return targetDir;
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

function ensureFileReferenceInGroup(xcodeProject, groupKey, { relativePath, fileType }) {
  const group = xcodeProject.getPBXGroupByKey(groupKey);
  const fileRefs = xcodeProject.pbxFileReferenceSection();
  const displayName = path.basename(relativePath);

  if (group && Array.isArray(group.children)) {
    for (const child of group.children) {
      const ref = fileRefs[child.value];
      const rawPath = ref && typeof ref.path === 'string' ? ref.path.replace(/^"|"$/g, '') : '';
      if (rawPath === relativePath) {
        return child.value;
      }
    }
  }

  const fileRefUuid = xcodeProject.generateUuid();
  fileRefs[fileRefUuid] = {
    isa: 'PBXFileReference',
    includeInIndex: 1,
    lastKnownFileType: fileType,
    name: `"${displayName}"`,
    path: `"${relativePath}"`,
    sourceTree: '"<group>"',
  };
  fileRefs[`${fileRefUuid}_comment`] = displayName;

  if (group && Array.isArray(group.children)) {
    group.children.push({
      value: fileRefUuid,
      comment: displayName,
    });
  }

  return fileRefUuid;
}

function ensureBuildFileInPhase(xcodeProject, phase, fileRefUuid, commentName, phaseLabel) {
  if (!phase) return;
  const buildFiles = xcodeProject.pbxBuildFileSection();
  const alreadyLinked = phase.files.some(
    (entry) => buildFiles[entry.value]?.fileRef === fileRefUuid,
  );
  if (alreadyLinked) return;

  const buildFileUuid = xcodeProject.generateUuid();
  buildFiles[buildFileUuid] = {
    isa: 'PBXBuildFile',
    fileRef: fileRefUuid,
    fileRef_comment: commentName,
  };
  buildFiles[`${buildFileUuid}_comment`] = `${commentName} in ${phaseLabel}`;
  phase.files.push({
    value: buildFileUuid,
    comment: `${commentName} in ${phaseLabel}`,
  });
}

function readMainTargetBuildSettings(xcodeProject) {
  const mainTarget = xcodeProject.getFirstTarget();
  const configListId = mainTarget?.firstTarget?.buildConfigurationList;
  const configLists = xcodeProject.pbxXCConfigurationList();
  const buildConfigs = xcodeProject.pbxXCBuildConfigurationSection();
  const list = configListId ? configLists[configListId] : null;
  const firstConfigId = list?.buildConfigurations?.[0]?.value;
  const settings = firstConfigId ? buildConfigs[firstConfigId]?.buildSettings : null;
  return {
    mainTargetUuid: mainTarget?.uuid || null,
    deploymentTarget: settings?.IPHONEOS_DEPLOYMENT_TARGET || '16.4',
    developmentTeam: settings?.DEVELOPMENT_TEAM || null,
    marketingVersion: settings?.MARKETING_VERSION || null,
    currentProjectVersion: settings?.CURRENT_PROJECT_VERSION || null,
  };
}

function applyExtensionBuildSettings(xcodeProject, targetUuid, options) {
  const target = xcodeProject.pbxNativeTargetSection()[targetUuid];
  const configListId = target?.buildConfigurationList;
  const configLists = xcodeProject.pbxXCConfigurationList();
  const buildConfigs = xcodeProject.pbxXCBuildConfigurationSection();
  const list = configListId ? configLists[configListId] : null;
  if (!list || !Array.isArray(list.buildConfigurations)) {
    return;
  }

  for (const ref of list.buildConfigurations) {
    const config = buildConfigs[ref.value];
    if (!config || !config.buildSettings) continue;
    const bs = config.buildSettings;
    bs.APPLICATION_EXTENSION_API_ONLY = 'YES';
    bs.CLANG_ENABLE_MODULES = 'YES';
    bs.CODE_SIGN_STYLE = 'Automatic';
    bs.CURRENT_PROJECT_VERSION = options.currentProjectVersion || `"${options.buildNumber}"`;
    bs.GENERATE_INFOPLIST_FILE = 'NO';
    bs.INFOPLIST_FILE = `"${EXTENSION_TARGET_NAME}/Info.plist"`;
    bs.IPHONEOS_DEPLOYMENT_TARGET = options.deploymentTarget || '16.4';
    bs.LD_RUNPATH_SEARCH_PATHS = '"$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"';
    bs.MARKETING_VERSION = options.marketingVersion || `"${options.version}"`;
    bs.PRODUCT_BUNDLE_IDENTIFIER = `"${options.bundleIdentifier}"`;
    bs.PRODUCT_NAME = '"$(TARGET_NAME)"';
    bs.SKIP_INSTALL = 'YES';
    bs.SWIFT_EMIT_LOC_STRINGS = 'YES';
    bs.SWIFT_VERSION = '5.0';
    bs.TARGETED_DEVICE_FAMILY = '"1,2"';
    if (options.developmentTeam) {
      bs.DEVELOPMENT_TEAM = options.developmentTeam;
    }
  }
}

function ensureSafariServicesFramework(xcodeProject, targetUuid) {
  let frameworksPhase = getBuildPhaseForTarget(
    xcodeProject,
    'PBXFrameworksBuildPhase',
    targetUuid,
  );
  if (!frameworksPhase) {
    xcodeProject.addBuildPhase(
      [],
      'PBXFrameworksBuildPhase',
      'Frameworks',
      targetUuid,
      'app_extension',
      '""',
    );
    frameworksPhase = getBuildPhaseForTarget(
      xcodeProject,
      'PBXFrameworksBuildPhase',
      targetUuid,
    );
  }
  if (!frameworksPhase) return;

  const fileRefs = xcodeProject.pbxFileReferenceSection();
  let frameworkRefUuid = null;
  for (const [key, value] of Object.entries(fileRefs)) {
    if (key.endsWith('_comment') || !value || typeof value !== 'object') continue;
    const rawPath = typeof value.path === 'string' ? value.path.replace(/^"|"$/g, '') : '';
    if (rawPath === 'System/Library/Frameworks/SafariServices.framework') {
      frameworkRefUuid = key;
      break;
    }
  }

  if (!frameworkRefUuid) {
    frameworkRefUuid = xcodeProject.generateUuid();
    fileRefs[frameworkRefUuid] = {
      isa: 'PBXFileReference',
      lastKnownFileType: 'wrapper.framework',
      name: 'SafariServices.framework',
      path: 'System/Library/Frameworks/SafariServices.framework',
      sourceTree: 'SDKROOT',
    };
    fileRefs[`${frameworkRefUuid}_comment`] = 'SafariServices.framework';
  }

  ensureBuildFileInPhase(
    xcodeProject,
    frameworksPhase,
    frameworkRefUuid,
    'SafariServices.framework',
    'Frameworks',
  );
}

/**
 * Add the V2PalSafariExtension iOS Safari Web Extension target during `expo prebuild`.
 * Strictly iOS-only; Android is unaffected.
 */
function withSafariExtension(config) {
  return withXcodeProject(config, (modConfig) => {
    const project = modConfig.modResults;
    const platformProjectRoot = modConfig.modRequest.platformProjectRoot;
    const bundleIdentifier = getSafariExtensionBundleIdentifier(config.ios?.bundleIdentifier);

    copySafariExtensionFiles(platformProjectRoot);

    const mainMeta = readMainTargetBuildSettings(project);
    let targetUuid = project.findTargetKey(EXTENSION_TARGET_NAME);

    if (!targetUuid) {
      const target = project.addTarget(
        EXTENSION_TARGET_NAME,
        'app_extension',
        EXTENSION_TARGET_NAME,
        bundleIdentifier,
      );
      targetUuid = target.uuid;
    }

    let groupKey = project.findPBXGroupKey({ name: EXTENSION_TARGET_NAME });

    if (!groupKey) {
      // Omit group `path` and use target-prefixed relative file paths so generic filenames like
      // Info.plist or PrivacyInfo.xcprivacy never collide with other extension targets (e.g. expo-widgets).
      const created = project.addPbxGroup([], EXTENSION_TARGET_NAME, undefined, '"<group>"');
      groupKey = created.uuid;
      const createdGroup = project.getPBXGroupByKey(groupKey);
      if (createdGroup) {
        delete createdGroup.path;
      }
      const rootProject = project.getFirstProject().firstProject;
      project.addToPbxGroup(groupKey, rootProject.mainGroup);
    }

    // Ensure Info.plist is referenced in group with a unique target-prefixed path (not in Resources)
    ensureFileReferenceInGroup(project, groupKey, {
      relativePath: `${EXTENSION_TARGET_NAME}/Info.plist`,
      fileType: 'text.plist.xml',
    });

    // Ensure Sources phase & SafariWebExtensionHandler.swift
    let sourcesPhase = getBuildPhaseForTarget(project, 'PBXSourcesBuildPhase', targetUuid);
    if (!sourcesPhase) {
      project.addBuildPhase(
        [],
        'PBXSourcesBuildPhase',
        'Sources',
        targetUuid,
        'app_extension',
        '""',
      );
      sourcesPhase = getBuildPhaseForTarget(project, 'PBXSourcesBuildPhase', targetUuid);
    }
    const handlerFileRef = ensureFileReferenceInGroup(project, groupKey, {
      relativePath: `${EXTENSION_TARGET_NAME}/SafariWebExtensionHandler.swift`,
      fileType: 'sourcecode.swift',
    });
    ensureBuildFileInPhase(
      project,
      sourcesPhase,
      handlerFileRef,
      'SafariWebExtensionHandler.swift',
      'Sources',
    );

    // Ensure Resources phase & web extension resources (flattened into .appex root)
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

    for (const resource of EXTENSION_RESOURCE_FILES) {
      const refUuid = ensureFileReferenceInGroup(project, groupKey, resource);
      ensureBuildFileInPhase(
        project,
        resourcesPhase,
        refUuid,
        path.basename(resource.relativePath),
        'Resources',
      );
    }

    ensureSafariServicesFramework(project, targetUuid);

    applyExtensionBuildSettings(project, targetUuid, {
      bundleIdentifier,
      deploymentTarget: mainMeta.deploymentTarget,
      developmentTeam: mainMeta.developmentTeam,
      marketingVersion: mainMeta.marketingVersion,
      currentProjectVersion: mainMeta.currentProjectVersion,
      version: config.version || '1.0.0',
      buildNumber: config.ios?.buildNumber || '1',
    });

    if (mainMeta.mainTargetUuid) {
      const mainTargetObj = project.pbxNativeTargetSection()[mainMeta.mainTargetUuid];
      const existingDeps = Array.isArray(mainTargetObj?.dependencies)
        ? mainTargetObj.dependencies
        : [];
      const depSection = project.hash.project.objects.PBXTargetDependency || {};
      const alreadyDepends = existingDeps.some(
        (dep) => depSection[dep.value]?.target === targetUuid,
      );
      if (!alreadyDepends) {
        project.addTargetDependency(mainMeta.mainTargetUuid, [targetUuid]);
      }
    }

    return modConfig;
  });
}

withSafariExtension.EXTENSION_TARGET_NAME = EXTENSION_TARGET_NAME;
withSafariExtension.EXTENSION_RESOURCE_FILES = EXTENSION_RESOURCE_FILES;
withSafariExtension.getSafariExtensionBundleIdentifier = getSafariExtensionBundleIdentifier;

module.exports = withSafariExtension;
