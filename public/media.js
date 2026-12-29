import { $,names,esc } from './render.js'
import { icon } from './icons.js'

export function media({toast,room,onChange}) {
  const input=$('message'), picker=$('files'), pending=new Map()
  function draft(id=room()) {
    if (!pending.has(id)) pending.set(id,{files:[],quote:null})
    return pending.get(id)
  }
  function paint() {
    const {files,quote}=draft()
    onChange()
    $('quote').hidden=!quote
    $('quote').innerHTML=quote?'<div class="ellipsis"><b>Replying to '+names[quote.sender]+'</b><div class="ellipsis">'+esc(quote.text.slice(0,240) || 'Image')+'</div></div><button type="button" class="icon push" aria-label="Cancel reply">'+icon('close',16)+'</button>':''
    $('attached').hidden=!files.length
    $('attached').innerHTML=files.map((f,i)=>'<div><img alt="'+esc(f.name)+'" src="'+esc(f.data)+'"><button type="button" data-remove-file="'+i+'" aria-label="Remove image">'+icon('close',15)+'</button></div>').join('')
  }
  function reply(m) {
    const d=draft()
    d.quote=m
    paint()
    input.focus()
  }
  $('quote').onclick=e=>{ if(e.target.closest('button')) reply(null) }
  $('attached').onclick=e=>{
    const el=e.target.closest('[data-remove-file]')
    if (el) { draft().files.splice(Number(el.dataset.removeFile),1); paint() }
  }
  async function add(files) {
    const id=room(),d=draft()
    if (!id) return
    for (const file of files) {
      if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>4194304) {
        toast('Choose a PNG, JPEG or WebP up to 4 MB.');continue
      }
      try {
        const data=await new Promise((resolve,reject)=>{
          const reader=new FileReader()
          reader.onload=()=>resolve(reader.result)
          reader.onerror=reject
          reader.readAsDataURL(file)
        })
        if (d.files.length>=4) return toast('Send up to four images at a time.')
        d.files.push({name:file.name.slice(-255),data})
        if (room()===id) {paint();input.focus()}
      } catch {toast('Could not read this image.')}
    }
  }
  $('attach').onclick=()=>picker.click()
  picker.onchange=()=>{add([...picker.files]);picker.value=''}
  document.addEventListener('paste',e=>{
    if (document.querySelector('dialog[open]') || e.target.closest('#preview') || (e.target!==input && e.target.matches('input,textarea'))) return
    const files=[...e.clipboardData.files]
    if (files.length) {e.preventDefault();add(files)}
  })
  let drag=0
  document.addEventListener('dragover',e=>{
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    if (document.querySelector('dialog[open]')) return
    $('dropzone').hidden=false
    clearTimeout(drag)
    drag=setTimeout(()=>$('dropzone').hidden=true,260)
  })
  document.addEventListener('drop',e=>{
    if (!e.dataTransfer.files.length) return
    e.preventDefault()
    $('dropzone').hidden=true
    if (!document.querySelector('dialog[open]')) add([...e.dataTransfer.files])
  })
  function view(el) {
    const url='/images/'+el.dataset.image
    $('image-title').textContent=$('full-image').alt=$('download').download=el.dataset.name
    $('download').href=$('full-image').src=url
    $('viewer').showModal()
  }
  $('viewer-close').onclick=()=>$('viewer').close()
  $('viewer').onclick=e=>{if(e.target===$('viewer')) $('viewer').close()}
  $('viewer').onclose=()=>$('full-image').removeAttribute('src')
  function sent(id,data) {
    const d=draft(id)
    d.files=d.files.filter(f=>!data.files.includes(f))
    if (d.quote?.id===data.reply) d.quote=null
    if (!d.quote&&!d.files.length) pending.delete(id)
    if (id===room()) paint()
  }
  function summary(id) {
    const d = pending.get(id)
    return d?.files.length ? 'Image' : d?.quote ? 'Reply to ' + names[d.quote.sender] : ''
  }
  return {paint,view,draft,reply,sent,add,summary}
}
