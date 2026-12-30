import { start } from '../server.js'
import { randomBytes } from 'node:crypto'
import { isAbsolute } from 'node:path'

// The parent process owns the only key and closes stdin on exit. Keep it
// out of URLs, command lines, the browser's JavaScript and child environments.
const desktopKey = randomBytes(32).toString('hex')
let service, closing = false
async function shutdown() {
  if (closing) return
  closing = true
  if (service) await service.close()
}
process.stdin.once('end', shutdown)
process.stdin.once('error', shutdown)
process.stdout.on('error', shutdown)
process.once('SIGTERM', shutdown)
process.stdin.resume()
try {
  const directory = process.env.AGENTROOM_DATA
  if (!directory || !isAbsolute(directory)) throw new Error('Choose an absolute data folder.')
  service = await start({ port: 0, directory, desktopKey })
  if (closing) await service.close()
  else process.stdout.write(service.origin + '\t' + desktopKey + '\n')
} catch (error) {
  const message = error.message.startsWith('AgentRoom is already') ? error.message :
    'Could not open the AgentRoom database. Check folder permissions and available disk space.'
  process.stdout.write('error\t' + message + '\n')
  process.stdin.destroy()
  process.exitCode = 1
}
