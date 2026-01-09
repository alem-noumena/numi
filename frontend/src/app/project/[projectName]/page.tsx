'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import ProjectView, { LogEntry } from '../../components/ProjectView';
import { Loader2 } from 'lucide-react';

interface ProjectData {
  projectName: string;
  prompts?: { text: string; timestamp: string }[];
  logs?: LogEntry[];
  previewUrl?: string;
  nplUrl?: string;
  frontendUrl?: string;
  status?: 'generating' | 'completed' | 'failed';
}

export default function ProjectPage() {
  const params = useParams();
  const projectName = params.projectName as string;

  const [projectData, setProjectData] = useState<ProjectData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchProject = async () => {
      try {
        const response = await fetch(`http://localhost:3000/api/projects/${projectName}`);
        if (!response.ok) {
          if (response.status === 404) {
            setError('Project not found');
          } else {
            setError('Failed to load project');
          }
          return;
        }
        const data = await response.json();
        setProjectData(data);
      } catch (err) {
        console.error('Error fetching project:', err);
        setError('Error connecting to backend');
      } finally {
        setLoading(false);
      }
    };

    if (projectName) {
      fetchProject();
    }
  }, [projectName]);

  if (loading) {
    return (
      <main className="fixed inset-0 bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-12 h-12 animate-spin text-blue-600 mx-auto mb-4" />
          <p className="text-gray-600">Loading project...</p>
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <main className="fixed inset-0 bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <span className="text-2xl">!</span>
          </div>
          <h1 className="text-xl font-semibold text-gray-900 mb-2">{error}</h1>
          <p className="text-gray-500 mb-4">Project: {projectName}</p>
          <a
            href="/"
            className="inline-block px-6 py-3 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-colors"
          >
            Create New Project
          </a>
        </div>
      </main>
    );
  }

  if (!projectData) {
    return null;
  }

  // Get the initial prompt from the first prompt in the array
  const initialPrompt = projectData.prompts?.[0]?.text || 'Project';
  
  // Use logs from project.json or create a default
  const initialLogs: LogEntry[] = projectData.logs || [
    {
      type: 'system',
      message: 'Project loaded from saved state',
      timestamp: new Date().toISOString(),
    },
  ];

  return (
    <ProjectView
      projectName={projectName}
      initialPrompt={initialPrompt}
      initialLogs={initialLogs}
      initialPreviewUrl={projectData.previewUrl}
      initialNplUrl={projectData.nplUrl}
      initialFrontendUrl={projectData.frontendUrl}
      initialStatus={projectData.status || 'generating'}
    />
  );
}

