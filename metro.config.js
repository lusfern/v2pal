const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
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
