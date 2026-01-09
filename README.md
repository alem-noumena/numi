# Lovable Clone - Code Generation Backend

A backend service that uses the Claude Agent SDK to generate code from natural language prompts. This is the foundation for a Lovable-style code generation platform.

## Features

- **AI-Powered Code Generation**: Uses Claude Agent SDK to generate complete projects from prompts
- **REST API**: Simple HTTP endpoints for integration with frontends
- **Project Management**: Track and list generated projects
- **Production Ready**: Built with TypeScript, Express, and proper error handling
- **Extensible**: Easy to add features and integrate with web frontends

## Prerequisites

1. **Node.js 18+** - [Download here](https://nodejs.org/)
2. **Anthropic API Key** - Get one from [console.anthropic.com](https://console.anthropic.com/)
3. **Claude Code CLI** - Required by the Agent SDK

Install Claude Code globally:
```bash
npm install -g @anthropic-ai/claude-code
```

## Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment

Create a `.env` file in the project root:

```bash
cp .env.example .env
```

Edit `.env` and add your API key:
```
ANTHROPIC_API_KEY=your-actual-api-key-here
OUTPUT_DIR=./generated_projects
PORT=3000
```

### 3. Run the Server

**Development mode** (with hot reload):
```bash
npm run dev
```

**Production mode**:
```bash
npm run build
npm start
```

The server will start on `http://localhost:3000`

## API Endpoints

### Health Check
```bash
GET /health
```

Response:
```json
{
  "status": "ok",
  "timestamp": "2025-12-18T12:00:00.000Z",
  "outputDir": "./generated_projects"
}
```

### Generate Code
```bash
POST /api/generate
Content-Type: application/json

{
  "prompt": "Create a REST API for managing tasks with CRUD operations",
  "language": "typescript",
  "projectName": "task-api",
  "features": [
    "Express server",
    "SQLite database",
    "Input validation",
    "Error handling"
  ]
}
```

Response:
```json
{
  "success": true,
  "projectName": "task-api",
  "projectPath": "/path/to/generated_projects/task-api",
  "filesCreated": [
    "package.json",
    "src/server.ts",
    "src/database.ts",
    "README.md"
  ],
  "summary": "Generated a complete REST API...",
  "cost": 0.0234,
  "duration": 15420
}
```

### List Projects
```bash
GET /api/projects
```

Response:
```json
{
  "projects": [
    {
      "name": "task-api",
      "path": "/path/to/generated_projects/task-api"
    }
  ]
}
```

### Get Project Details
```bash
GET /api/projects/:projectName
```

Response:
```json
{
  "projectName": "task-api",
  "projectPath": "/path/to/generated_projects/task-api",
  "files": [
    "package.json",
    "src/server.ts",
    "README.md"
  ]
}
```

## Usage Examples

### Using curl

```bash
# Generate a simple web app
curl -X POST http://localhost:3000/api/generate \
  -H "Content-Type: application/json" \
  -d '{
    "prompt": "Create a todo list web application with React",
    "language": "typescript",
    "projectName": "todo-app"
  }'

# List all projects
curl http://localhost:3000/api/projects

# Get project details
curl http://localhost:3000/api/projects/todo-app
```

### Using JavaScript/TypeScript

```typescript
async function generateCode(prompt: string) {
  const response = await fetch('http://localhost:3000/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      language: 'typescript',
      features: ['Modern ES6+', 'Type safety', 'Error handling']
    })
  });

  const result = await response.json();
  console.log('Generated:', result.projectName);
  console.log('Files:', result.filesCreated);
}

generateCode('Create a CLI tool for file management');
```

## Project Structure

```
lovable-clone-backend/
├── src/
│   ├── types.ts          # TypeScript type definitions
│   ├── codeGenerator.ts  # Core Claude Agent SDK integration
│   └── server.ts         # Express API server
├── dist/                 # Compiled JavaScript (after build)
├── generated_projects/   # Output directory for generated code
├── package.json
├── tsconfig.json
├── .env                  # Environment variables (create this)
├── .env.example         # Example environment file
└── README.md
```

## How It Works

1. **Client sends a prompt** to `/api/generate` with a description of what to build
2. **Server creates a project directory** in the output folder
3. **Claude Agent SDK is invoked** with the prompt and configuration
4. **Agent generates code** using tools like Write, Read, Edit
5. **Files are created** in the project directory
6. **Response sent** with project details, files created, and metrics

## Configuration Options

Edit `src/codeGenerator.ts` to customize:

- **Allowed Tools**: Control what the agent can do (Write, Read, Edit, Bash, Glob)
- **Permission Mode**:
  - `acceptEdits` - Auto-approve file changes (good for backend)
  - `bypassPermissions` - No prompts at all
  - `default` - Requires approval callbacks
- **Max Turns**: Limit conversation length to control costs
- **System Prompt**: Customize the agent's behavior and output style

## Preparing for Frontend Integration

This backend is designed to be easily integrated with a web frontend. When you're ready to add a webpage:

1. **CORS is already enabled** - The server accepts requests from any origin
2. **RESTful endpoints** - Easy to consume from React, Vue, etc.
3. **JSON responses** - Standard format for web apps
4. **Error handling** - Proper HTTP status codes

You can add:
- A React/Vue/Svelte frontend that calls these endpoints
- WebSocket support for real-time progress updates
- File preview/download functionality
- Project deployment features

## Troubleshooting

### "ANTHROPIC_API_KEY is not set"
Make sure you've created a `.env` file with your API key.

### "Claude Code CLI not found"
Install it globally: `npm install -g @anthropic-ai/claude-code`

### "Permission denied" errors
Check that the `OUTPUT_DIR` is writable by your user.

### High costs
Reduce `maxTurns` in `src/codeGenerator.ts` or use more specific prompts.

## Next Steps

1. Test the backend with different prompts
2. Experiment with different languages and project types
3. Build a web frontend to create a complete Lovable clone
4. Add features like:
   - Project editing/regeneration
   - Template library
   - User authentication
   - Project deployment

## License

MIT
