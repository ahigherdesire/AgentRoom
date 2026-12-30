import { constants } from 'node:fs'
import { lstat, open, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { check } from './database.js'
import { workDir } from './worktrees.js'

const target = z.object({
  room:z.string().uuid(), path:z.string().max(4096).default(''),
  tree:z.enum(['project','claude','codex']).default('project')
})
const MiB = 1024 * 1024
const imageTypes = new Map(Object.entries({
  '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif',
  '.avif':'image/avif','.bmp':'image/bmp','.ico':'image/x-icon'
}))
const webTypes = new Map([...imageTypes,...Object.entries({
  '.html':'text/html; charset=utf-8','.htm':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml',
  '.json':'application/json','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.otf':'font/otf',
  '.wasm':'application/wasm','.webmanifest':'application/manifest+json'
})])
const skips = /^(node_modules|\.git|\.agentroom|\.worktrees|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.pypirc|\.docker|\.kube|\.venv|__pycache__|\.env(?:\..*)?|id_(?:rsa|ecdsa|dsa|ed25519)(?:\.pub)?|credentials(?:\..*)?|.*\.(?:pem|key|pfx|p12|sqlite(?:3)?(?:-.*)?|db|keystore))$/i
const allowed = name => !skips.test(name) && !/[\\/:*\x00-\x1f]/.test(name) && !/[. ]$/.test(name) && !/\.dpapi$/i.test(name)
const inside = rel => !isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+sep)
const display = path => path.split(sep).join('/')

export async function fileRoot(db,room,tree) {
  const project=db.room(room).project
  const isolated=tree!=='project'
  check(!isolated || (['claude','codex'].includes(tree) && db.isolated(project)),'Worktree unavailable.',404)
  return workDir(project,tree,isolated)
}

async function locate(root,raw) {
  const path=raw.replaceAll('\\','/')
  check(!path.includes('\0') && !path.startsWith('//') && !path.split('/').includes('..'),'Choose a file inside this project.',403)
  const local=relative(root,resolve(root,path))
  check(inside(local),'Choose a file inside this project.',403)
  let file=root, stat=await lstat(root)
  for (const name of local.split(sep).filter(Boolean)) {
    check(allowed(name),'This project entry is excluded from preview.',403)
    file=join(file,name)
    stat=await lstat(file)
    check(!stat.isSymbolicLink(),'Links are excluded from project previews.',403)
  }
  const canonical=relative(root,await realpath(file))
  check(inside(canonical) && canonical.split(sep).filter(Boolean).every(allowed),'Outside the project.',403)
  return {file,stat,path:display(local),ext:extname(file).toLowerCase()}
}

async function contents(entry,limit) {
  check(entry.stat.isFile(),'Choose a regular file.')
  check(entry.stat.size<=limit,'This file exceeds the '+limit/MiB+' MB preview limit.',413)
  const file=await open(entry.file,constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    const st=await file.stat()
    check(st.isFile() && st.dev===entry.stat.dev && st.ino===entry.stat.ino && st.size<=limit,'File changed. Refresh the preview.',409)
    const bytes=Buffer.alloc(st.size)
    let offset=0
    while (offset<bytes.length) {
      const {bytesRead}=await file.read(bytes,offset,bytes.length-offset,offset)
      if (!bytesRead) break
      offset+=bytesRead
    }
    return bytes.subarray(0,offset)
  } finally { await file.close() }
}

export async function projectEntry(root,path) {
  const e=await locate(root,path)
  const info={name:basename(e.file),path:e.path,modified:e.stat.mtimeMs}
  if (e.stat.isDirectory()) {
    const files=(await readdir(e.file,{withFileTypes:true}))
      .filter(item=>(item.isFile()||item.isDirectory()) && !item.isSymbolicLink() && allowed(item.name))
      .map(item=>({name:item.name,folder:item.isDirectory()}))
      .sort((a,b)=>Number(b.folder)-Number(a.folder) || a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'}))
    return {...info,kind:'folder',entries:files.slice(0,5000),truncated:files.length>5000}
  }
  const mime=imageTypes.get(e.ext)
  const bytes=await contents(e,mime ? 10*MiB : 2*MiB)
  info.size=bytes.length
  if (mime) return {...info,kind:'image',mime,data:'data:'+mime+';base64,'+bytes.toString('base64')}
  const utf16=bytes[0]===255 && bytes[1]===254 ? 'utf-16le' : bytes[0]===254 && bytes[1]===255 ? 'utf-16be' : null
  let text
  try { text=new TextDecoder(utf16 || 'utf-8',{fatal:true}).decode(bytes) } catch {}
  check(typeof text==='string' && !text.includes('\0'),'This binary file cannot be previewed.',415)
  return {...info,kind:'text',text}
}

// API models have no shell. A write is limited to one reviewed UTF-8 file in
// an existing folder. Re-check the original after the approval dialog closes.
export async function reviewWrite(root, path, text, consent) {
  const parts=path.split('/')
  check(parts.every(name=>name && allowed(name) && !name.startsWith('.') &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)), 'Choose an ordinary project file.')
  const name=parts.pop()
  const parent=await locate(root,parts.join('/'))
  const target=join(parent.file,name)
  const original=await locate(root,path).catch(err=>{ if(err.code!=='ENOENT') throw err })
  async function readOriginal(entry) {
    check(entry.stat.nlink===1,'Hard links cannot be edited.')
    const bytes=await contents(entry,48000)
    const decoded=new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(bytes)
    check(!decoded.includes('\0'),'Choose a UTF-8 text file.')
    return decoded
  }
  const before=original ? await readOriginal(original) : null
  if (before===text) return 'No changes needed.'
  const lines=(value,sign)=>value.split('\n').map(l=>sign+l).join('\n')
  const diff='--- '+(original?'a/'+path:'/dev/null')+'\n+++ b/'+path+'\n'+
    (original?lines(before,'-')+'\n':'')+lines(text,'+')
  check(diff.length<120000 && await consent(diff),'File change declined.')
  const now=await locate(root,parts.join('/'))
  check(now.stat.dev===parent.stat.dev && now.stat.ino===parent.stat.ino,'Directory changed.')
  if (!original) await writeFile(target,text,{flag:'wx',mode:0o600})
  else {
    const temp=join(parent.file,'.agentroom-'+randomUUID()+'.tmp')
    await writeFile(temp,text,{flag:'wx',mode:original.stat.mode & 0o777})
    try {
      const fresh=await locate(root,path)
      check(fresh.stat.ino===original.stat.ino && await readOriginal(fresh)===before,'File changed since review.')
      await rename(temp,target)
    } finally { await unlink(temp).catch(()=>{}) }
  }
  return diff
}

// This is used only by the isolated preview browser. Project HTML never runs
// under AgentRoom's origin, and there is no general static-file HTTP endpoint.
export async function siteResource(root,path) {
  check(!isAbsolute(path) && !path.includes('\\') && !path.includes(':'),'Invalid asset path.',403)
  const entry=await locate(root,path.endsWith('/') || !path ? path+'index.html' : path)
  const contentType=webTypes.get(entry.ext)
  check(contentType,'Unsupported web asset.',415)
  return {contentType,body:await contents(entry,12*MiB)}
}

export function mountFiles(app,db) {
  app.get('/api/files',async(req,res)=>{
    const {room,tree,path}=target.parse(req.query)
    const root=await fileRoot(db,room,tree)
    try {
      const result=await projectEntry(root,path)
      check(root===await fileRoot(db,room,tree),'Project changed. Refresh to continue.',409)
      res.json(result)
    } catch(e) {
      if (e.status) throw e
      check(false,'File unavailable. Check the path or refresh this folder.',404)
    }
  })
}
