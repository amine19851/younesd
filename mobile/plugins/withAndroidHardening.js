const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Ensures AndroidManifest disables Auto Backup of local app storage (AsyncStorage / metadata)
 * and declares native RTL support for Arabic-first layouts.
 */
module.exports = function withAndroidHardening(config) {
  return withAndroidManifest(config, modConfig => {
    const manifest = modConfig.modResults.manifest;
    const application = manifest?.application?.[0];
    if (application && application.$) {
      application.$['android:allowBackup'] = 'false';
      application.$['android:supportsRtl'] = 'true';
      application.$['android:largeHeap'] = 'true';
    }
    return modConfig;
  });
};
