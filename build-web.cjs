// The hosted version is maintained separately from the offline page with its embedded roster.
const fs = require('node:fs')
const html = fs.readFileSync('web/index.html','utf8')
if (/function importRoster|gitee\.com\/api\/v5/.test(html) || !html.includes('https://api.github.com/repos/alanboys/ClassDotName')) {
  throw Error('Check hosted page before publishing')
}
new Function(html.split('<script>')[1].split('</script>')[0])
fs.mkdirSync('dist',{recursive:true})
fs.writeFileSync('dist/index.html',html)
