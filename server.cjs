'use strict'
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const vm = require('node:vm')
const html = fs.readFileSync(path.join(__dirname,'web/index.html'),'utf8')
const script = html.split('<script>')[1].split('</script>')[0]
const rules = [['timetable','setupSchedule'],['classInfo','counts'],['remaining','dueStudents'],['scheduledDay','stageForDate'],['stageForDate','confirmLesson'],['confirmLesson','showRoll']].map(([name,next]) => {
  const start = script.indexOf('function '+name+'(')
  const end = script.indexOf('\nfunction '+next+'(',start)
  return script.slice(start,end)
}).join('\n')
new vm.Script(rules)
const gitee = Boolean(process.env.GITEE_DATA_REPO)
const token = gitee ? process.env.GITEE_DATA_TOKEN : process.env.GITHUB_DATA_TOKEN
const userFile = path.resolve(process.env.CLASSBOOK_USERS_FILE || './private/users.json')
const port = Number(process.env.PORT || 8080)
const secure = process.env.CLASSBOOK_LOCAL_HTTP !== '1'
const idle = 7200000
const sessions = new Map(), attempts = new Map()
const roles = ['admin','instructor','teacher','parent']
const repository = gitee
  ? 'https://gitee.com/api/v5/repos/'+process.env.GITEE_DATA_REPO.split('/').map(encodeURIComponent).join('/')
  : 'https://api.github.com/repos/alanboys/dianming-data'
const empty = {classes:[],students:[],schedules:[],rolls:[]}
let users
function hash(password,salt=crypto.randomBytes(16).toString('hex')){
  return {salt,hash:crypto.scryptSync(password,salt,64).toString('hex')}
}
function saveUsers(next){
  fs.mkdirSync(path.dirname(userFile),{recursive:true,mode:0o700})
  fs.writeFileSync(userFile+'.tmp',JSON.stringify(next),{mode:0o600})
  fs.renameSync(userFile+'.tmp',userFile)
  users=next
}
function fail(status,message){throw Object.assign(new Error(message),{status})}
function cleanUser({id,account,role,groups,enabled}){return {id,account,role,groups,enabled}}
function init(){
  if(!token)throw Error(gitee?'Set GITEE_DATA_TOKEN':'Set GITHUB_DATA_TOKEN')
  if(fs.existsSync(userFile))users=JSON.parse(fs.readFileSync(userFile,'utf8'))
  else{
    const account=process.env.CLASSBOOK_ADMIN_ACCOUNT?.trim(),password=process.env.CLASSBOOK_ADMIN_PASSWORD
    if(!account||!password)throw Error('Set CLASSBOOK_ADMIN_ACCOUNT and CLASSBOOK_ADMIN_PASSWORD for initial setup')
    saveUsers([{id:crypto.randomUUID(),account,role:'admin',enabled:true,groups:[],...hash(password)}])
  }
}
async function repositoryRequest(url,options={}){
  const result=await fetch(url,{...options,signal:AbortSignal.timeout(12000),redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json'}})
  if(!result.ok)fail(result.status===409||result.status===422?409:502,'私有仓库请求失败')
  return result.json()
}
async function readData(){
  if(!(await repositoryRequest(repository)).private)fail(503,'名册仓库必须为私有')
  const files=await repositoryRequest(repository+'/contents')
  if(!files.some(f=>f.name==='classbook.json'))return {sha:'',value:structuredClone(empty)}
  const file=await repositoryRequest(repository+'/contents/classbook.json')
  const blob=file.content?file:await repositoryRequest(repository+'/git/blobs/'+file.sha)
  const value=JSON.parse(Buffer.from(blob.content,'base64').toString('utf8'))
  if(!Array.isArray(value.classes)||!Array.isArray(value.students))fail(502,'名册格式无效')
  for(const [i,s] of value.students.entries())if(!s.id)s.id='legacy-'+crypto.createHash('sha256').update(JSON.stringify([i,s.group,s.name,s.en])).digest('hex').slice(0,32)
  return {sha:file.sha,value}
}
function filtered(data,user){
  if(user.role==='admin'||user.role==='instructor')return data
  const groups=user.role==='parent'?data.classes.filter(c=>user.groups.includes(c)):data.classes
  return {
    classes:groups,
    schedules:(data.schedules||[]).filter(s=>groups.includes(s.group)).map(({group,slots,teacher,stage,term,lesson,start,nextStart,periods})=>({group,slots,teacher,stage,term,lesson,start,nextStart,periods})),
    students:data.students.filter(s=>groups.includes(s.group)).map(({id,name,en,group,status,photo,creditLimit,usedLessons,reading})=>user.role==='teacher'?{id,name,en,group,status,photo,creditLimit,usedLessons}:{name,en,group,status,reading}),
    rolls:user.role==='teacher'?(data.rolls||[]).map(({group,date,entries,confirmed,stage,lesson})=>({group,date,entries,confirmed,stage,lesson})):[]
  }
}
function validateDate(date){
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false
  const parsed=new Date(date+'T00:00:00Z')
  if(!Number.isFinite(+parsed)||parsed.toISOString().slice(0,10)!==date)return false
  return date<=new Date(Date.now()+8*3600000).toISOString().slice(0,10)
}
function instructorUpdate(data,next){
  const added=next.students.filter(s=>!data.students.some(t=>t.id===s.id))
  if(added.length!==1)fail(403,'教官仅可添加学生')
  const s=added[0]
  if(!data.classes.includes(s.group)||(!s.name?.trim()&&!s.en?.trim()))fail(400,'请选择班级并填写姓名')
  const student={id:crypto.randomUUID(),group:s.group,status:'在学'}
  for(const k of ['name','en','nickname','phone','reading'])student[k]=String(s[k]||'').slice(0,160)
  student.photo=typeof s.photo==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s.photo)&&s.photo.length<250000?s.photo:''
  return {...data,students:[student,...data.students]}
}
function teacherUpdate(data,next){
  const current=data.rolls||[]
  const projected=current.map(({group,date,entries,confirmed,stage,lesson})=>({group,date,entries,confirmed,stage,lesson}))
  const key=r=>r.group+'\0'+r.date
  const proposed=new Map(next.rolls.map(r=>[key(r),r]))
  if(proposed.size!==next.rolls.length)fail(400,'重复点名记录')
  const before=new Map(projected.map(r=>[key(r),r]))
  const changed=[...new Set([...before.keys(),...proposed.keys()])].filter(k=>{
    const a=before.get(k),b=proposed.get(k)
    return JSON.stringify(a?.entries)!==JSON.stringify(b?.entries)||!!a?.confirmed!==!!b?.confirmed
  })
  if(changed.length!==1)fail(403,'每次只能修改一个班级的一堂课')
  const k=changed[0],old=before.get(k),incoming=proposed.get(k)
  const {group,date}=incoming||old
  if(old?.confirmed||!data.classes.includes(group)||!validateDate(date))fail(403,'此点名记录不可修改')
  const sandbox=vm.createContext({data,marks:['正常','请假','没到']})
  vm.runInContext(rules,sandbox,{timeout:1000})
  if(!sandbox.scheduledDay(group,date))fail(403,'当天没有排课')
  const people=data.students.filter(s=>s.group===group), allowed=new Map([...old?.entries||[],...people].map(s=>[s.id,s]))
  const seen=new Set()
  const entries=(incoming?.entries||[]).map(e=>{
    if(seen.has(e.id)||!allowed.has(e.id)||!sandbox.marks.includes(e.mark))fail(400,'无效的签到人员或状态')
    seen.add(e.id)
    const {id,name,en}=allowed.get(e.id)
    return {id,name,en,mark:e.mark}
  })
  const record={group,date,entries,confirmed:false}
  const value={...data,rolls:[...current.filter(r=>key(r)!==k),...(entries.length?[record]:[])]}
  if(!incoming?.confirmed)return value
  if(!entries.length||people.some(p=>!seen.has(p.id))||JSON.stringify(entries)!==JSON.stringify(old?.entries))fail(400,'请先保存全班点名，再确认')
  sandbox.data=value
  return sandbox.confirmLesson(record)
}
async function body(req){
  const chunks=[];let bytes=0
  for await(const chunk of req){bytes+=chunk.length;if(bytes>25*1024*1024)fail(413,'数据太大');chunks.push(chunk)}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{fail(400,'请求格式无效')}
}
function cookie(id,maxAge){
  return 'classbook_session='+id+'; Path=/; HttpOnly; SameSite=Strict'+(secure?'; Secure':'')+(maxAge===0?'; Max-Age=0':'')
}
function session(req){
  const id=req.headers.cookie?.match(/(?:^|; )classbook_session=([a-f0-9]{64})/)?.[1]
  const s=sessions.get(id),u=users.find(u=>u.id===s?.uid&&u.enabled)
  if(!u||Date.now()-s.seen>=idle){sessions.delete(id);fail(401,'请登录')}
  if(req.headers['x-activity']==='1')s.seen=Date.now()
  return {u,id}
}
async function handle(req,res){
  const send=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value))}
  try{
    const url=new URL(req.url,'http://localhost')
    if(req.method==='GET'&&url.pathname==='/'){
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"})
      return res.end(html)
    }
    if(req.headers['x-classbook']!=='1')fail(403,'请求无效')
    if(req.method==='POST'&&url.pathname==='/api/login'){
      const key=req.socket.remoteAddress
      const now=Date.now(), previous=attempts.get(key)
      const attempt=previous&&now-previous.at<600000?previous:{at:now,n:0}
      attempts.set(key,attempt)
      if(++attempt.n>15)fail(429,'尝试次数过多，请稍后重试')
      const {account,password}=await body(req)
      const u=users.find(u=>u.account===String(account).trim()&&u.enabled)
      const candidate=hash(String(password).slice(0,1024),u?.salt||'classbook-invalid-account').hash
      if(!u||!crypto.timingSafeEqual(Buffer.from(candidate,'hex'),Buffer.from(u.hash,'hex')))fail(401,'账号或密码有误')
      const snapshot=await readData(),id=crypto.randomBytes(32).toString('hex')
      attempts.delete(key);sessions.set(id,{uid:u.id,seen:now});res.setHeader('Set-Cookie',cookie(id))
      return send({user:cleanUser(u),sha:snapshot.sha,value:filtered(snapshot.value,u)})
    }
    const {u,id}=session(req)
    if(req.method==='POST'&&url.pathname==='/api/logout'){sessions.delete(id);res.setHeader('Set-Cookie',cookie('',0));return send({ok:true})}
    if(url.pathname==='/api/users'){
      if(u.role!=='admin')fail(403,'仅系统管理员可管理用户')
      if(req.method==='GET')return send(users.map(cleanUser))
      if(req.method!=='POST')fail(405,'方法不支持')
      const v=await body(req)
      const account=String(v.account||'').trim(),password=String(v.password||'')
      const old=users.find(entry=>entry.id===v.id)
      if(!account||!roles.includes(v.role)||(!old&&!password)||password.length>1024||users.some(entry=>entry.id!==v.id&&entry.account===account))fail(400,'请检查账号、密码及角色，账号不能重复')
      const groups=v.role==='parent'?[...new Set(Array.isArray(v.groups)?v.groups:[])]:[]
      if(v.role==='parent'){
        const {value}=await readData()
        if(!groups.length||groups.some(g=>!value.classes.includes(g)))fail(400,'请为家长选择有效班级')
      }
      const updated={...old,id:old?.id||crypto.randomUUID(),account,role:v.role,groups,enabled:v.enabled!==false,...(password?hash(password):{})}
      const next=[...users.filter(entry=>entry.id!==updated.id),updated]
      if(!next.some(entry=>entry.enabled&&entry.role==='admin'))fail(400,'至少保留一个可用的系统管理员')
      saveUsers(next)
      for(const [sid,s] of sessions)if(s.uid===updated.id)sessions.delete(sid)
      return send(cleanUser(updated))
    }
    if(req.method==='GET'&&['/api/session','/api/data'].includes(url.pathname)){
      const snapshot=await readData()
      return send({user:cleanUser(u),sha:snapshot.sha,...(url.searchParams.get('since')===snapshot.sha?{}:{value:filtered(snapshot.value,u)})})
    }
    if(req.method==='PUT'&&url.pathname==='/api/data'){
      if(u.role==='parent')fail(403,'家长只能查看')
      const input=await body(req),snapshot=await readData()
      session(req)
      if(snapshot.sha!==input.sha)fail(409,'数据版本已更新')
      if(!Array.isArray(input.value?.students)||!Array.isArray(input.value?.classes)||!Array.isArray(input.value.rolls||[]))fail(400,'名册格式无效')
      const value=u.role==='admin'?input.value:u.role==='instructor'?instructorUpdate(snapshot.value,input.value):teacherUpdate(snapshot.value,{...input.value,rolls:input.value.rolls||[]})
      const r=await repositoryRequest(repository+'/contents/classbook.json',{method:gitee&&!snapshot.sha?'POST':'PUT',body:JSON.stringify({message:'Update classbook',sha:snapshot.sha||undefined,content:Buffer.from(JSON.stringify(value)).toString('base64')})})
      return send({sha:r.content.sha,value:filtered(value,u)})
    }
    fail(404,'页面不存在')
  }catch(e){send({error:e.status?e.message:'服务暂不可用'},e.status||500)}
}
if(require.main===module){
  init()
  setInterval(()=>{const now=Date.now();for(const [id,s] of sessions)if(now-s.seen>=idle)sessions.delete(id);for(const [id,a] of attempts)if(now-a.at>=600000)attempts.delete(id)},60000).unref()
  http.createServer(handle).listen(port,process.env.HOST||'127.0.0.1')
}
module.exports={filtered,instructorUpdate,teacherUpdate}

