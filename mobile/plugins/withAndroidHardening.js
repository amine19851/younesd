const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');

/**
 * Patches expo-modules-core JNIDeallocator.kt so the raw background thread
 * "Expo JNI deallocator" never reads the non-thread-safe LinkedHashMap
 * `destructorMap` outside `synchronized(this@JNIDeallocator)`, and catches
 * unexpected Throwables instead of killing the Android process via KillApplicationHandler.
 */
function patchJniDeallocatorSource(source) {
  if (source.includes('val hybridData = synchronized(this@JNIDeallocator)')) {
    return { changed: false, content: source };
  }

  const targetBlock = `        val current = referenceQueue.remove()
        destructorMap[current]?.resetNative()
        synchronized(this@JNIDeallocator) {
          destructorMap.remove(current)
        }
      } catch (_: InterruptedException) {
        return
      }`;

  const replacementBlock = `        val current = referenceQueue.remove()
        val hybridData = synchronized(this@JNIDeallocator) {
          destructorMap.remove(current)
        }
        hybridData?.resetNative()
      } catch (_: InterruptedException) {
        return
      } catch (t: Throwable) {
        android.util.Log.w("JNIDeallocator", "Ignored JNI deallocator exception", t)
      }`;

  if (!source.includes(targetBlock)) {
    return { changed: false, content: source };
  }
  return {
    changed: true,
    content: source.replace(targetBlock, replacementBlock),
  };
}

/**
 * Patches expo-modules-core SharedObjectRegistry.kt so reads from Dispatchers.IO
 * (`toNativeObject`, `ensureWasNotRelease`, `toNativeObjectOrNull(JavaScriptObject)`)
 * acquire `synchronized(this)` just like `add()` and `delete()`, preventing concurrent
 * LinkedHashMap resize crashes during heavy SQLite / JSI bursts.
 */
function patchSharedObjectRegistrySource(source) {
  let next = source;
  let changed = false;

  const targetToNative = `  internal fun toNativeObject(id: SharedObjectId): SharedObject {
    val native = pairs[id.ensureWasNotRelease()]?.first
    return native ?: throw InvalidSharedObjectIdException()
  }`;
  const replaceToNative = `  internal fun toNativeObject(id: SharedObjectId): SharedObject {
    return synchronized(this) {
      val native = pairs[id.ensureWasNotRelease()]?.first
      native ?: throw InvalidSharedObjectIdException()
    }
  }`;
  if (next.includes(targetToNative)) {
    next = next.replace(targetToNative, replaceToNative);
    changed = true;
  }

  const targetJsLookup = `    val id = SharedObjectId(js.getProperty(sharedObjectIdPropertyName).getInt())
    return pairs[id]?.first`;
  const replaceJsLookup = `    val id = SharedObjectId(js.getProperty(sharedObjectIdPropertyName).getInt())
    return synchronized(this) {
      pairs[id]?.first
    }`;
  if (next.includes(targetJsLookup)) {
    next = next.replace(targetJsLookup, replaceJsLookup);
    changed = true;
  }

  return { changed, content: next };
}

function applyExpoModulesCoreJniPatches(projectRoot) {
  const kotlinRoot = path.join(
    projectRoot,
    'node_modules',
    'expo-modules-core',
    'android',
    'src',
    'main',
    'java',
    'expo',
    'modules',
    'kotlin'
  );

  const targets = [
    {
      file: path.join(kotlinRoot, 'jni', 'JNIDeallocator.kt'),
      patcher: patchJniDeallocatorSource,
    },
    {
      file: path.join(kotlinRoot, 'sharedobjects', 'SharedObjectRegistry.kt'),
      patcher: patchSharedObjectRegistrySource,
    },
  ];

  for (const { file, patcher } of targets) {
    if (!fs.existsSync(file)) continue;
    const raw = fs.readFileSync(file, 'utf8');
    const result = patcher(raw);
    if (result.changed) {
      fs.writeFileSync(file, result.content, 'utf8');
    }
  }
}

/**
 * Ensures AndroidManifest disables Auto Backup of local app storage, declares native RTL
 * and largeHeap support, and hardens expo-modules-core JNI/SharedObject thread safety
 * during prebuild to prevent native Android crashes during high-volume SQLite catalog syncs.
 */
function withAndroidHardening(config) {
  const withManifest = withAndroidManifest(config, modConfig => {
    const manifest = modConfig.modResults.manifest;
    const application = manifest?.application?.[0];
    if (application && application.$) {
      application.$['android:allowBackup'] = 'false';
      application.$['android:supportsRtl'] = 'true';
      application.$['android:largeHeap'] = 'true';
    }
    return modConfig;
  });

  return withDangerousMod(withManifest, [
    'android',
    async modConfig => {
      applyExpoModulesCoreJniPatches(modConfig.modRequest.projectRoot);
      return modConfig;
    },
  ]);
}

withAndroidHardening.patchJniDeallocatorSource = patchJniDeallocatorSource;
withAndroidHardening.patchSharedObjectRegistrySource = patchSharedObjectRegistrySource;
withAndroidHardening.applyExpoModulesCoreJniPatches = applyExpoModulesCoreJniPatches;

module.exports = withAndroidHardening;
