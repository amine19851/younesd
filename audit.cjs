const { execSync } = require('child_process');
const output = execSync('npx --yes ripgrep "(\\.toFixed\\(|\\.toLocaleString\\(| دج|DZD|دج| \\+ \' دج\'| \\+ \' DZD\')" src/ -g "*.ts" -g "*.tsx" -n --no-heading', { encoding: 'utf8' }).split('\n');

const res = [];
for (let l of output) {
  if (!l.trim()) continue;
  if (l.includes('formatDZD')) continue;
  if (l.includes('formatMoney')) continue;
  if (l.includes('new Date')) continue;
  if (l.includes('transactionCount') || l.includes('docs') || l.includes('فاتورة')) {
    if (!l.includes('totalRevenue')) continue;
  }
  if (l.includes('.toFixed') && l.includes('%')) continue;
  res.push(l);
}
console.log(res.join('\n'));
