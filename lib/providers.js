import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFile, writeFile, unlink, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { check } from './database.js'
import { cliEnv } from './process.js'

const reserved = new Set(['human','you','me','all','both','claude','codex','chatgpt','system','everyone','here','prototype','constructor'])
export const providerId = z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_-]{0,23}$/)
  .refine(value => !reserved.has(value), 'Choose a unique chat handle.')
export const modelId = z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_:/.+@-]{0,179}$/, 'Enter the provider’s model ID.')
const fields = {
  id:providerId, type:z.enum(['deepseek','compatible']),
  base:z.string().trim().max(1024).default(''),
  key:z.string().trim().max(4096).regex(/^[!-~]*$/, 'Use a single-line API key.').default('')
}
const temporary = new WeakMap()
function keys(db) {
  if (!temporary.has(db)) temporary.set(db,new Map())
  return temporary.get(db)
}
function keyFile(db,id) {
  check(/^[a-f0-9-]{36}$/.test(id),'Invalid credential reference.')
  return join(db.directory,'credentials','provider-'+id+'.dpapi')
}

// Pass the credential only over the child's private stdin pipe. The Windows
// user, endpoint and profile handle must all match to reuse the saved key.
function dpapi(action,bytes,profile) {
  const purpose=Buffer.from(profile.id+'\n'+profile.base).toString('base64')
  const code = '$ErrorActionPreference="Stop"; Add-Type -AssemblyName System.Security; ' +
    '$data=[Convert]::FromBase64String([Console]::In.ReadToEnd()); ' +
    '$salt=[Convert]::FromBase64String("'+purpose+'"); ' +
    '$out=[Security.Cryptography.ProtectedData]::'+action+'($data,$salt,"CurrentUser"); ' +
    '[Console]::Write([Convert]::ToBase64String($out))'
  return new Promise((resolve,reject)=>{
    const program = join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
    const proc=execFile(program,['-NoProfile','-NonInteractive','-Command',code],
      {windowsHide:true,timeout:15000,env:cliEnv()},(err,stdout)=>{
        if(err || !stdout) reject(Object.assign(new Error('Windows could not access the saved key. Enter it again or use a session key.'),{status:409}))
        else resolve(Buffer.from(stdout.trim(),'base64'))
      })
    proc.stdin.on('error',()=>{})
    proc.stdin.end(bytes.toString('base64'))
  })
}

export function apiBase(type,raw) {
  if (type==='deepseek') return 'https://api.deepseek.com'
  let u
  try {u=new URL(raw)} catch {}
  const local=u && ['localhost','127.0.0.1','[::1]'].includes(u.hostname)
  check(u && !u.username && !u.password && !u.search && !u.hash &&
    (u.protocol==='https:' || (u.protocol==='http:' && local)),
    'Use an HTTPS base URL without credentials or query parameters. HTTP is available for loopback servers.')
  return u.href.replace(/\/+$/,'').replace(/\/chat\/completions$/,'')
}
export function provider(db,id) {
  return db.get('SELECT * FROM providers WHERE id=?',id)
}
function available(db,p) {
  return p.auth==='none' || (p.auth==='windows' && process.platform==='win32') || keys(db).has(p.id)
}
export function profiles(db) {
  return db.all('SELECT id,type,base,model,tools,auth FROM providers ORDER BY id').map(p=>({
    ...p, tools:!!p.tools, ready:available(db,p)
  }))
}
export function requireProvider(db,id) {
  const p=provider(db,id)
  check(p && available(db,p),'Open API models and enter the key for @'+id+'.',409)
  return p
}
async function credential(db,p) {
  if (p.auth==='none') return ''
  if (p.auth==='windows' && process.platform==='win32') {
    const protectedData=await readFile(keyFile(db,p.secret)).catch(()=>null)
    check(protectedData,'Saved key unavailable. Enter the key again in API models.',409)
    return (await dpapi('Unprotect',protectedData,p)).toString('utf8')
  }
  const key=keys(db).get(p.id)
  check(key,'Enter the key for @'+p.id+' in API models.',409)
  return key
}

async function request(p,key,body,signal) {
  const headers={Accept:'application/json'}
  if (key) headers.Authorization='Bearer '+key
  if (body) headers['Content-Type']='application/json'
  const abort=AbortSignal.timeout(body ? 180000 : 16000)
  let res
  try {
    res=await fetch(p.base+(body?'/chat/completions':'/models'),{
      method:body?'POST':'GET', headers, redirect:'error',
      body:body?JSON.stringify(body):undefined,
      signal:signal ? AbortSignal.any([signal,abort]) : abort
    })
  } catch {
    check(false,abort.aborted ? 'The model server timed out.' : 'Cannot reach the model server. Check its base URL and connection.',422)
  }
  if (!res.ok) {
    await res.body?.cancel()
    const reason = [401,403].includes(res.status) ? 'Check the API key and model access.' :
      res.status===429 ? 'Check your rate limit or account balance.' :
      !body ? 'This provider may require a manually entered model ID.' : 'Check the model ID, image support and tool settings.'
    check(false,'Provider returned HTTP '+res.status+'. '+reason,422)
  }
  let size=0
  const chunks=[]
  for await (const chunk of res.body || []) {
    size+=chunk.byteLength
    check(size<=4*1024*1024,'Provider response is too large.',422)
    chunks.push(chunk)
  }
  let data
  try { data=JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {}
  check(data && !data.error,'Invalid API response. Check that the endpoint supports Chat Completions.',422)
  return data
}

export async function completion(db,p,body,signal) {
  return request(p,await credential(db,p),body,signal)
}

export function providerRoutes(db,post) {
  const free=id=>check(!db.get('SELECT 1 FROM jobs j LEFT JOIN members m ON m.room=j.room AND m.handle=j.agent WHERE j.agent=? OR m.engine=?',id,id),
    'Wait for this agent to finish or stop it first.',409)
  function profile(data) {
    const p={id:data.id, type:data.type, base:apiBase(data.type,data.base)}
    const existing=provider(db,p.id)
    if (existing) check(existing.type===p.type && existing.base===p.base,'This handle already belongs to a different endpoint. Use a new handle.',409)
    return {p,existing}
  }
  post('provider-models',fields,async data=>{
    const {p,existing}=profile(data)
    const key=data.key || (existing ? await credential(db,existing) : '')
    const info=await request(p,key)
    check(Array.isArray(info.data),'This server does not list models. Enter a model ID manually.')
    return {models:info.data.map(m=>m?.id).filter(id=>modelId.safeParse(id).success).slice(0,500)}
  })
  post('provider-save',{...fields, model:modelId, tools:z.boolean(), remember:z.boolean().default(false),edit:z.boolean().default(false)},async data=>{
    const {p,existing}=profile(data)
    check(!!existing===data.edit,'This profile has changed. Reopen API models.',409)
    free(p.id)
    let auth=existing?.auth || 'none', secret=existing?.secret || null
    const local=p.type==='compatible' && ['localhost','127.0.0.1','[::1]'].includes(new URL(p.base).hostname)
    if (local && auth==='disconnected') auth='none'
    if (data.key) {
      auth=data.remember && process.platform==='win32' ? 'windows' : 'session'
      secret=null
      if (auth==='windows') {
        const blob=await dpapi('Protect',Buffer.from(data.key),p)
        secret=randomUUID()
        await mkdir(join(db.directory,'credentials'),{recursive:true,mode:0o700})
        await writeFile(keyFile(db,secret),blob,{flag:'wx',mode:0o600})
      }
    }
    check(auth!=='none' || local, 'Enter an API key for this server.')
    check(auth==='none' || data.key || !existing || available(db,existing),'Enter your API key again.')
    free(p.id)
    check(JSON.stringify(provider(db,p.id))===JSON.stringify(existing),'This profile has changed. Reopen API models.',409)
    db.run('INSERT OR REPLACE INTO providers(id,type,base,model,tools,auth,secret) VALUES(?,?,?,?,?,?,?)',
      p.id,p.type,p.base,data.model,Number(data.tools),auth,secret)
    if (data.key && auth==='session') keys(db).set(p.id,data.key)
    if (auth!=='session') keys(db).delete(p.id)
    if (existing?.secret && existing.secret!==secret) await unlink(keyFile(db,existing.secret)).catch(()=>{})
    return {id:p.id}
  })
  post('provider-remove',{id:providerId},async({id})=>{
    free(id)
    const old=provider(db,id)
    check(old,'Provider not found.',404)
    keys(db).delete(id)
    const used=db.get('SELECT 1 FROM rooms WHERE mode=? UNION SELECT 1 FROM members WHERE engine=?',id,id)
    if (used) db.atomic(()=>{
      db.run("UPDATE providers SET secret=NULL,auth='disconnected' WHERE id=?",id)
      db.run('UPDATE members SET active=0 WHERE engine=?',id)
    })
    else db.run('DELETE FROM providers WHERE id=?',id)
    if (old.secret) await unlink(keyFile(db,old.secret)).catch(()=>{})
    return {retained:!!used}
  })
}
