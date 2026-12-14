const fs=require('fs')
let h=fs.readFileSync('index.html','utf8').replace(/function importRoster\(\)[\s\S]*?function zipFiles/,'function zipFiles').replace(/importRoster\(\)\s*migrateClasses\(\)\s*render\(\)/,'').replace(/let data=JSON.parse\(localStorage.*\r?\nfunction persist.*\r?\n/,`let data={classes:[],students:[]},current='',submit
`).replace('localStorage.getItem(key)!==JSON.stringify(data)','conflict').replace('数据仅保存在当前浏览器，清除网站数据前请先备份。','数据同步到私有仓库。备份含个人信息，请妥善保管。').replace('<small>● 本地存储</small>', '<small id=cloud>尚未连接</small><button id=retry hidden>重试同步</button><button id=logout hidden>退出</button>').replace('<main>',`<section id=login style="max-width:540px;margin:8vh auto;background:white;padding:28px;border-radius:18px"><h1>连接班级名册</h1><p>使用仅限 alanboys/dianming-data 的 GitHub 精细权限令牌。只需开启 Contents 读写权限。令牌仅在本页内存中使用。</p><a href="https://github.com/settings/personal-access-tokens/new?name=Classbook&target_name=alanboys&contents=write" target="_blank" rel="noreferrer">在 GitHub 创建令牌</a><form id=connect><label>访问令牌<input type=password autocomplete=off required id=token></label><button class=primary id=go>连接并同步</button></form><p id=notice></p></section><main hidden>`).replace('</script>',`
let token='',sha='',dirty=false,busy=false,conflict=false,connected=false
const repo='https://api.github.com/repos/alanboys/dianming-data',path=repo+'/contents/classbook.json'
async function api(url,opts={},raw=false){
let r=await fetch(url,{...opts,cache:'no-store',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:raw?'application/vnd.github.raw+json':'application/vnd.github+json','Content-Type':'application/json'}})
if(!r.ok)throw Object.assign(Error('GitHub '+r.status),{status:r.status})
return r.json()
}
async function readCloud(){
let info=await api(repo)
if(!info.private)throw Error('同步仓库必须为私有')
let file
try{file=await api(path)}catch(e){if(e.status===404&&!sha)return {sha:'',value:{classes:[],students:[],schedules:[]}};throw e}
if(file.sha===sha)return {sha}
let value=file.content?JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(file.content),c=>c.charCodeAt(0)))):await api(repo+'/git/blobs/'+file.sha,{},true)
if(!Array.isArray(value.classes)||!Array.isArray(value.students))throw Error('数据格式无效')
return {sha:file.sha,value}
}
function persist(next){
if(!connected||conflict){alert('请先备份并重新连接');return false}
data=next;dirty=true;sync();return true
}
function stopConflict(){
conflict=true;$('cloud').textContent='其他电脑有更新，请导出备份后重新连接'
alert('云端已有新版本，已停止写入。请先导出当前备份，再重新连接核对。')
}
async function sync(){
if(busy||conflict||!connected)return
busy=true
try{
if(!dirty){
let remote=await readCloud()
if(remote.sha!==sha){
if(dirty)return stopConflict()
if(!$('profile').hidden||!$('attendance').hidden){$('cloud').textContent='其他电脑已更新，请返回首页同步';return}
data=remote.value;sha=remote.sha;current='';render()
}
}
while(dirty){
$('cloud').textContent='同步中，请勿关闭'
let snapshot=JSON.stringify(data),bytes=new TextEncoder().encode(snapshot),bin=''
for(let i=0;i<bytes.length;i+=16384)bin+=String.fromCharCode(...bytes.subarray(i,i+16384))
if(!(await api(repo)).private)throw Error('仓库非私有')
let res=await api(path,{method:'PUT',body:JSON.stringify({message:'Update classbook',content:btoa(bin),sha:sha||undefined})})
sha=res.content.sha;dirty=JSON.stringify(data)!==snapshot
}
$('retry').hidden=true;$('cloud').textContent=sha?'已同步':'云端为空，请恢复本地备份'
}catch(e){
if([409,422].includes(e.status))stopConflict()
else{$('cloud').textContent=(dirty?'未保存，请备份并重试 ':'连接失败 ')+e.message;$('retry').hidden=false}
}finally{busy=false}
}
$('connect').onsubmit=async e=>{
e.preventDefault();token=$('token').value.trim();$('token').value='';$('go').disabled=true
try{
if(!token.startsWith('github_pat_'))throw Error('请使用精细权限令牌')
let r=await readCloud();data=r.value;sha=r.sha;connected=true
$('login').hidden=true;document.querySelector('main').hidden=false;$('logout').hidden=false
$('cloud').textContent=sha?'已同步':'首次使用，请点击下方恢复备份'
render();setInterval(()=>{if(!document.hidden)sync()},30000)
}catch(e){$('notice').textContent='连接失败，请检查令牌权限和网络。'+e.message;token=''}
finally{$('go').disabled=false}
}
$('retry').onclick=sync
$('logout').onclick=()=>location.reload()
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}})
window.addEventListener('focus',()=>{if(connected&&!dirty)sync()})
</script>`)
new Function(h.split('<script>')[1].split('</script>')[0])
if(/localStorage|importRoster|姜涵余|Cindy|github_pat_\w+|gho_/.test(h))throw Error('review')
fs.mkdirSync('web',{recursive:true});fs.writeFileSync('web/index.html',h)
