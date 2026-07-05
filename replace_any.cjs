const fs = require('fs');
const { ESLint } = require('eslint');

async function main() {
  const eslint = new ESLint({ fix: false });
  const results = await eslint.lintFiles(['src/**/*.ts', 'src/**/*.tsx']);
  let anyCount = 0;
  
  for (const result of results) {
    let sourceCode = fs.readFileSync(result.filePath, 'utf8');
    let modifications = [];
    
    for (const msg of result.messages) {
      if (msg.ruleId === '@typescript-eslint/no-explicit-any') {
        // ESLint provides fix range if we configured it, but no-explicit-any doesn't auto-fix.
        // But the message has a location!
        const start = msg.line - 1; // 0-indexed
        modifications.push({ line: start, col: msg.column - 1 });
      }
    }
    
    if (modifications.length > 0) {
      let lines = sourceCode.split('\n');
      // Sort in reverse order to not mess up columns if there are multiple on one line
      modifications.sort((a, b) => b.line - a.line || b.col - a.col);
      
      for (const mod of modifications) {
        let lineStr = lines[mod.line];
        // The word 'any' might be at mod.col. Let's safely replace 'any' at that position
        if (lineStr.substring(mod.col, mod.col + 3) === 'any') {
          lines[mod.line] = lineStr.substring(0, mod.col) + 'unknown' + lineStr.substring(mod.col + 3);
          anyCount++;
        }
      }
      fs.writeFileSync(result.filePath, lines.join('\n'), 'utf8');
    }
  }
  console.log(`Replaced ${anyCount} instances of any with unknown.`);
}

main().catch(console.error);
