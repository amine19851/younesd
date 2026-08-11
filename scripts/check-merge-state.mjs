import { execSync } from 'child_process';

function getGitOutput(command) {
  try {
    return execSync(command, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
  } catch (error) {
    return null;
  }
}

function checkMergeState() {
  console.log('--- MERGE STATE CHECK ---');

  const headSha = getGitOutput('git rev-parse HEAD');
  console.log(`HEAD_SHA: ${headSha || 'UNKNOWN'}`);

  const currentBranch = getGitOutput('git branch --show-current');
  console.log(`CURRENT_BRANCH: ${currentBranch || 'UNKNOWN/DETACHED'}`);

  if (headSha) {
    const originMainSha = getGitOutput('git rev-parse origin/main');
    if (originMainSha) {
      if (headSha === originMainSha) {
        console.log('STATUS: HEAD is exactly at origin/main.');
      } else {
        const diffCount = getGitOutput(`git rev-list --count HEAD...origin/main`);
        console.log(`STATUS: HEAD differs from origin/main by ${diffCount || '?'} commits.`);
      }
    } else {
      console.log('STATUS: origin/main not found locally.');
    }
  }

  console.log('-------------------------');
  console.log(
    'MITIGATION FOR MERGE-RACE-01: Always read this output before updating STATE.json after a PR merge.'
  );
  console.log(
    'If a branch is deleted on origin, do not blindly measure it. Measure main at the merged SHA instead.'
  );
}

checkMergeState();
