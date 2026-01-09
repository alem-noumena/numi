/**
 * NoumenaCloudManager - Handles Noumena Cloud deployment via CLI commands
 */

import { exec } from 'child_process';
import { promisify } from 'util';
import path from 'path';

const execAsync = promisify(exec);

export interface NoumenaDeployment {
  appId: string;
  projectName: string;
  nplUrl?: string;
  frontendUrl?: string;
  tenant: string;
  createdAt: Date;
  lastDeployedAt: Date;
}

export class NoumenaCloudManager {
  private deployments = new Map<string, NoumenaDeployment>();
  private tenant: string;
  private appId: string;

  constructor(tenant?: string, appId?: string) {
    this.tenant = tenant || process.env.NOUMENA_CLOUD_TENNANT || process.env.NOUMENA_CLOUD_TENANT || '';
    this.appId = appId || process.env.NOUMENA_CLOUD_APP_ID || '';

    if (!this.tenant) {
      throw new Error('NOUMENA_CLOUD_TENNANT is required');
    }
    if (!this.appId) {
      throw new Error('NOUMENA_CLOUD_APP_ID is required - Noumena Cloud does not allow creation of new apps');
    }

    console.log(`[NoumenaCloud] Initialized with tenant: ${this.tenant}, app: ${this.appId}`);
  }

  /**
   * Deploy NPL backend to Noumena Cloud using CLI
   */
  async deployNPL(projectName: string, apiPath: string): Promise<{ appId: string; url?: string }> {
    console.log('[NoumenaCloud] Deploying NPL backend...');
    console.log(`[NoumenaCloud] Using app ID: ${this.appId}`);
    console.log(`[NoumenaCloud] Using tenant: ${this.tenant}`);

    try {
      // Path to migration.yml
      const migrationPath = path.join(apiPath, 'src', 'main', 'migration.yml');

      // Build the CLI command
      const command = `npl cloud deploy npl --app ${this.appId} --tenant ${this.tenant} --migration ${migrationPath}`;

      console.log(`[NoumenaCloud] Executing: ${command}`);

      // Execute the command
      const { stdout, stderr } = await execAsync(command, {
        maxBuffer: 10 * 1024 * 1024, // 10MB buffer
      });

      if (stdout) {
        console.log('[NoumenaCloud] NPL deployment stdout:', stdout);
      }
      if (stderr) {
        console.error('[NoumenaCloud] NPL deployment stderr:', stderr);
      }

      // Construct URL
      const url = this.constructNPLUrl(this.appId);

      console.log('[NoumenaCloud] NPL backend deployed successfully');
      return { appId: this.appId, url };
    } catch (error) {
      console.error('[NoumenaCloud] NPL deployment failed:', error);
      throw new Error(`Failed to deploy NPL backend: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Deploy frontend to Noumena Cloud using CLI
   */
  async deployFrontend(projectName: string, frontendPath: string): Promise<{ url?: string }> {
    console.log('[NoumenaCloud] Deploying frontend...');
    console.log(`[NoumenaCloud] Using app ID: ${this.appId}`);
    console.log(`[NoumenaCloud] Using tenant: ${this.tenant}`);

    try {
      // Step 1: Create .env file with Noumena Cloud configuration
      // Note: vite.config.ts has envDir: '../' so .env must be in project root, not frontend/
      const projectRoot = path.dirname(frontendPath);
      const envPath = path.join(projectRoot, '.env');
      const apiUrl = `https://engine-${this.tenant}-${this.appId}.noumena.cloud`;
      const authUrl = `https://keycloak-${this.tenant}-${this.appId}.noumena.cloud`;
      const envContent = `VITE_NC_APPLICATION_NAME=${this.appId}
VITE_NC_TENANT_NAME=${this.tenant}
VITE_LOGIN_MODE=KEYCLOAK
VITE_DEPLOYMENT_TARGET=NOUMENA_CLOUD
VITE_NOUMENA_CLOUD_API_URL=${apiUrl}
VITE_NOUMENA_CLOUD_KEYCLOAK_AUTH_URL=${authUrl}
`;

      console.log('[NoumenaCloud] Creating .env file in project root...');
      const fs = await import('fs/promises');
      await fs.writeFile(envPath, envContent);
      console.log('[NoumenaCloud] .env file created');

      // Step 1.5: Patch tsconfig.json to add explicit types
      console.log('[NoumenaCloud] Patching tsconfig.json...');
      const tsconfigPath = path.join(frontendPath, 'tsconfig.json');
      try {
        const tsconfigContent = await fs.readFile(tsconfigPath, 'utf-8');
        // Strip comments from JSONC (tsconfig allows comments)
        const jsonWithoutComments = tsconfigContent
          .replace(/\/\*[\s\S]*?\*\//g, '') // Remove multi-line comments
          .replace(/\/\/.*$/gm, '');         // Remove single-line comments
        const tsconfig = JSON.parse(jsonWithoutComments);
        tsconfig.compilerOptions = tsconfig.compilerOptions || {};
        tsconfig.compilerOptions.types = ["react", "react-dom", "node", "event-source-polyfill"];
        await fs.writeFile(tsconfigPath, JSON.stringify(tsconfig, null, 4));
        console.log('[NoumenaCloud] tsconfig.json patched successfully');
      } catch (tsconfigError) {
        console.warn('[NoumenaCloud] Failed to patch tsconfig.json:', tsconfigError);
        // Continue anyway - build might still work
      }

      // Step 1.6: build open api client
      console.log('[NoumenaCloud] building openapi...');
      const apiCommand = `npl openapi`;

      console.log(`[NoumenaCloud] Executing: ${apiCommand} in ${projectRoot}`);
      try {
        const { stdout: apiStdout, stderr: apiStderr } = await execAsync(apiCommand, {
          cwd: projectRoot,
          maxBuffer: 10 * 1024 * 1024, // 10MB buffer
        });
        if (apiStdout) console.log('[NoumenaCloud] OpenAPI generation stdout:', apiStdout);
        if (apiStderr) console.warn('[NoumenaCloud] OpenAPI generation stderr:', apiStderr);
      } catch (apiError) {
        console.error('[NoumenaCloud] OpenAPI generation failed:', apiError);
        throw new Error(`Failed to generate OpenAPI specification: ${apiError instanceof Error ? apiError.message : 'Unknown error'}`);
      }

      
      // Step 2: Install dependencies
      console.log('[NoumenaCloud] Installing dependencies...');
      try {
        const { stdout: installStdout, stderr: installStderr } = await execAsync('npm install', {
          cwd: frontendPath,
          maxBuffer: 10 * 1024 * 1024, // 10MB buffer
        });
        if (installStdout) console.log('[NoumenaCloud] npm install stdout:', installStdout);
        if (installStderr) console.warn('[NoumenaCloud] npm install stderr:', installStderr);
        console.log('[NoumenaCloud] Dependencies installed successfully');
      } catch (installError) {
        console.error('[NoumenaCloud] npm install failed:', installError);
        throw new Error(`Failed to install dependencies: ${installError instanceof Error ? installError.message : 'Unknown error'}`);
      }

      // Step 3: Generate API clients
      console.log('[NoumenaCloud] Generating API clients...');
      try {
        const { stdout: genStdout, stderr: genStderr } = await execAsync('npm run generate-clients', {
          cwd: frontendPath,
          maxBuffer: 10 * 1024 * 1024, // 10MB buffer
        });
        if (genStdout) console.log('[NoumenaCloud] generate-clients stdout:', genStdout);
        if (genStderr) console.warn('[NoumenaCloud] generate-clients stderr:', genStderr);
        console.log('[NoumenaCloud] API clients generated successfully');
      } catch (genError) {
        console.error('[NoumenaCloud] generate-clients failed:', genError);
        throw new Error(`Failed to generate API clients: ${genError instanceof Error ? genError.message : 'Unknown error'}`);
      }

      // Step 4: Build frontend
      console.log('[NoumenaCloud] Building frontend bundle...');
      try {
        const { stdout: buildStdout, stderr: buildStderr } = await execAsync('npm run build', {
          cwd: frontendPath,
          maxBuffer: 10 * 1024 * 1024, // 10MB buffer
        });
        if (buildStdout) console.log('[NoumenaCloud] npm build stdout:', buildStdout);
        if (buildStderr) console.warn('[NoumenaCloud] npm build stderr:', buildStderr);
        console.log('[NoumenaCloud] Frontend bundle built successfully');
      } catch (buildError) {
        console.error('[NoumenaCloud] Frontend build failed:', buildError);
        throw new Error(`Failed to build frontend: ${buildError instanceof Error ? buildError.message : 'Unknown error'}`);
      }

      // Step 5: Deploy the built dist folder
      const distPath = path.join(frontendPath, 'dist');
      const deployCommand = `npl cloud deploy frontend --app ${this.appId} --tenant ${this.tenant} --frontend "${distPath}"`;

      console.log(`[NoumenaCloud] Executing: ${deployCommand}`);

      try {
        // Execute the deployment command
        const { stdout, stderr } = await execAsync(deployCommand, {
          maxBuffer: 10 * 1024 * 1024, // 10MB buffer
        });

        if (stdout) {
          console.log('[NoumenaCloud] Frontend deployment stdout:', stdout);
        }
        if (stderr) {
          console.error('[NoumenaCloud] Frontend deployment stderr:', stderr);
        }
      } catch (deployError) {
        console.error('[NoumenaCloud] Frontend cloud deployment failed:', deployError);
        throw new Error(`Failed to deploy frontend to Noumena Cloud: ${deployError instanceof Error ? deployError.message : 'Unknown error'}`);
      }

      // Construct URL
      const url = this.constructFrontendUrl(this.appId);

      console.log('[NoumenaCloud] Frontend deployed successfully');
      return { url };
    } catch (error) {
      console.error('[NoumenaCloud] Frontend deployment failed:', error);
      throw new Error(`Failed to deploy frontend: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Construct NPL API URL
   */
  private constructNPLUrl(appId: string): string {
    return `https://engine-${this.tenant}-${appId}.noumena.cloud/`;
  }

  /**
   * Construct frontend URL
   */
  private constructFrontendUrl(appId: string): string {
    return `https://${this.tenant}-${appId}.noumena.cloud/`;
  }

  /**
   * Get or create deployment metadata
   */
  getDeployment(projectName: string): NoumenaDeployment | undefined {
    return this.deployments.get(projectName);
  }

  /**
   * Store deployment metadata
   */
  setDeployment(deployment: NoumenaDeployment): void {
    this.deployments.set(deployment.projectName, deployment);
  }
}
