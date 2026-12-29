import { $ } from './render.js'
import { filePane } from './files.js'
import { icon } from './icons.js'

function setupSplitter(shell) {
  const handle = $('splitter')
  const key = 'agentroom.chatPercent'
  const defaultSize = 52
  let preferred = defaultSize, size, min, max, drag
  try {
    const saved = Number(localStorage.getItem(key))
    if (saved >= 20 && saved <= 80) preferred = saved
  } catch {}
  function layout(value = preferred) {
    const width = Math.max(shell.clientWidth, 831)
    min = Math.max(20, Math.ceil(40000 / width))
    max = Math.min(80, 100 - Math.ceil(36000 / width))
    size = Math.min(max, Math.max(min, value))
    shell.style.setProperty('--pane-width', (100 - size) + '%')
    handle.setAttribute('aria-valuemin', min)
    handle.setAttribute('aria-valuemax', max)
    handle.setAttribute('aria-valuenow', Math.round(size))
    handle.setAttribute('aria-valuetext', Math.round(size) + '% chat, ' + Math.round(100 - size) + '% preview')
  }
  function save(value) {
    layout(value)
    preferred = size
    try { localStorage.setItem(key, String(preferred)) } catch {}
  }
  handle.onpointerdown = e => {
    if (e.button !== 0 || drag) return
    handle.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, start: e.clientX, size }
    handle.classList.add('dragging')
  }
  handle.onpointermove = e => {
    if (drag?.id === e.pointerId) layout(drag.size + 100 * (e.clientX - drag.start) / shell.clientWidth)
  }
  handle.onlostpointercapture = e => {
    if (drag?.id !== e.pointerId) return
    handle.classList.remove('dragging')
    drag = null
    save(size)
  }
  handle.ondblclick = () => save(defaultSize)
  handle.onkeydown = e => {
    const step = e.shiftKey ? 10 : 2
    const choices = { ArrowLeft: size - step, ArrowRight: size + step, Home: min, End: max, Enter: defaultSize }
    if (!Object.hasOwn(choices, e.key)) return
    e.preventDefault()
    save(choices[e.key])
  }
  layout()
  new ResizeObserver(() => layout()).observe(shell)
}

export function browserPane({add,room,toast,api,getState}) {
  const address=$('web-address'),pane=$('preview'),frame=$('web-frame'),screen=$('screen')
  const shell=$('shell'), ctx=frame.getContext('2d',{alpha:false})
  setupSplitter(shell)
  let ws, busy=false, sequence=0, timer, lastUrl, localFile, activeTab='web'
  const files=filePane({api,getState,toast,add,showFiles:()=>tab('files'),openSite:site=>{tab('web');navigate('',site)},openWeb:open,focusChat})
  function send(type,data={}) {
    if (ws?.readyState===1) ws.send(JSON.stringify({type,...data}))
  }
  function resize() {
    if (pane.hidden || activeTab!=='web') return
    send('resize',{width:Math.min(2000,Math.max(240,screen.clientWidth)),height:Math.min(1600,Math.max(180,screen.clientHeight))})
  }
  new ResizeObserver(()=>{clearTimeout(timer);timer=setTimeout(resize,80)}).observe(screen)
  function status({error,url,file,busy:loading}) {
    busy=!!loading
    $('web-reload').innerHTML=icon(busy?'close':'refresh',16)
    $('web-reload').setAttribute('aria-label',busy?'Stop loading':'Reload')
    if (activeTab==='web') $('preview-state').textContent=busy?'Loading…':localFile?'Local preview':'Private session'
    $('site-error').hidden=!error
    $('site-error').textContent=error || ''
    if(file && localFile) {
      localFile.path=file
      if(document.activeElement!==address) address.value='project:/'+file
      $('external').hidden=true
    }
    if (url && /^https?:\/\//i.test(url)) {
      if(document.activeElement!==address) address.value=url
      lastUrl=$('external').href=url
      $('external').hidden=false
    }
  }
  function navigate(value,site) {
    if(localFile && value==='project:/'+localFile.path) site=localFile
    const url=/^\d{1,5}$/.test(value.trim()) ? 'http://localhost:'+value.trim() : value.trim()
    if (!url && !site) return address.focus()
    address.value=site?'project:/'+site.path:url
    address.blur()
    if(ws?.readyState===1 && !site && !localFile) return send('navigate',{url})
    ws?.close()
    frame.hidden=true
    $('capture').disabled=$('external').hidden=true
    localFile=site
    lastUrl=url
    const s=ws=new WebSocket('ws://'+location.host+'/preview')
    status({busy:true})
    s.onopen=()=>{ if(s===ws){resize();site ? send('project',site) : send('navigate',{url})} }
    s.onmessage=async e=>{
      if (s!==ws) return
      if (typeof e.data==='string') return status(JSON.parse(e.data))
      const id=++sequence
      try {
        const bmp=await createImageBitmap(e.data)
        if (s===ws && id===sequence) {
          frame.hidden=false
          $('capture').disabled=false
          $('blank').hidden=true
          if (frame.width!==bmp.width || frame.height!==bmp.height) {frame.width=bmp.width;frame.height=bmp.height}
          ctx.drawImage(bmp,0,0)
        }
        bmp.close()
      } catch {}
    }
    s.onclose=()=>{ if(s===ws) status({error:'Browser session ended. Press Go to reconnect.'}) }
  }
  function tab(name) {
    activeTab=name
    pane.hidden=false
    shell.classList.add('previewing')
    const web=name==='web'
    $('web-area').hidden=$('capture').hidden=!web
    $('file-area').hidden=$('file-refresh').hidden=web
    $('preview-state').textContent=web?(busy?'Loading…':localFile?'Local preview':'Private session'):'Read only'
    $('open-preview').setAttribute('aria-expanded',String(web))
    $('open-files').setAttribute('aria-expanded',String(!web))
    $('tab-web').setAttribute('aria-pressed',String(web))
    $('tab-files').setAttribute('aria-pressed',String(!web))
    if(web) requestAnimationFrame(resize)
  }
  function focusChat() {
    if(matchMedia('(max-width:830px)').matches) close()
    shell.classList.remove('full-page')
    $('message').focus()
  }
  function open(url) {
    tab('web')
    if (url) navigate(url)
    else {address.focus();address.select()}
  }
  function close() {
    pane.hidden=true
    shell.classList.remove('previewing','full-page')
    $('open-preview').setAttribute('aria-expanded','false')
    ws?.close()
    ws=null
    localFile=null
    files.reset()
    $('open-files').setAttribute('aria-expanded','false')
    $('capture').disabled=true
    frame.hidden=true
    ctx.clearRect(0,0,frame.width,frame.height)
    $('blank').hidden=false
    $('external').hidden=true
    address.value=lastUrl=''
    status({})
    $(activeTab==='web'?'open-preview':'open-files').focus()
  }
  $('capture').onclick=()=>{
    if (frame.hidden) return
    const id=room()
    frame.toBlob(async blob=>{
      if (!blob || id!==room()) return
      if (blob.size>4194304) return toast('The screenshot exceeds 4 MB. Reduce the width and try again.')
      await add([new File([blob],'preview-'+Date.now()+'.jpg',{type:'image/jpeg'})])
      if (matchMedia('(max-width:830px)').matches) close()
      shell.classList.remove('full-page')
      $('message').focus()
    },'image/jpeg',0.94)
  }
  $('open-preview').onclick=()=>pane.hidden || activeTab!=='web'?open():close()
  $('open-files').onclick=()=>pane.hidden || activeTab!=='files'?files.show():close()
  $('tab-web').onclick=()=>open()
  $('tab-files').onclick=()=>files.show()
  $('preview-close').onclick=close
  $('preview-full').onclick=()=>shell.classList.toggle('full-page')
  $('web-form').onsubmit=e=>{e.preventDefault();navigate(address.value)}
  $('web-back').onclick=()=>send('back')
  $('web-forward').onclick=()=>send('forward')
  $('web-reload').onclick=()=>ws?.readyState===1?send(busy?'stop':'reload'):navigate(lastUrl||address.value)
  function point(e,op) {
    const rect=frame.getBoundingClientRect()
    send('pointer',{op,x:(e.clientX-rect.left)/rect.width,y:(e.clientY-rect.top)/rect.height,
      dx:e.deltaX,dy:e.deltaY,count:Math.min(3,e.detail||1)})
  }
  frame.onmousedown=e=>{frame.focus();point(e,'down')}
  frame.onmouseup=e=>point(e,'up')
  frame.onmousemove=e=>point(e,'move')
  frame.onwheel=e=>{ e.preventDefault();point(e,'wheel') }
  const keys=new Set()
  frame.onkeydown=frame.onkeyup=e=>{
    e.stopPropagation()
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='v') return
    if (e.key==='Escape' && e.shiftKey) return address.focus()
    e.preventDefault()
    const down=e.type==='keydown'
    if(down) keys.add(e.key)
    else keys.delete(e.key)
    send('key',{key:e.key,down})
  }
  frame.onblur=()=>{for(const key of keys) send('key',{key,down:false});keys.clear()}
  frame.onpaste=e=>{e.preventDefault();send('paste',{text:e.clipboardData.getData('text/plain').slice(0,32000)})}
  return {open,close,files}
}
