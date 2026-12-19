const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// Expo Router 会收集 src/app 下所有页面。非开发构建从 Metro 文件列表中移除调试路由和组件。
if (process.env.NODE_ENV !== 'development' || process.env.EXPO_PRODUCTION_BUILD === '1') {
  config.resolver.blockList = [
    ...config.resolver.blockList,
    /(?:^|[\\/])src[\\/](?:app[\\/]developer|dev)(?:[\\/]|$)/,
  ];
}

const expoVectorIconsShim = path.resolve(__dirname, 'src/shims/expo-vector-icons.tsx');
const originalResolveRequest = config.resolver.resolveRequest;
const originalGetTransformOptions = config.transformer?.getTransformOptions;

config.transformer = {
  ...config.transformer,
  getTransformOptions: async (entryPoints, options, getDependenciesOf) => {
    const base = originalGetTransformOptions
      ? await originalGetTransformOptions(entryPoints, options, getDependenciesOf)
      : {};
    return {
      ...base,
      transform: {
        ...base?.transform,
        inlineRequires: options?.platform !== 'web',
      },
    };
  },
};

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@expo/vector-icons') {
    return {
      filePath: expoVectorIconsShim,
      type: 'sourceFile',
    };
  }
  if (originalResolveRequest) {
    return originalResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
