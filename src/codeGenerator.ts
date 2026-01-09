/**
 * Core code generation functionality using Claude Agent SDK
 */

import { query, ClaudeAgentOptions } from '@anthropic-ai/claude-agent-sdk';
import { AssistantMessage, TextBlock, ToolUseBlock, ResultMessage } from '@anthropic-ai/claude-agent-sdk';
import path from 'path';
import fs from 'fs/promises';
import { readFileSync } from 'fs';
import { CodeGenerationRequest, CodeGenerationResponse, AgentOptions } from './types.js';
import { NoumenaCloudManager } from './noumenaCloudManager.js';

// Log entry type for project.json
interface LogEntry {
  type: 'claude' | 'tool' | 'system' | 'file' | 'success' | 'error';
  message: string;
  timestamp: string;
  details?: string;
}

// Project metadata stored in project.json
interface ProjectMetadata {
  projectName: string;
  prompts: { text: string; timestamp: string }[];
  logs: LogEntry[];
  previewUrl?: string;
  nplUrl?: string;
  frontendUrl?: string;
  createdAt: string;
  updatedAt: string;
  status: 'generating' | 'completed' | 'failed';
}

export class CodeGenerator {
  private outputDir: string;
  private permissionMode: string;
  private maxTurns: number;
  private noumenaCloudManager?: NoumenaCloudManager;

  constructor(options: AgentOptions) {
    this.outputDir = options.outputDir;
    this.permissionMode = options.permissionMode || 'acceptEdits';
    this.maxTurns = options.maxTurns || 20;

    // Initialize Noumena Cloud Manager
    try {
      this.noumenaCloudManager = new NoumenaCloudManager(
        process.env.NOUMENA_CLOUD_TENNANT,
        process.env.NOUMENA_CLOUD_APP_ID
      );
      console.log('[CodeGenerator] Noumena Cloud integration enabled');
    } catch (error) {
      console.error('[CodeGenerator] Failed to initialize Noumena Cloud:', error);
      // Don't throw - cloud deployment is optional
    }
  }

  /**
   * Generate code based on a prompt using Claude Agent SDK
   */
  async generateCode(
    request: CodeGenerationRequest,
    onProgress?: (event: any) => void
  ): Promise<CodeGenerationResponse> {
    const projectName = request.projectName || this.generateProjectName();
    const projectPath = path.join(this.outputDir, projectName);
    const projectJsonPath = path.join(projectPath, 'project.json');
    const isFollowUp = !!request.projectName;

    // Emit project_started event immediately so frontend can redirect
    if (onProgress) {
      onProgress({
        type: 'project_started',
        projectName,
        isFollowUp,
      });
    }

    // Load existing project metadata or create new
    let projectMeta: ProjectMetadata;
    if (isFollowUp) {
      try {
        const existingContent = await fs.readFile(projectJsonPath, 'utf-8');
        projectMeta = JSON.parse(existingContent);
        // Add new prompt to the prompts array
        projectMeta.prompts.push({
          text: request.prompt,
          timestamp: new Date().toISOString(),
        });
        // Add user message to logs
        projectMeta.logs.push({
          type: 'system',
          message: `User: ${request.prompt}`,
          timestamp: new Date().toISOString(),
        });
        projectMeta.status = 'generating';
        projectMeta.updatedAt = new Date().toISOString();
      } catch {
        // No existing project.json, create new
        projectMeta = this.createNewProjectMetadata(projectName, request.prompt);
      }
    } else {
      projectMeta = this.createNewProjectMetadata(projectName, request.prompt);
    }

    // Helper to add log and emit progress
    const addLog = (log: LogEntry) => {
      projectMeta.logs.push(log);
      if (onProgress) {
        onProgress({
          type: log.type === 'claude' ? 'assistant' : log.type,
          message: log.message,
        });
      }
    };

    // Save project.json incrementally (debounced)
    let saveTimeout: NodeJS.Timeout | null = null;
    const saveIncremental = () => {
      if (saveTimeout) clearTimeout(saveTimeout);
      saveTimeout = setTimeout(async () => {
        try {
          projectMeta.updatedAt = new Date().toISOString();
          await this.saveProjectMetadata(projectJsonPath, projectMeta);
        } catch (err) {
          console.error('[CodeGenerator] Incremental save failed:', err);
        }
      }, 500); // Debounce by 500ms
    };

    // Save immediately on start so project page can see it
    try {
      await fs.mkdir(projectPath, { recursive: true });
      await this.saveProjectMetadata(projectJsonPath, projectMeta);
    } catch (err) {
      console.error('[CodeGenerator] Initial project.json save failed:', err);
    }

    try {
      // Initialize NPL project structure if this is a new project
      if (!isFollowUp) {
        console.log('[CodeGenerator] Initializing NPL project structure...');
        projectMeta.logs.push({
          type: 'system',
          message: 'Initializing NPL project structure...',
          timestamp: new Date().toISOString(),
        });
        if (onProgress) {
          onProgress({
            type: 'system',
            message: 'Initializing NPL project structure...',
          });
        }

        try {
          // Remove directory if it exists to allow clean init
          try {
            await fs.rm(projectPath, { recursive: true, force: true });
          } catch (err) {
            // Ignore if directory doesn't exist
          }

          await this.initializeNPLProject(projectPath, projectName);

          projectMeta.logs.push({
            type: 'system',
            message: 'NPL project initialized successfully',
            timestamp: new Date().toISOString(),
          });
          if (onProgress) {
            onProgress({
              type: 'system',
              message: 'NPL project initialized successfully',
            });
          }
        } catch (error) {
          console.error('[CodeGenerator] Failed to initialize NPL project:', error);
          // Create directory anyway so generation can continue
          await fs.mkdir(projectPath, { recursive: true });
          projectMeta.logs.push({
            type: 'system',
            message: 'Warning: NPL initialization failed, continuing anyway...',
            timestamp: new Date().toISOString(),
          });
          if (onProgress) {
            onProgress({
              type: 'system',
              message: `Warning: NPL initialization failed, continuing anyway...`,
            });
          }
        }
      } else {
        // Ensure directory exists for follow-up prompts
        await fs.mkdir(projectPath, { recursive: true });
      }

      // Build the prompt
      const prompt = this.buildPrompt(request);

      // Configure Claude Agent
      const agentOptions: ClaudeAgentOptions = {
        allowedTools: ['Write', 'Read', 'Edit', 'Bash', 'Glob'],
        permissionMode: this.permissionMode as any,
        cwd: projectPath,
        maxTurns: this.maxTurns,
        systemPrompt: this.getSystemPrompt(request.language),
      };

      // Track generation progress
      let filesCreated: string[] = [];
      let summary = '';
      let cost = 0;
      let duration = 0;

      console.log('Starting query with options:', JSON.stringify(agentOptions, null, 2));

      // Execute the agent (generates files locally)
      for await (const message of query({ prompt, options: agentOptions })) {
        console.log('Received message type:', message.type);

        // Emit progress if callback provided
        if (onProgress) {
          onProgress(message);
        }

        if (message.type === 'assistant') {
          const assistantMsg = message as any;

          // Extract text responses from the API message
          if (assistantMsg.message?.content) {
            for (const block of assistantMsg.message.content) {
              if (block.type === 'text') {
                summary += block.text + '\n';
                // Log Claude's text response
                projectMeta.logs.push({
                  type: 'claude',
                  message: block.text,
                  timestamp: new Date().toISOString(),
                });
              } else if (block.type === 'tool_use') {
                // Track file creation
                if (block.name === 'Write') {
                  const filePath = block.input?.file_path as string;
                  if (filePath) {
                    // Get relative path, ensuring it's within the project
                    const relativePath = path.relative(projectPath, filePath);
                    // Only track files that are actually in the project directory
                    if (!relativePath.startsWith('..')) {
                      filesCreated.push(relativePath);
                      // Log file creation
                      projectMeta.logs.push({
                        type: 'file',
                        message: `Creating file: ${relativePath}`,
                        details: relativePath,
                        timestamp: new Date().toISOString(),
                      });
                    }
                  }
                } else {
                  // Log other tool uses
                  projectMeta.logs.push({
                    type: 'tool',
                    message: `Using tool: ${block.name}`,
                    timestamp: new Date().toISOString(),
                  });
                }
              }
            }
            // Save logs incrementally for polling
            saveIncremental();
          }
        } else if (message.type === 'result') {
          const resultMsg = message as any;

          // Check for errors
          if (resultMsg.is_error) {
            projectMeta.logs.push({
              type: 'error',
              message: resultMsg.result || 'Unknown error occurred',
              timestamp: new Date().toISOString(),
            });
            projectMeta.status = 'failed';
            projectMeta.updatedAt = new Date().toISOString();
            await this.saveProjectMetadata(projectJsonPath, projectMeta);

            return {
              success: false,
              projectName,
              projectPath,
              filesCreated,
              summary,
              error: resultMsg.result || 'Unknown error occurred',
            };
          }

          // Capture metrics
          cost = resultMsg.total_cost_usd || 0;
          duration = resultMsg.duration_ms || 0;
        }
      }

      // Deploy to Noumena Cloud if this is a new project (not a follow-up)
      let previewUrl: string | undefined;
      let nplUrl: string | undefined;
      let frontendUrl: string | undefined;

      if (!isFollowUp && this.noumenaCloudManager) {
        try {
          console.log('[CodeGenerator] Starting Noumena Cloud deployment...');

          const deploymentLog = (msg: string) => {
            projectMeta.logs.push({
              type: 'system',
              message: msg,
              timestamp: new Date().toISOString(),
            });
            if (onProgress) {
              onProgress({ type: 'system', message: msg });
            }
            saveIncremental();
          };

          deploymentLog('Starting Noumena Cloud deployment...');

          // Deploy NPL backend
          const apiPath = path.join(projectPath, 'api');

          deploymentLog('Deploying NPL backend to Noumena Cloud...');

          const nplDeployment = await this.noumenaCloudManager.deployNPL(projectName, apiPath);
          nplUrl = nplDeployment.url;

          deploymentLog(`NPL backend deployed: ${nplUrl}`);

          // Deploy frontend
          const frontendPath = path.join(projectPath, 'frontend');

          deploymentLog('Configuring frontend for production...');
          deploymentLog('Building frontend (this may take a minute)...');

          const frontendDeployment = await this.noumenaCloudManager.deployFrontend(projectName, frontendPath);

          deploymentLog('Uploading frontend to Noumena Cloud...');
          frontendUrl = frontendDeployment.url;

          // Use the production frontend URL as the preview URL
          previewUrl = frontendUrl;

          const deploySuccessMsg = `🚀 Deployed to Noumena Cloud!\nBackend: ${nplUrl}\nFrontend: ${frontendUrl}`;
          projectMeta.logs.push({
            type: 'success',
            message: deploySuccessMsg,
            timestamp: new Date().toISOString(),
          });
          if (onProgress) {
            onProgress({ type: 'success', message: deploySuccessMsg });
          }

          // Store deployment metadata
          this.noumenaCloudManager.setDeployment({
            appId: nplDeployment.appId,
            projectName,
            nplUrl,
            frontendUrl,
            tenant: process.env.NOUMENA_CLOUD_TENNANT || '',
            createdAt: new Date(),
            lastDeployedAt: new Date(),
          });

          console.log('[CodeGenerator] Noumena Cloud deployment complete');
        } catch (error) {
          console.error('[CodeGenerator] Noumena Cloud deployment failed:', error);
          if (onProgress) {
            onProgress({
              type: 'error',
              message: `Noumena Cloud deployment failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
            });
          }
          projectMeta.logs.push({
            type: 'error',
            message: `Noumena Cloud deployment failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
            timestamp: new Date().toISOString(),
          });
          // Don't fail the entire generation if cloud deployment fails
        }
      }

      // Add success log
      projectMeta.logs.push({
        type: 'success',
        message: isFollowUp ? 'Changes applied!' : 'Project generation complete!',
        timestamp: new Date().toISOString(),
      });

      // Update project metadata with URLs and status
      projectMeta.previewUrl = previewUrl || projectMeta.previewUrl;
      projectMeta.nplUrl = nplUrl || projectMeta.nplUrl;
      projectMeta.frontendUrl = frontendUrl || projectMeta.frontendUrl;
      projectMeta.status = 'completed';
      projectMeta.updatedAt = new Date().toISOString();

      // Clear debounce timeout and save final project.json
      if (saveTimeout) clearTimeout(saveTimeout);
      await this.saveProjectMetadata(projectJsonPath, projectMeta);

      return {
        success: true,
        projectName,
        projectPath,
        filesCreated,
        summary: summary.trim(),
        cost,
        duration,
        previewUrl: projectMeta.previewUrl,
        nplUrl: projectMeta.nplUrl,
        frontendUrl: projectMeta.frontendUrl,
      };
    } catch (error) {
      console.error('Code generation error:', error);
      console.error('Error stack:', error instanceof Error ? error.stack : 'No stack trace');

      // Clear debounce timeout
      if (saveTimeout) clearTimeout(saveTimeout);

      // Update project metadata with error status
      projectMeta.logs.push({
        type: 'error',
        message: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      });
      projectMeta.status = 'failed';
      projectMeta.updatedAt = new Date().toISOString();

      // Try to save project.json even on error
      try {
        await this.saveProjectMetadata(projectJsonPath, projectMeta);
      } catch (saveError) {
        console.error('[CodeGenerator] Failed to save project.json on error:', saveError);
      }

      return {
        success: false,
        projectName,
        projectPath,
        filesCreated: [],
        summary: '',
        error: error instanceof Error ? `${error.message}\nStack: ${error.stack}` : 'Unknown error',
      };
    }
  }

  /**
   * Create new project metadata object
   */
  private createNewProjectMetadata(projectName: string, prompt: string): ProjectMetadata {
    const now = new Date().toISOString();
    return {
      projectName,
      prompts: [{ text: prompt, timestamp: now }],
      logs: [
        {
          type: 'system',
          message: 'Initializing Claude agent...',
          timestamp: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
      status: 'generating',
    };
  }

  /**
   * Save project metadata to project.json
   */
  private async saveProjectMetadata(filePath: string, metadata: ProjectMetadata): Promise<void> {
    try {
      await fs.writeFile(filePath, JSON.stringify(metadata, null, 2));
      console.log(`[CodeGenerator] Saved project.json to ${filePath}`);
    } catch (error) {
      console.error('[CodeGenerator] Failed to save project.json:', error);
      throw error;
    }
  }

  /**
   * Build the prompt for code generation
   */
  private buildPrompt(request: CodeGenerationRequest): string {
    const { prompt, language, features } = request;

    let fullPrompt = `Generate a complete ${language || 'web'} project based on the following specification:\n\n`;
    fullPrompt += `${prompt}\n\n`;

    if (features && features.length > 0) {
      fullPrompt += 'Required features:\n';
      features.forEach(feature => {
        fullPrompt += `- ${feature}\n`;
      });
      fullPrompt += '\n';
    }

    fullPrompt += `IMPORTANT: Create all files in the CURRENT WORKING DIRECTORY. Do not use /tmp or any other directory. Use relative paths or the current directory.

Please create all necessary files including:
1. Source code files with proper structure
2. Configuration files (package.json, tsconfig.json, etc.)
3. README.md with setup and usage instructions
4. Any additional files needed for the project

Ensure the code is:
- Production-ready with proper error handling
- Well-documented with clear comments
- Following best practices for ${language || 'web development'}
- Organized in a professional directory structure

Remember: All files must be created in the current working directory, NOT in /tmp or any absolute path.`;

    return fullPrompt;
  }

  /**
   * Get system prompt for the agent based on language
   */
  private getSystemPrompt(language?: string): string {
    const lang = language || 'web';

    // Read NPL instructions
    const nplInstructions = this.readNPLInstructions();

    return `You are an expert ${lang} developer and software architect specializing in Noumena Protocol Language (NPL).

${nplInstructions}

IMPORTANT PROJECT STRUCTURE:
- The project has already been initialized with: npl init --template-url https://github.com/NoumenaDigital/npl-init/archive/refs/heads/frontend.zip
- Work within the existing project structure:
  - api/ folder: Contains NPL backend code (.npl files)
  - frontend/ folder: Contains React/TypeScript frontend code
- Follow the NPL development guidelines above for backend code
- Follow the NPL frontend generation guidelines for frontend code
- Build the NPL backend using commands in the api/ folder
- Build the frontend using npm commands in the frontend/ folder

Generate clean, production-ready code with:
- Proper NPL syntax and best practices
- React TypeScript frontend following NPL frontend guidelines
- Comprehensive error handling
- Clear documentation and comments
- Type safety throughout
- Security considerations

When generating TypeScript frontend projects:
  - Always include @types/ packages for common transitive dependencies in devDependencies
  - For NPL frontends, add these to package.json devDependencies:
    "@types/body-parser": "^1.19.5"
    "@types/http-errors": "^2.0.4"
    "@types/qs": "^6.9.15"
    "@types/range-parser": "^1.2.7"
    "@types/send": "^0.17.4"
  - This prevents TypeScript build failures when dependencies reference these types
  
Always create complete, working projects that can be run immediately after generation.`;
  }

  /**
   * Read NPL instructions from file
   */
  private readNPLInstructions(): string {
    try {
      const nplPath = path.join(process.cwd(), 'npl-ai-instructions.txt');
      return readFileSync(nplPath, 'utf-8');
    } catch (error) {
      console.error('[CodeGenerator] Failed to read NPL instructions:', error);
      return '// NPL instructions not available';
    }
  }

  /**
   * Initialize NPL project structure using npl init
   */
  private async initializeNPLProject(projectPath: string, projectName: string): Promise<void> {
    const { exec } = await import('child_process');
    const { promisify } = await import('util');
    const execPromise = promisify(exec);

    const initCommand = `npl init --template-url https://github.com/NoumenaDigital/npl-init/archive/refs/heads/frontend.zip --project-dir "${projectName}"`;

    console.log(`[CodeGenerator] Running: ${initCommand} in ${path.dirname(projectPath)}`);

    try {
      const { stdout, stderr } = await execPromise(initCommand, {
        cwd: path.dirname(projectPath),
        timeout: 60000, // 60 second timeout
      });

      if (stdout) console.log('[CodeGenerator] NPL init stdout:', stdout);
      if (stderr) console.error('[CodeGenerator] NPL init stderr:', stderr);

      console.log('[CodeGenerator] NPL project structure initialized');
    } catch (error: any) {
      console.error('[CodeGenerator] NPL init command failed:', error);
      throw new Error(`Failed to initialize NPL project: ${error.message}`);
    }
  }

  /**
   * Generate a unique project name
   */
  private generateProjectName(): string {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
    return `project_${timestamp}`;
  }
}
