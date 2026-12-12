const { AndroidConfig, withAndroidManifest, withMainActivity } = require('expo/config-plugins');

// Let Android honor the user's rotation setting on large displays. Re-evaluate
// on configuration changes because unfolding doesn't necessarily recreate the activity.
const methods = `
  private fun updateLargeScreenOrientation(config: android.content.res.Configuration) {
    val orientation = if (config.smallestScreenWidthDp >= 600 || isInMultiWindowMode) {
      android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    } else {
      android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    }
    if (requestedOrientation != orientation) requestedOrientation = orientation
  }

  override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
    super.onConfigurationChanged(newConfig)
    updateLargeScreenOrientation(newConfig)
  }
`;

module.exports = function withAndroidLargeScreenOrientation(config) {
  config = withAndroidManifest(config, (mod) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(mod.modResults);
    delete activity.$['android:screenOrientation'];
    return mod;
  });

  return withMainActivity(config, (mod) => {
    const activity = mod.modResults;
    if (activity.contents.includes('private fun updateLargeScreenOrientation(')) return mod;
    const onCreate = /override fun onCreate\([^)]*\)\s*\{/;
    if (
      activity.language !== 'kt' ||
      !onCreate.test(activity.contents) ||
      /override fun onConfigurationChanged\(/.test(activity.contents)
    ) {
      throw new Error(
        'Unexpected MainActivity template. Check Android large-screen orientation handling.',
      );
    }
    activity.contents = activity.contents.replace(
      onCreate,
      methods.trim() + '\n\n  $&\n    updateLargeScreenOrientation(resources.configuration)',
    );
    return mod;
  });
};
