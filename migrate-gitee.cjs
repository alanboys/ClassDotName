'use strict'
const fs = require('node:fs')
const path = require('node:path')
const root = __dirname
const source = 'https://api.github.com/repos/alanboys/dianming-data'
const owner = process.env.GITEE_OWNER || 'alan_qiankun'
const giteeToken = process.env.GITEE_DATA_TOKEN
const githubToken = process.env.GITHUB_DATA_TOKEN
const codeRepo = process.env.GITEE_CODE_REPO || 'ClassDotName'
const dataRepo = process.env.GITEE_DATA_REPO_NAME || codeRepo
const apply = process.argv.includes('--apply')

async function request(url, token, method = 'GET', body, missing = false) {
  const response = await fetch(url, {
    method, redirect: 'error', signal: AbortSignal.timeout(25000),
    headers: {Authorization:'Bearer '+token, Accept:'application/json', 'Content-Type':'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  if (missing && response.status === 404) return null
  if (!response.ok) throw Error(method+' '+new URL(url).pathname+' HTTP '+response.status)
  return response.json()
}

function fileUrl(repo, filename) {
  return repo+'/contents/'+filename.split('/').map(encodeURIComponent).join('/')
}

async function bytesFor(repo, token, file) {
  const blob = file.content ? file : await request(repo+'/git/blobs/'+file.sha,token)
  if (typeof blob.content !== 'string') throw Error('文件内容无法读取')
  return Buffer.from(blob.content,'base64')
}

async function prepare(repo, files) {
  const meta = await request(repo,giteeToken)
  if (meta.private !== true) throw Error('目标仓库必须设为私有')
  if (!meta.default_branch) throw Error('请先初始化 Gitee 仓库的默认分支')
  const queue = []
  for (const [filename,bytes] of files) {
    const url = fileUrl(repo,filename)
    const existing = await request(url,giteeToken,'GET',undefined,true)
    if (existing && !bytes.equals(await bytesFor(repo,giteeToken,existing))) {
      throw Error('目标已有不同版本，已停止以避免覆盖 '+filename)
    }
    if (!existing) queue.push({url,bytes,filename})
  }
  return queue
}

async function main() {
  if (![owner,codeRepo,dataRepo].every(s=>typeof s==='string'&&/^[\w.-]+$/.test(s))||!githubToken||!giteeToken) {
    throw Error('请配置有效的 Gitee 仓库及两端服务令牌')
  }
  const api = 'https://gitee.com/api/v5/repos/'+owner+'/'
  const sourceMeta = await request(source,githubToken)
  if (sourceMeta.private !== true) throw Error('源仓库隐私设置无法确认')
  const sourceFile = await request(fileUrl(source,'classbook.json'),githubToken)
  const live = await bytesFor(source,githubToken,sourceFile)
  const data = JSON.parse(live.toString('utf8'))
  if (!Array.isArray(data.classes)||!Array.isArray(data.students)) throw Error('线上名册格式无效')
  const names = ['.gitignore','DEPLOY.md','index.html','web/index.html','server.cjs','monthly.js','build-web.cjs','migrate-gitee.cjs']
  const codeFiles = names.map(n=>[n,fs.readFileSync(path.join(root,n))])
  const dataFiles = [['classbook.json',live]]
  for (const f of fs.readdirSync(root,{withFileTypes:true})) {
    if (f.isFile() && /\.(json|xlsx)$/i.test(f.name)) dataFiles.push(['local-backups/'+f.name,fs.readFileSync(path.join(root,f.name))])
  }
  const portraits = path.join(root,'头像')
  if (fs.existsSync(portraits)) for (const f of fs.readdirSync(portraits,{withFileTypes:true})) {
    if (f.isFile()) dataFiles.push(['local-backups/头像/'+f.name,fs.readFileSync(path.join(portraits,f.name))])
  }
  const destinations = codeRepo===dataRepo
    ? [[api+codeRepo,[...codeFiles,...dataFiles]]]
    : [[api+codeRepo,codeFiles],[api+dataRepo,dataFiles]]
  const result = await Promise.allSettled(destinations.map(([repo,files])=>prepare(repo,files)))
  for (const item of result) if (item.status==='rejected') throw item.reason
  const queue = result.flatMap(item=>item.value)
  console.log('代码文件 '+codeFiles.length+'，数据文件 '+dataFiles.length+'，待迁移 '+queue.length+'；线上名册 '+data.classes.length+' 班、'+data.students.length+' 人')
  if (!apply) return
  for (const item of queue) {
    await request(item.url,giteeToken,'POST',{message:'Migrate classbook to Gitee',content:item.bytes.toString('base64')})
    const readBack = await request(item.url,giteeToken)
    if (!readBack.content || !item.bytes.equals(Buffer.from(readBack.content,'base64'))) throw Error('回读不一致 '+item.filename)
  }
  const currentSource = await request(fileUrl(source,'classbook.json'),githubToken)
  if (currentSource.sha!==sourceFile.sha) throw Error('迁移期间源名册有更新，请在切换前核对并补齐')
  console.log('Gitee 文件已核验')
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
