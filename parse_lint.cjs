const fs = require('fs');
const data = JSON.parse(fs.readFileSync('lint-results.json', 'utf8'));

let rules = {};
let files = [];

for (const file of data) {
  if (file.errorCount > 0 || file.warningCount > 0) {
    const errorCount = file.messages.length;
    files.push({ file: file.filePath.split('src')[1], errors: errorCount });
    for (const msg of file.messages) {
      rules[msg.ruleId] = (rules[msg.ruleId] || 0) + 1;
    }
  }
}

fs.writeFileSync('lint-summary.json', JSON.stringify({rules, files: files.sort((a,b)=>b.errors - a.errors)}, null, 2));
