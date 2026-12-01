const fs = require('fs');
const code = fs.readFileSync('server/services/campaign-executor-mariadb.js', 'utf8');
let braceCount = 0;
for (let i = 0; i < code.length; i++) {
  if (code[i] === '{') braceCount++;
  if (code[i] === '}') {
    braceCount--;
    if (braceCount < 0) {
      console.log('Negative brace count at position', i);
      console.log('Context:', code.substring(Math.max(0, i-50), i+50));
      break;
    }
  }
}
console.log('Final brace count:', braceCount);