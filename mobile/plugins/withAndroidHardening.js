const fs = require('node:fs');
const path = require('node:path');

/**
 * Generates the native Android Kotlin ToneGenerator module (`PosBeepModule.kt`)
 * providing 0ms hardware-synthesized supermarket scan beeps with zero extra
 * npm packages or RECORD_AUDIO permissions.
 */
function buildPosBeepModuleKotlin(pkgName = 'com.younespos.mobile') {
  return `package ${pkgName}

import android.media.AudioManager
import android.media.ToneGenerator
import android.util.Log
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class PosBeepModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private var toneGen: ToneGenerator? = null

  override fun getName(): String = NAME

  private fun getOrCreateToneGenerator(): ToneGenerator? {
    synchronized(this) {
      if (toneGen == null) {
        toneGen = try {
          ToneGenerator(AudioManager.STREAM_MUSIC, 95)
        } catch (t: Throwable) {
          Log.w(NAME, "ToneGenerator unavailable", t)
          null
        }
      }
      return toneGen
    }
  }

  @ReactMethod
  fun play(kind: String?) {
    try {
      val gen = getOrCreateToneGenerator() ?: return
      when (kind) {
        "error" -> gen.startTone(ToneGenerator.TONE_SUP_ERROR, 180)
        "warning" -> gen.startTone(ToneGenerator.TONE_PROP_NACK, 120)
        else -> gen.startTone(ToneGenerator.TONE_PROP_BEEP, 75)
      }
    } catch (t: Throwable) {
      Log.w(NAME, "PosBeep play failed", t)
    }
  }

  override fun invalidate() {
    synchronized(this) {
      try {
        toneGen?.release()
      } catch (_: Throwable) {
        // ignore release error
      } finally {
        toneGen = null
      }
    }
    super.invalidate()
  }

  companion object {
    const val NAME = "PosBeep"
  }
}
`;
}

/**
 * Generates the RN 0.86+ New-Architecture compatible `BaseReactPackage` registration
 * wrapper (`PosBeepPackage.kt`) for `PosBeepModule`.
 */
function buildPosBeepPackageKotlin(pkgName = 'com.younespos.mobile') {
  return `package ${pkgName}

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

class PosBeepPackage : BaseReactPackage() {

  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? {
    return if (name == PosBeepModule.NAME) {
      PosBeepModule(reactContext)
    } else {
      null
    }
  }

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider {
    return ReactModuleInfoProvider {
      mapOf(
        PosBeepModule.NAME to ReactModuleInfo(
          PosBeepModule.NAME,
          PosBeepModule::class.java.name,
          false,
          false,
          false,
          false
        )
      )
    }
  }
}
`;
}

/**
 * Idempotently patches `MainApplication.kt` to register `PosBeepPackage()`.
 * Supports both `PackageList(this).packages.apply { ... }` and plain `PackageList(this).packages`.
 */
function patchMainApplicationForPosBeep(source) {
  if (typeof source !== 'string') {
    throw new Error('MainApplication.kt source must be a string');
  }
  if (source.includes('PosBeepPackage()')) {
    return { changed: false, content: source };
  }

  const applyPattern = /PackageList\(this\)\.packages\.apply\s*\{/;
  if (applyPattern.test(source)) {
    return {
      changed: true,
      content: source.replace(
        applyPattern,
        match => `${match}\n              add(PosBeepPackage())`
      ),
    };
  }

  const plainPattern = /PackageList\(this\)\.packages\b/;
  if (plainPattern.test(source)) {
    return {
      changed: true,
      content: source.replace(
        plainPattern,
        'PackageList(this).packages.apply {\n              add(PosBeepPackage())\n            }'
      ),
    };
  }

  throw new Error(
    'Unable to patch MainApplication.kt for PosBeepPackage: PackageList(this).packages not found'
  );
}

function extractKotlinPackageName(source, fallback = 'com.younespos.mobile') {
  const match = String(source || '').match(/^\s*package\s+([a-zA-Z0-9_.]+)/m);
  return match ? match[1] : fallback;
}

function writePosBeepKotlinFiles(targetDir, pkgName) {
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, 'PosBeepModule.kt'),
    buildPosBeepModuleKotlin(pkgName),
    'utf8'
  );
  fs.writeFileSync(
    path.join(targetDir, 'PosBeepPackage.kt'),
    buildPosBeepPackageKotlin(pkgName),
    'utf8'
  );
}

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
  const {
    withAndroidManifest,
    withDangerousMod,
    withMainApplication,
  } = require('@expo/config-plugins');
  const androidPackage = config?.android?.package || 'com.younespos.mobile';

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

  const withBeepMainApp = withMainApplication(withManifest, modConfig => {
    const src = modConfig.modResults.contents;
    const pkgName = extractKotlinPackageName(src, androidPackage);
    const patched = patchMainApplicationForPosBeep(src);
    modConfig.modResults.contents = patched.content;
    if (modConfig.modResults.path) {
      writePosBeepKotlinFiles(path.dirname(modConfig.modResults.path), pkgName);
    }
    return modConfig;
  });

  return withDangerousMod(withBeepMainApp, [
    'android',
    async modConfig => {
      applyExpoModulesCoreJniPatches(modConfig.modRequest.projectRoot);
      const pkgDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        ...androidPackage.split('.')
      );
      if (fs.existsSync(pkgDir)) {
        writePosBeepKotlinFiles(pkgDir, androidPackage);
      }
      return modConfig;
    },
  ]);
}

withAndroidHardening.patchJniDeallocatorSource = patchJniDeallocatorSource;
withAndroidHardening.patchSharedObjectRegistrySource = patchSharedObjectRegistrySource;
withAndroidHardening.applyExpoModulesCoreJniPatches = applyExpoModulesCoreJniPatches;
withAndroidHardening.buildPosBeepModuleKotlin = buildPosBeepModuleKotlin;
withAndroidHardening.buildPosBeepPackageKotlin = buildPosBeepPackageKotlin;
withAndroidHardening.patchMainApplicationForPosBeep = patchMainApplicationForPosBeep;

module.exports = withAndroidHardening;
