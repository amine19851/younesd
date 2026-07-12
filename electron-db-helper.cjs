const path = require('path');
const fs = require('fs');

/**
 * Returns the resolved database directory.
 */
function getDatabaseDirectory(isPackaged, serverDir, userDataDir) {
  return isPackaged ? userDataDir : serverDir;
}

/**
 * Determines whether the initial database should be copied.
 */
function shouldCopyInitialDatabase(sourceDb, destDb) {
  const sourceDbResolved = path.resolve(sourceDb);
  const destDbResolved = path.resolve(destDb);

  if (sourceDbResolved === destDbResolved) {
    return false;
  }

  if (fs.existsSync(destDbResolved)) {
    return false;
  }

  if (!fs.existsSync(sourceDbResolved)) {
    return false;
  }

  return true;
}

module.exports = {
  getDatabaseDirectory,
  shouldCopyInitialDatabase,
};
