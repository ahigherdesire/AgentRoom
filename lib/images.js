import { randomUUID } from 'node:crypto'
import { realpathSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, basename, sep } from 'node:path'
import { check } from './database.js'

export const maxImage = 4 * 1024 * 1024

function trustedImage(name, bytes) {
  check(bytes.length > 12 && bytes.length <= maxImage, 'Choose an image under 4 MB.')
  const start = bytes.subarray(0,12).toString('hex')
  const type = start.startsWith('89504e470d0a1a0a') ? 'png' : start.startsWith('ffd8ff') ? 'jpeg'
    : /^52494646.{8}57454250/.test(start) ? 'webp' : null
  check(type, 'Only PNG, JPEG and WebP images are supported.')
  const clean = basename(name).replace(/[\x00-\x1f<>:"|?*\\/]/g, '_').slice(0,140) || 'image'
  return { id: randomUUID(), name: clean, mime: 'image/' + type, bytes }
}

export function uploads(inputs) {
  return inputs.map(({ name, data }) => {
    const comma = data.indexOf(',')
    check(/^data:image\/(?:png|jpeg|webp);base64,$/.test(data.slice(0,comma+1)), 'Choose a PNG, JPEG or WebP image.')
    return trustedImage(name, Buffer.from(data.slice(comma+1),'base64'))
  })
}

export function projectImages(directory, paths) {
  const root = realpathSync.native(directory)
  return paths.map(file => {
    const path = realpathSync.native(resolve(root,file))
    const inside = relative(root,path)
    check(!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep), 'Share images from your working folder only.')
    const st = statSync(path)
    check(st.isFile() && st.size <= maxImage, 'Choose a regular image file under 4 MB.')
    return trustedImage(path, readFileSync(path))
  })
}

export function attach(db, id, images) {
  for (const file of images) db.run('INSERT INTO images(id,message,name,mime,bytes) VALUES(?,?,?,?,?)',
    file.id, id, file.name, file.mime, file.bytes)
}

export function inputImages(db, job) {
  return db.all(`SELECT i.name,i.mime,i.bytes FROM images i JOIN messages m ON i.message=m.id
      WHERE m.room=? AND (m.id=? OR m.id=(SELECT reply_to FROM messages WHERE id=?))
      ORDER BY m.id DESC,i.rowid LIMIT 4`, job.room,job.message,job.message)
    .map(img => ({ name:img.name, mime:img.mime, data:Buffer.from(img.bytes).toString('base64') }))
}
