// Pure routing rules used by both the composer and the server.
export const agents = ['claude', 'codex']

export function recipients(text, sender, mode, members = [], replyTo) {
  if (mode !== 'both') return sender === 'human' ? [mode] : []
  const team=[...agents,...members]
  const result = new Set()
  const plain = text.replace(/```[\s\S]*?(?:```|(?![\s\S]))|~~~[\s\S]*?(?:~~~|(?![\s\S]))|`[^`\n]*`|^>.*$/gm, ' ')
  for (const [, who] of plain.matchAll(/(?:^|[^\p{L}\p{N}_.\\@])@([a-z][a-z0-9_-]{0,23})(?![\p{L}\p{N}_-])/giu)) {
    const name = who.toLowerCase()
    for (const target of name === 'both' ? agents : name === 'all' ? team : [name === 'chatgpt' ? 'codex' : name]) {
      if (team.includes(target) && sender !== target) result.add(target)
    }
  }
  if (!result.size && sender === 'human' && replyTo && replyTo !== 'human') result.add(replyTo)
  return [...result]
}

export function requestedSkill(text) {
  return text.match(/^\s*(?:@[a-z][a-z0-9_-]{0,23}\s+)?[/$]([a-z0-9_][a-z0-9:.@_-]*)(?=\s|$)/i)?.[1]
}
