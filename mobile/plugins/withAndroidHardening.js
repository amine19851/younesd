const fs = require('node:fs');
const path = require('node:path');

/**
 * Generates the native Android Kotlin 16-bit 44.1kHz PCM AudioTrack module (`PosBeepModule.kt`)
 * providing 0ms-JS-latency, hardware-clear supermarket scan chimes with a 20ms DAC wake-up
 * pre-roll (eliminating cold-speaker clipping on Samsung/Xiaomi/OPPO), R8 `@Keep` protection,
 * 3 selectable sound profiles (`zebra-laser`, `crystal-pos`, `industrial-warehouse`), and zero
 * extra npm packages or RECORD_AUDIO permissions.
 */
function buildPosBeepModuleKotlin(pkgName = 'com.younespos.mobile') {
  return `package ${pkgName}

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.ToneGenerator
import android.util.Log
import androidx.annotation.Keep
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import kotlin.math.PI
import kotlin.math.asin
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

@Keep
class PosBeepModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private data class ToneStep(
    val freqHz: Double,
    val harmonicHz: Double,
    val durationSec: Double,
    val delaySec: Double,
    val wave: String,
    val gain: Double,
  )

  private val audioExecutor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()
  private val pcmCache = HashMap<String, ShortArray>()
  private val trackLock = Any()
  private var activeTrack: AudioTrack? = null
  private var fallbackToneGen: ToneGenerator? = null

  override fun getName(): String = NAME

  private fun getSteps(profile: String, kind: String): List<ToneStep> {
    return when (profile) {
      "crystal-pos" -> when (kind) {
        "warning" -> listOf(
          ToneStep(780.0, 0.0, 0.11, 0.0, "sine", 0.62),
          ToneStep(620.0, 0.0, 0.125, 0.13, "sine", 0.62),
        )
        "error" -> listOf(
          ToneStep(300.0, 0.0, 0.15, 0.0, "square", 0.50),
          ToneStep(220.0, 0.0, 0.20, 0.17, "square", 0.54),
        )
        "checkout" -> listOf(
          ToneStep(880.0, 0.0, 0.095, 0.0, "sine", 0.60),
          ToneStep(1175.0, 0.0, 0.105, 0.095, "sine", 0.64),
          ToneStep(1568.0, 0.0, 0.20, 0.20, "triangle", 0.68),
        )
        else -> listOf(
          ToneStep(1320.0, 0.0, 0.075, 0.0, "sine", 0.62),
          ToneStep(1760.0, 0.0, 0.10, 0.08, "triangle", 0.66),
        )
      }
      "industrial-warehouse" -> when (kind) {
        "warning" -> listOf(
          ToneStep(1100.0, 0.0, 0.12, 0.0, "square", 0.58),
          ToneStep(820.0, 0.0, 0.15, 0.15, "square", 0.58),
        )
        "error" -> listOf(
          ToneStep(210.0, 0.0, 0.18, 0.0, "sawtooth", 0.70),
          ToneStep(165.0, 0.0, 0.26, 0.22, "sawtooth", 0.74),
        )
        "checkout" -> listOf(
          ToneStep(988.0, 0.0, 0.11, 0.0, "square", 0.52),
          ToneStep(1480.0, 0.0, 0.14, 0.12, "triangle", 0.66),
          ToneStep(1976.0, 0.0, 0.22, 0.27, "triangle", 0.68),
        )
        else -> listOf(
          ToneStep(1950.0, 2925.0, 0.145, 0.0, "square", 0.60),
        )
      }
      else -> when (kind) {
        // Default: zebra-laser (2400Hz crisp supermarket laser scanner)
        "warning" -> listOf(
          ToneStep(980.0, 0.0, 0.095, 0.0, "triangle", 0.66),
          ToneStep(740.0, 0.0, 0.125, 0.12, "triangle", 0.66),
        )
        "error" -> listOf(
          ToneStep(240.0, 0.0, 0.16, 0.0, "sawtooth", 0.66),
          ToneStep(185.0, 0.0, 0.22, 0.19, "sawtooth", 0.70),
        )
        "checkout" -> listOf(
          ToneStep(1046.0, 0.0, 0.095, 0.0, "triangle", 0.60),
          ToneStep(1318.0, 0.0, 0.105, 0.10, "triangle", 0.64),
          ToneStep(1760.0, 0.0, 0.18, 0.21, "sine", 0.68),
        )
        else -> listOf(
          ToneStep(2400.0, 4800.0, 0.115, 0.0, "triangle", 0.72),
        )
      }
    }
  }

  private fun sampleWave(phase: Double, wave: String): Double {
    val s = sin(phase)
    return when (wave) {
      "square" -> if (s >= 0.0) 0.74 else -0.74
      "triangle" -> (2.0 / PI) * asin(s)
      "sawtooth" -> {
        val cyc = (phase / (2.0 * PI)) % 1.0
        2.0 * (cyc - floor(cyc + 0.5))
      }
      else -> s
    }
  }

  private fun buildPcmSamples(profile: String, kind: String, volume: Double): ShortArray {
    val steps = getSteps(profile, kind)
    val maxEnd = steps.maxOfOrNull { it.delaySec + it.durationSec } ?: 0.12
    val totalSec = PRE_ROLL_SEC + maxEnd + POST_TAIL_SEC
    val numSamples = max(1, (totalSec * SAMPLE_RATE).roundToInt())
    val mix = DoubleArray(numSamples)
    val masterVol = min(1.0, max(0.15, volume))

    for (step in steps) {
      val startIdx = ((PRE_ROLL_SEC + step.delaySec) * SAMPLE_RATE).toInt()
      val len = max(1, (step.durationSec * SAMPLE_RATE).toInt())
      val attack = max(1, (0.006 * SAMPLE_RATE).toInt())
      val releaseStart = (len * 0.78).toInt()
      val amp = min(0.94, max(0.08, step.gain * masterVol))
      val twoPiF = 2.0 * PI * step.freqHz
      val twoPiH = 2.0 * PI * step.harmonicHz

      for (i in 0 until len) {
        val idx = startIdx + i
        if (idx >= numSamples) break
        val env = when {
          i < attack -> i.toDouble() / attack.toDouble()
          i > releaseStart -> max(0.0, 1.0 - (i - releaseStart).toDouble() / max(1, len - releaseStart).toDouble())
          else -> 1.0
        }
        var sample = sampleWave((twoPiF * i) / SAMPLE_RATE, step.wave) * amp * env
        if (step.harmonicHz > 0.0) {
          sample += sin((twoPiH * i) / SAMPLE_RATE) * amp * 0.24 * env
        }
        mix[idx] = min(0.98, max(-0.98, mix[idx] + sample))
      }
    }

    val pcm = ShortArray(numSamples)
    for (i in 0 until numSamples) {
      pcm[i] = (mix[i] * 32767.0).roundToInt().toShort()
    }
    return pcm
  }

  private fun releaseTrackSafely(track: AudioTrack?) {
    if (track == null) return
    try {
      if (track.playState == AudioTrack.PLAYSTATE_PLAYING) {
        track.stop()
      }
    } catch (_: Throwable) {
      // ignore stop failure
    }
    try {
      track.release()
    } catch (_: Throwable) {
      // ignore release failure
    }
  }

  private fun playFallbackTone(kind: String) {
    try {
      if (fallbackToneGen == null) {
        fallbackToneGen = ToneGenerator(AudioManager.STREAM_MUSIC, 95)
      }
      val gen = fallbackToneGen ?: return
      when (kind) {
        "error" -> gen.startTone(ToneGenerator.TONE_SUP_ERROR, 220)
        "warning" -> gen.startTone(ToneGenerator.TONE_PROP_NACK, 160)
        else -> gen.startTone(ToneGenerator.TONE_PROP_BEEP, 120)
      }
    } catch (t: Throwable) {
      Log.w(NAME, "Fallback ToneGenerator failed", t)
    }
  }

  @Keep
  @ReactMethod
  fun play(kind: String?) {
    playWithProfile(kind, "zebra-laser", 0.85)
  }

  @Keep
  @ReactMethod
  fun playWithProfile(kind: String?, profile: String?, volume: Double) {
    val cleanKind = when (kind) {
      "error", "warning", "checkout" -> kind
      else -> "success"
    }
    val cleanProfile = when (profile) {
      "crystal-pos", "industrial-warehouse" -> profile
      else -> "zebra-laser"
    }
    val safeVol = if (volume.isNaN()) 0.85 else min(1.0, max(0.15, volume))
    val volBucket = (safeVol * 20.0).roundToInt()
    val cacheKey = cleanProfile + ":" + cleanKind + ":" + volBucket

    audioExecutor.execute {
      try {
        val pcm = pcmCache.getOrPut(cacheKey) {
          if (pcmCache.size > 36) pcmCache.clear()
          buildPcmSamples(cleanProfile, cleanKind, safeVol)
        }
        val minBuf = AudioTrack.getMinBufferSize(
          SAMPLE_RATE,
          AudioFormat.CHANNEL_OUT_MONO,
          AudioFormat.ENCODING_PCM_16BIT,
        )
        val byteLen = max(pcm.size * 2, if (minBuf > 0) minBuf else 4096)
        val track = AudioTrack.Builder()
          .setAudioAttributes(
            AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_MEDIA)
              .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
              .build()
          )
          .setAudioFormat(
            AudioFormat.Builder()
              .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
              .setSampleRate(SAMPLE_RATE)
              .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
              .build()
          )
          .setBufferSizeInBytes(byteLen)
          .setTransferMode(AudioTrack.MODE_STATIC)
          .build()

        track.write(pcm, 0, pcm.size)
        synchronized(trackLock) {
          releaseTrackSafely(activeTrack)
          activeTrack = track
        }
        track.play()

        val durationMs = ((pcm.size.toDouble() / SAMPLE_RATE.toDouble()) * 1000.0).roundToInt() + 70
        audioExecutor.schedule({
          synchronized(trackLock) {
            if (activeTrack === track) {
              activeTrack = null
            }
          }
          releaseTrackSafely(track)
        }, durationMs.toLong(), TimeUnit.MILLISECONDS)
      } catch (t: Throwable) {
        Log.w(NAME, "AudioTrack PCM play failed; falling back to ToneGenerator", t)
        playFallbackTone(cleanKind)
      }
    }
  }

  override fun invalidate() {
    synchronized(trackLock) {
      releaseTrackSafely(activeTrack)
      activeTrack = null
    }
    try {
      fallbackToneGen?.release()
    } catch (_: Throwable) {
      // ignore release error
    } finally {
      fallbackToneGen = null
    }
    try {
      audioExecutor.shutdownNow()
    } catch (_: Throwable) {
      // ignore shutdown error
    }
    super.invalidate()
  }

  companion object {
    const val NAME = "PosBeep"
    private const val SAMPLE_RATE = 44100
    private const val PRE_ROLL_SEC = 0.020
    private const val POST_TAIL_SEC = 0.020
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

import androidx.annotation.Keep
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

@Keep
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
