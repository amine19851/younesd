const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

async function processImage(inputPath) {
  try {
    const parsedPath = path.parse(inputPath);
    const outputPath = path.join(parsedPath.dir, parsedPath.name + '.webp');

    await sharp(inputPath)
      .resize({
        width: 400,
        height: 400,
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .webp({ quality: 90 })
      .toFile(outputPath);

    if (inputPath !== outputPath) {
      const fs = require('fs');
      if (fs.existsSync(inputPath)) {
        fs.unlinkSync(inputPath);
      }
    }
    return outputPath;
  } catch (err) {
    console.error('Image Processing Error:', err);
    throw err;
  }
}

module.exports = { processImage };
