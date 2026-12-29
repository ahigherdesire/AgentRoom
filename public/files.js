import { $, esc, renderMarkdown } from './render.js'
import { icon } from './icons.js'

const ext = name => name.split('.').at(-1).toLowerCase()
const parent = path => path.split('/').slice(0,-1).join('/')
const lang = new Map(Object.entries({
  mjs:'js',cjs:'js',jsx:'jsx',tsx:'tsx',mts:'ts',cts:'ts',htm:'html',svg:'xml',vue:'html',svelte:'html',
  md:'markdown',jsonc:'json',ps1:'powershell',rs:'rust',hpp:'cpp',dockerfile:'dockerfile'
}))
const isSite = file => /\.html?$/i.test(file)
function fileIcon(item) {
  if (item.folder) return 'folder'
  if (/\.(png|jpe?g|avif|webp|gif|ico|bmp|svg)$/i.test(item.name)) return 'picture'
  if (/\.(md|mdx|txt|rst)$/i.test(item.name)) return 'book'
  if (isSite(item.name)) return 'globe'
  return 'code'
}
const amount = size => size<1024 ? size+' B' : size<1048576 ? (size/1024).toFixed(1)+' KB' : (size/1048576).toFixed(1)+' MB'

export function filePane({api,getState,toast,showFiles,openSite,openWeb,focusChat,add}) {
  let sequence=0, folder, doc, markdown=false, line=0
  const tree=$('file-tree'), area=$('file-area'), body=$('file-body'), viewer=$('doc-scroll'), filter=$('filter-files')
  function status(text) {
    $('file-info').textContent=text
    $('file-info').hidden=!text
  }
  function drawList() {
    if (!folder) return
    const path=folder.path
    const parts=path?path.split('/'):[]
    const root=getState().chat
    const name=tree.value==='project'?(root.private?'Private folder':root.name):tree.selectedOptions[0].textContent
    $('crumbs').innerHTML=[name,...parts].map((item,i)=>
      (i ? icon('right',13) : '')+'<button data-folder="'+esc(parts.slice(0,i).join('/'))+'">'+esc(item)+'</button>').join('')
    $('crumbs').scrollLeft=$('crumbs').scrollWidth
    $('folder-up').disabled=!path
    const query=filter.value.toLowerCase()
    const list=folder.entries.filter(item=>item.name.toLowerCase().includes(query))
    $('entries').innerHTML=list.map(item=>{
      const file=[path,item.name].filter(Boolean).join('/')
      const symbol=fileIcon(item)
      return '<button class="entry '+symbol+'" data-path="'+esc(file)+'" title="'+esc(item.name)+'"'+(doc?.path===file?' aria-current="true"':'')+'>'+
        icon(symbol,17)+'<span class="ellipsis">'+esc(item.name)+'</span>'+(item.folder?icon('right',14):'')+'</button>'
    }).join('') || '<div class="file-empty">'+(query?'No matches in this folder.':'No viewable files in this folder.')+'</div>'
    $('file-count').textContent=list.length+(list.length===1?' item':' items')+(folder.truncated?' · First 5,000 shown':'')
  }
  function closeDoc() {
    doc=null
    line=0
    viewer.replaceChildren()
    $('file-doc').hidden=true
    body.classList.remove('reading','solo','show-list')
    drawList()
  }
  function drawDoc() {
    if(!doc) return
    $('file-doc').hidden=false
    body.classList.add('reading')
    body.classList.remove('show-list')
    const image=doc.kind==='image', md=/\.(md|markdown)$/i.test(doc.name)
    $('doc-title').textContent=doc.name
    $('doc-title').title=doc.path
    $('file-live').hidden=!isSite(doc.name)
    $('file-readable').hidden=!md
    $('file-readable').setAttribute('aria-pressed',String(markdown))
    $('file-copy').hidden=image
    $('file-attach').hidden=!image || !['image/jpeg','image/png','image/webp'].includes(doc.mime) || doc.size>4194304
    const info=[amount(doc.size),'Read only']
    if(image) {
      const img=new Image()
      img.alt=doc.name
      img.src=doc.data
      const wrapper=document.createElement('div')
      wrapper.className='picture-view'
      wrapper.append(img)
      viewer.replaceChildren(wrapper)
      img.onload=()=>{if(img.isConnected) $('doc-info').textContent=[img.naturalWidth+' × '+img.naturalHeight,...info].join('  ·  ')}
    } else if (md && markdown) {
      viewer.innerHTML='<div class="content md-view">'+renderMarkdown(doc.text)+'</div>'
    } else {
      const text=doc.text.replace(/\r\n?/g,'\n'),language=lang.get(ext(doc.name))||ext(doc.name)
      let html=esc(text)
      if(text.length<=100000 && hljs.getLanguage(language)) {
        try { html=hljs.highlight(text,{language,ignoreIllegals:true}).value } catch {}
      }
      const total=text.split('\n').length
      info.unshift(total.toLocaleString()+(total===1?' line':' lines'))
      const rows=total<=50000 ? '<div class="line-nums" aria-hidden="true">'+Array.from({length:total},(_,i)=>
        i+1===line ? '<mark id="line-focus">'+line+'</mark>' : i+1).join('\n')+'</div>' : ''
      viewer.innerHTML='<div class="source-file">'+rows+'<pre><code>'+html+'</code></pre></div>'
    }
    $('doc-info').textContent=info.join('  ·  ')
    viewer.scrollTop=viewer.scrollLeft=0
    if(line) $('line-focus')?.scrollIntoView({block:'center'})
  }
  async function load(path='',target=0,refresh=false) {
    const id=++sequence
    const chat=getState().chat
    tree.hidden=!chat.isolated
    if (!chat.isolated) tree.value='project'
    const read=p=>api('files?'+new URLSearchParams({room:chat.id,path:p,tree:tree.value}))
    const scroll=viewer.scrollTop, left=viewer.scrollLeft
    status('Loading…')
    try {
      const item=await read(path)
      if(id!==sequence) return
      const directory=item.kind==='folder'?item:!refresh && folder?.path===parent(item.path)?folder:await read(parent(item.path))
      if(id!==sequence) return
      if(folder?.path!==directory.path) {filter.value='';$('entries').scrollTop=0}
      folder=directory
      if(item.kind==='folder') closeDoc()
      else {
        if(!refresh) markdown=/\.(md|markdown)$/i.test(item.name) && !target
        doc=item
        line=target
        drawList()
        drawDoc()
        if(refresh) {viewer.scrollTop=scroll;viewer.scrollLeft=left}
        else $('entries').querySelector('[aria-current]')?.scrollIntoView({block:'nearest'})
      }
      status('')
    } catch(err) {
      if(id!==sequence) return
      if(refresh) closeDoc()
      status(err.message)
    }
  }
  function reset() {
    ++sequence
    folder=null
    closeDoc()
    tree.value='project'
    filter.value=''
    $('entries').replaceChildren()
    $('crumbs').replaceChildren()
    $('file-count').textContent=''
    status('')
  }
  function show(path,checkout) {
    if(!getState()) return
    showFiles()
    if(checkout && tree.value!==checkout) {
      reset()
      tree.value=checkout
    }
    if(typeof path==='string') {
      let safe=path.trim().replace(/^file:\/\/\//i,'').replace(/^\/([A-Za-z]:\/)/,'$1')
      const suffix=safe.match(/(?:#L|:)(\d+)(?::\d+|-L?\d+)?$/i)
      if(suffix) safe=safe.slice(0,-suffix[0].length)
      return load(safe,Number(suffix?.[1])||0)
    }
    if(!folder) return load()
  }
  function refresh() {
    if(!area.hidden) return load(doc?.path || folder?.path || '',line,true)
  }
  $('file-refresh').onclick=refresh
  $('folder-up').onclick=()=>load(parent(folder?.path||''))
  $('crumbs').onclick=e=>{
    const b=e.target.closest('[data-folder]')
    if(b) load(b.dataset.folder)
  }
  $('entries').onclick=e=>{
    const b=e.target.closest('[data-path]')
    if(b) load(b.dataset.path)
  }
  filter.oninput=drawList
  filter.onkeydown=e=>{
    if(e.key==='Enter') $('entries').querySelector('button')?.click()
    if(e.key==='Escape') {filter.value='';drawList()}
  }
  tree.onchange=()=>{const value=tree.value;reset();tree.value=value;load()}
  $('doc-close').onclick=()=>{sequence++;closeDoc();status('')}
  $('toggle-list').onclick=()=>{
    if(area.clientWidth<605) body.classList.add('show-list')
    else body.classList.toggle('solo')
  }
  $('file-live').onclick=()=>{if(doc) openSite({room:getState().chat.id,tree:tree.value,path:doc.path})}
  $('file-readable').onclick=()=>{markdown=!markdown;drawDoc()}
  $('file-copy').onclick=()=>navigator.clipboard.writeText(doc.text).then(()=>toast('File copied.')).catch(()=>toast('Clipboard unavailable.'))
  $('file-mention').onclick=()=>{
    const input=$('message')
    const ref=(tree.value==='project'?'':tree.value+' worktree · ')+'\u0060'+doc.path.replaceAll('\u0060','')+'\u0060 '
    const space=input.selectionStart && !/\s/.test(input.value[input.selectionStart-1])?' ':''
    input.setRangeText(space+ref,input.selectionStart,input.selectionEnd,'end')
    input.dispatchEvent(new Event('input'))
    focusChat()
  }
  $('file-attach').onclick=async()=>{
    const bytes=Uint8Array.from(atob(doc.data.split(',')[1]),c=>c.charCodeAt(0))
    await add([new File([bytes],doc.name,{type:doc.mime})])
    focusChat()
  }
  viewer.onclick=async e=>{
    const b=e.target.closest('button,a')
    if(!b) return
    if(b.dataset.file) {
      const path=b.dataset.file
      const base=parent(doc.path)
      show(base && !/^(?:[a-z]:|\/)/i.test(path) ? base+'/'+path:path)
    } else if(b.href && !e.ctrlKey && !e.metaKey) {e.preventDefault();openWeb(b.href)}
    else if(b.hasAttribute('data-copy')) {
      try { await navigator.clipboard.writeText(b.closest('pre').querySelector('code').textContent);toast('Copied.') }
      catch {toast('Clipboard unavailable.')}
    }
  }
  return {show,reset,refresh}
}
