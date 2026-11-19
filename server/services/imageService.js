const path = require('path');
const fs = require('fs');
const sharp = require('sharp');

async function processImage(inputPath) {
  const parsedPath = path.parse(inputPath);
  const finalOutputPath = path.join(parsedPath.dir, parsedPath.name + '.webp');
  const tempOutputPath =
    inputPath === finalOutputPath
      ? path.join(parsedPath.dir, parsedPath.name + '.tmp.webp')
      : finalOutputPath;

  try {
    await sharp(inputPath)
      .resize({
        width: 400,
        height: 400,
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .webp({ quality: 90 })
      .toFile(tempOutputPath);

    if (tempOutputPath !== finalOutputPath) {
      fs.renameSync(tempOutputPath, finalOutputPath);
    } else if (inputPath !== finalOutputPath && fs.existsSync(inputPath)) {
      fs.unlinkSync(inputPath);
    }
    return finalOutputPath;
  } catch (err) {
    if (tempOutputPath !== finalOutputPath && fs.existsSync(tempOutputPath)) {
      try {
        fs.unlinkSync(tempOutputPath);
      } catch {
        /* ignore cleanup error */
      }
    }
    if (process.env.NODE_ENV !== 'test') console.error('Image Processing Error:', err);
    throw err;
  }
}

module.exports = { processImage };
