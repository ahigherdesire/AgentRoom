// Loopback-free MCP fixture for project server discovery.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

const server=new McpServer({name:'local-check',version:'1.0.0'})
server.registerTool('status',{description:'Verify the test connection.',inputSchema:{}},async()=>({
  content:[{type:'text',text:'connected'}]
}))
await server.connect(new StdioServerTransport())
