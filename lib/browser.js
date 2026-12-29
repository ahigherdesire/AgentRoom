import { WebSocketServer } from 'ws'
import { z } from 'zod'
import { fileRoot, siteResource } from './files.js'

const locationSchema = z.string().max(4096)
const size = z.object({ width:z.number().int().min(240).max(2000), height:z.number().int().min(180).max(1600) })
const action = z.discriminatedUnion('type',[
  z.object({ type:z.literal('navigate'), url:locationSchema }),
  z.object({ type:z.literal('project'), room:z.string().uuid(), tree:z.enum(['project','claude','codex']), path:locationSchema }),
  z.object({ type:z.enum(['back','forward','reload','stop']) }),
  size.extend({ type:z.literal('resize') }),
  z.object({ type:z.literal('pointer'), op:z.enum(['move','down','up','wheel']), x:z.number(), y:z.number(),
    dx:z.number().optional(),dy:z.number().optional(), count:z.number().int().min(1).max(3).optional() }),
  z.object({ type:z.literal('key'),key:z.string().min(1).max(35),down:z.boolean() }),
  z.object({ type:z.literal('paste'), text:z.string().max(32000) })
])

export function webAddress(raw,port) {
  const clean = raw.trim()
  const value = /^(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(clean) ? 'http://' + clean
    : !/^[a-z]+:/i.test(clean) ? 'https://' + clean : clean
  const url = new URL(value)
  if (!['https:','http:'].includes(url.protocol) || url.username || url.password ||
    Number(url.port || (url.protocol==='https:' ? 443 : 80)) === port) throw new Error('Use a web address outside AgentRoom.')
  return url.href
}

async function browserProcess() {
  const { chromium } = await import('playwright-core')
  const channels = process.platform === 'win32' ? ['msedge','chrome',undefined] : [undefined,'chrome','msedge']
  for (const channel of channels) {
    try { return await chromium.launch({ channel, headless:true, chromiumSandbox:true, timeout:12000 }) } catch {}
  }
  throw new Error('Install Chrome or Edge, or run npm run browser:install in the app folder.')
}

export function browserServer(port,db) {
  const sessions = new WebSocketServer({ noServer:true, maxPayload:160000 })
  sessions.on('connection', socket => {
    let browser, page, cdp, launching, serial = Promise.resolve(), viewport = { width:820,height:850 }
    let disposed = false, idle, site, mode
    const localOrigin='https://project.agentroom.invalid'
    const send = message => { if (socket.readyState === 1) socket.send(JSON.stringify(message)) }
    function keep() {
      clearTimeout(idle)
      idle = setTimeout(() => socket.close(1000,'Preview idle'),30*60000)
    }
    function permitted(address) {
      try {
        if (site) return new URL(address).origin===localOrigin
        return !!webAddress(address,port) && new URL(address).origin!==localOrigin
      } catch { return false }
    }
    function status(busy = false) {
      if (page && permitted(page.url())) {
        if (site) {
          const path=new URL(page.url()).pathname.slice(1)
          try {send({file:decodeURIComponent(path),busy})} catch {send({error:'Invalid project link.'})}
        }
        else send({url:page.url(),busy})
      }
      else send({busy})
    }
    async function open() {
      browser = await browserProcess()
      if (disposed) return browser.close()
      const context = await browser.newContext({ viewport, acceptDownloads:false, serviceWorkers:'block', permissions:[] })
      await context.route('**/*',async route => {
        const raw = route.request().url()
        if (site) {
          try {
            if (!permitted(raw) || route.request().method()!=='GET' || site.root!==await fileRoot(db,site.room,site.tree)) throw new Error()
            const path=decodeURIComponent(new URL(raw).pathname).slice(1)
            const resource=await siteResource(site.root,path)
            return await route.fulfill({...resource,headers:{
              'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
              'Content-Security-Policy':"default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'self'"
            }})
          } catch { return route.abort().catch(()=>{}) }
        }
        return permitted(raw) ? route.continue() : route.abort().catch(()=>{})
      })
      await context.routeWebSocket('**/*',ws => {
        try {
          const u = new URL(ws.url())
          if (site || Number(u.port) === port) ws.close()
          else ws.connectToServer()
        } catch { ws.close() }
      })
      page = await context.newPage()
      page.setDefaultNavigationTimeout(22000)
      context.on('page', child => {
        if (child === page) return
        const url = child.url()
        child.close().catch(()=>{})
        if (permitted(url)) page.goto(url,{waitUntil:'domcontentloaded'}).catch(()=>{})
      })
      page.on('framenavigated',f => { if (f === page.mainFrame()) status(true) })
      page.on('domcontentloaded',()=>status(false))
      page.on('load',()=>status(false))
      page.on('dialog', d=>d.dismiss().catch(()=>{}))
      page.on('close',()=>{ if (!disposed) socket.close() })
      cdp = await context.newCDPSession(page)
      cdp.on('Page.screencastFrame', frame => {
        cdp.send('Page.screencastFrameAck',{sessionId:frame.sessionId}).catch(()=>{})
        if (socket.readyState === 1 && socket.bufferedAmount < 1500000) socket.send(Buffer.from(frame.data,'base64'))
      })
      await cdp.send('Page.startScreencast',{format:'jpeg',quality:89,everyNthFrame:1})
    }
    async function navigate(e) {
      let url
      if (e.type==='project' || e.type==='navigate') {
        mode ||= e.type
        if (mode!==e.type) return send({error:'Open a fresh browser session.'})
      }
      if (e.type==='project') {
        try {
          if (!/\.html?$/i.test(e.path)) throw new Error()
          const root=await fileRoot(db,e.room,e.tree)
          if (site && site.root!==root) throw new Error()
          await siteResource(root,e.path)
          site={root,room:e.room,tree:e.tree}
          url=localOrigin+'/'+e.path.split('/').map(encodeURIComponent).join('/')
        } catch {return send({error:'This HTML file is unavailable in the selected project.'})}
      }
      try { if (e.type === 'navigate') url = webAddress(e.url,port) }
      catch { return send({error:'Enter an HTTP or HTTPS address outside AgentRoom.'}) }
      send({busy:true})
      if (!page) {
        if (!url) return send({busy:false})
        try { launching ||= open(); await launching }
        catch (err) {
          launching = null
          return send({error:err.message.startsWith('Install Chrome') ? err.message : 'Could not start a private browser session.'})
        }
      }
      if (disposed || !page) return
      const wait = {waitUntil:'domcontentloaded'}
      try {
        if (url) await page.goto(url,wait)
        if (e.type === 'back') await page.goBack(wait)
        if (e.type === 'forward') await page.goForward(wait)
        if (e.type === 'reload') await page.reload(wait)
        status(false)
      } catch (err) {
        if (/ERR_ABORTED|interrupted/i.test(err.message)) status(false)
        else send({error:'Could not load this page. Check the address and network connection.'})
      }
    }
    async function interact(e) {
      if (e.type === 'resize') {
        viewport = {width:e.width,height:e.height}
        if (page) await page.setViewportSize(viewport)
        return
      }
      if (!page || disposed) return
      if (e.type === 'stop') { await cdp.send('Page.stopLoading'); status(false) }
      if (e.type === 'pointer') {
        await page.mouse.move(Math.min(1,Math.max(0,e.x))*viewport.width,Math.min(1,Math.max(0,e.y))*viewport.height)
        if (e.op === 'wheel') await page.mouse.wheel(e.dx || 0,e.dy || 0)
        if (e.op === 'down' || e.op === 'up') await page.mouse[e.op]({clickCount:e.count || 1})
      }
      if (e.type === 'key') await page.keyboard[e.down ? 'down' : 'up'](e.key)
      if (e.type === 'paste') await page.keyboard.insertText(e.text)
    }
    socket.on('message',raw => {
      let data
      try { data = action.parse(JSON.parse(raw.toString())) } catch { return }
      keep()
      if (['navigate','project','back','forward','reload'].includes(data.type)) navigate(data).catch(()=>send({error:'Navigation failed.'}))
      else serial = serial.then(()=>interact(data)).catch(()=>{})
    })
    socket.on('error',()=>socket.terminate())
    socket.on('close',()=>{
      disposed = true
      clearTimeout(idle)
      browser?.close().catch(()=>{})
    })
    keep()
  })
  return sessions
}
