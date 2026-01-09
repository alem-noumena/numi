/**
 * Type definitions for the code generation backend
 */

export interface CodeGenerationRequest {
  prompt: string;
  language?: string;
  projectName?: string;
  features?: string[];
}

export interface CodeGenerationResponse {
  success: boolean;
  projectName: string;
  projectPath: string;
  filesCreated: string[];
  summary: string;
  cost?: number;
  duration?: number;
  previewUrl?: string;
  nplUrl?: string;
  frontendUrl?: string;
  error?: string;
}

export interface AgentOptions {
  outputDir: string;
  allowedTools?: string[];
  permissionMode?: string;
  maxTurns?: number;
}
