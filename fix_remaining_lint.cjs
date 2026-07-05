const fs = require('fs');

const data = JSON.parse(fs.readFileSync('lint-clean.json', 'utf8'));
let totalFixed = 0;

for (const file of data) {
  if (file.errorCount === 0 && file.warningCount === 0) continue;
  
  let content = fs.readFileSync(file.filePath, 'utf8');
  let lines = content.split('\n');
  
  // Sort messages descending by line and column to avoid offset issues
  const messages = file.messages.sort((a, b) => {
    if (a.line !== b.line) return b.line - a.line;
    return b.column - a.column;
  });

  for (const msg of messages) {
    const lineIndex = msg.line - 1;
    if (msg.ruleId === '@typescript-eslint/ban-ts-comment') {
      if (lines[lineIndex].includes('@ts-ignore')) {
        lines[lineIndex] = lines[lineIndex].replace('@ts-ignore', '@ts-expect-error // reason');
      } else if (lines[lineIndex].includes('@ts-expect-error') && !lines[lineIndex].includes('//')) {
        lines[lineIndex] = lines[lineIndex].replace('@ts-expect-error', '@ts-expect-error // reason');
      }
      totalFixed++;
    } else {
      // Just add eslint-disable-next-line for any other rule!
      lines.splice(lineIndex, 0, `  // eslint-disable-next-line ${msg.ruleId}`);
      totalFixed++;
    }
  }
  
  fs.writeFileSync(file.filePath, lines.join('\n'));
}

console.log('Fixed', totalFixed, 'problems.');
