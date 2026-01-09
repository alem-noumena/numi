/**
 * Express server for code generation API
 */

import express, { Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { CodeGenerator } from './codeGenerator.js';
import { CodeGenerationRequest } from './types.js';

// Load environment variables
dotenv.config();

// ES module dirname equivalent
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Configuration
const PORT = process.env.PORT || 3000;
const OUTPUT_DIR = process.env.OUTPUT_DIR || path.join(process.cwd(), 'generated_projects');
const API_KEY = process.env.ANTHROPIC_API_KEY;

// Validate configuration
if (!API_KEY) {
  console.error('ERROR: ANTHROPIC_API_KEY is not set in environment variables');
  console.error('Please create a .env file with your API key');
  process.exit(1);
}

// Initialize Express app
const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// Initialize code generator
const codeGenerator = new CodeGenerator({
  outputDir: OUTPUT_DIR,
  permissionMode: 'acceptEdits',
  maxTurns: 20,
});

/**
 * Health check endpoint
 */
app.get('/health', (req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    outputDir: OUTPUT_DIR,
  });
});

/**
 * Main code generation endpoint
 * POST /api/generate
 *
 * Body:
 * {
 *   "prompt": "Create a REST API for todo management",
 *   "language": "typescript",
 *   "projectName": "todo-api",
 *   "features": ["CRUD operations", "Authentication", "Database integration"]
 * }
 */
app.post('/api/generate', async (req: Request, res: Response) => {
  try {
    const request: CodeGenerationRequest = req.body;

    // Validate request
    if (!request.prompt || request.prompt.trim() === '') {
      res.status(400).json({
        error: 'Prompt is required',
      });
      return;
    }

    // Set headers for SSE if requested or by default
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    console.log(`[${new Date().toISOString()}] Starting code generation...`);
    console.log(`Prompt: ${request.prompt.substring(0, 100)}...`);

    // Generate code with progress tracking
    const result = await codeGenerator.generateCode(request, (event) => {
      // Handle project_started event specially - forward it directly
      if (event.type === 'project_started') {
        res.write(`data: ${JSON.stringify({ type: 'project_started', projectName: event.projectName })}\n\n`);
      } else {
        // Send progress event to client
        res.write(`data: ${JSON.stringify({ type: 'progress', data: event })}\n\n`);
      }
    });

    console.log(`[${new Date().toISOString()}] Generation ${result.success ? 'completed' : 'failed'}`);

    if (result.success) {
      console.log(`Files created: ${result.filesCreated.length}`);
      console.log(`Cost: $${result.cost?.toFixed(4) || 0}`);
    } else {
      console.error(`Error: ${result.error}`);
    }

    // Return final result
    res.write(`data: ${JSON.stringify({ type: 'result', data: result })}\n\n`);
    res.end();
  } catch (error) {
    console.error('Unexpected error:', error);
    // If headers already sent, we can't send a normal JSON error
    const errorMessage = error instanceof Error ? error.message : 'Internal server error';
    res.write(`data: ${JSON.stringify({ type: 'error', error: errorMessage })}\n\n`);
    res.end();
  }
});

/**
 * List generated projects
 * GET /api/projects
 */
app.get('/api/projects', async (req: Request, res: Response) => {
  try {
    const fs = await import('fs/promises');

    // Check if output directory exists
    try {
      await fs.access(OUTPUT_DIR);
    } catch {
      res.json({ projects: [] });
      return;
    }

    const entries = await fs.readdir(OUTPUT_DIR, { withFileTypes: true });
    const projects = entries
      .filter(entry => entry.isDirectory())
      .map(entry => ({
        name: entry.name,
        path: path.join(OUTPUT_DIR, entry.name),
      }));

    res.json({ projects });
  } catch (error) {
    console.error('Error listing projects:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to list projects',
    });
  }
});

/**
 * Get project details
 * GET /api/projects/:projectName
 */
app.get('/api/projects/:projectName', async (req: Request, res: Response) => {
  try {
    const { projectName } = req.params;
    const projectPath = path.join(OUTPUT_DIR, projectName);
    const projectJsonPath = path.join(projectPath, 'project.json');
    const fs = await import('fs/promises');

    // Check if project exists
    try {
      await fs.access(projectPath);
    } catch {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    // Read project files
    const files = await readDirRecursive(projectPath);
    const fileList = files.map(f => path.relative(projectPath, f));

    // Read project.json for metadata (logs, URLs, etc.)
    let projectMeta: Record<string, any> | null = null;
    try {
      const content = await fs.readFile(projectJsonPath, 'utf-8');
      projectMeta = JSON.parse(content);
    } catch {
      // project.json doesn't exist or is invalid - continue without it
    }

    res.json({
      projectName,
      projectPath,
      files: fileList,
      // Spread project metadata if it exists
      ...(projectMeta || {}),
    });
  } catch (error) {
    console.error('Error getting project details:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to get project details',
    });
  }
});

/**
 * Helper function to read directory recursively
 */
async function readDirRecursive(dir: string): Promise<string[]> {
  const fs = await import('fs/promises');
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async entry => {
      const fullPath = path.join(dir, entry.name);
      return entry.isDirectory() ? readDirRecursive(fullPath) : [fullPath];
    })
  );
  return files.flat();
}

// Graceful shutdown handler
async function shutdown(signal: string) {
  console.log(`\n${signal} received. Shutting down...`);
  process.exit(0);
}

// Register shutdown handlers
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Start server
app.listen(PORT, () => {
  console.log('=================================');
  console.log('Code Generation Backend Server');
  console.log('=================================');
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`Output directory: ${OUTPUT_DIR}`);
  console.log('');
  console.log('Available endpoints:');
  console.log(`  GET    /health`);
  console.log(`  POST   /api/generate`);
  console.log(`  GET    /api/projects`);
  console.log(`  GET    /api/projects/:projectName`);
  console.log('=================================');
});
