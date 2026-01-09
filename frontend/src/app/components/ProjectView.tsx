'use client';

import { useState, useRef, useEffect } from 'react';
import { Send, Loader2 } from 'lucide-react';

export interface LogEntry {
  type: 'claude' | 'tool' | 'system' | 'file' | 'success' | 'error';
  message: string;
  timestamp: string | Date;
  details?: string;
}

interface ProjectViewProps {
  projectName: string;
  initialPrompt: string;
  initialLogs: LogEntry[];
  initialPreviewUrl?: string | null;
  initialNplUrl?: string | null;
  initialFrontendUrl?: string | null;
  initialStatus?: 'generating' | 'completed' | 'failed';
}

export default function ProjectView({
  projectName,
  initialPrompt,
  initialLogs,
  initialPreviewUrl,
  initialNplUrl,
  initialFrontendUrl,
  initialStatus = 'completed',
}: ProjectViewProps) {
  const [isGenerating, setIsGenerating] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>(initialLogs);
  const [previewUrl, setPreviewUrl] = useState<string | null>(initialPreviewUrl || null);
  const [followUpPrompt, setFollowUpPrompt] = useState('');
  const [reloadCounter, setReloadCounter] = useState(0);
  const [nplUrl, setNplUrl] = useState<string | null>(initialNplUrl || null);
  const [frontendUrl, setFrontendUrl] = useState<string | null>(initialFrontendUrl || null);
  const [activeTab, setActiveTab] = useState<'preview' | 'swagger' | 'inspector'>('preview');
  const [status, setStatus] = useState<'generating' | 'completed' | 'failed'>(initialStatus);
  const followUpRef = useRef<HTMLTextAreaElement>(null);
  const logEndRef = useRef<HTMLDivElement>(null);

  // Poll for log updates while status is 'generating'
  useEffect(() => {
    if (status !== 'generating') return;

    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(`http://localhost:3000/api/projects/${projectName}`);
        if (!res.ok) return;
        
        const data = await res.json();
        
        // Update logs if we have new ones
        if (data.logs && data.logs.length > logs.length) {
          setLogs(data.logs);
        }
        
        // Update URLs if available
        if (data.previewUrl && !previewUrl) {
          setPreviewUrl(data.previewUrl);
        }
        if (data.nplUrl && !nplUrl) {
          setNplUrl(data.nplUrl);
        }
        if (data.frontendUrl && !frontendUrl) {
          setFrontendUrl(data.frontendUrl);
        }
        
        // Check if generation completed
        if (data.status === 'completed' || data.status === 'failed') {
          setStatus(data.status);
          // Force iframe reload on completion
          setReloadCounter(prev => prev + 1);
        }
      } catch (err) {
        console.error('Polling error:', err);
      }
    }, 1000); // Poll every second

    return () => clearInterval(pollInterval);
  }, [projectName, status, logs.length, previewUrl, nplUrl, frontendUrl]);

  // Helper functions to construct URLs from NPL backend URL
  // nplUrl format: https://engine-{tenant}-{appId}.noumena.cloud/
  const getSwaggerUrl = () => {
    if (!nplUrl) return null;
    // Just append swagger path to the engine URL
    const baseUrl = nplUrl.replace(/\/$/, ''); // Remove trailing slash
    return `${baseUrl}/swagger-ui/index.html`;
  };

  const getInspectorUrl = () => {
    if (!nplUrl) return null;
    // Replace 'engine-' with 'inspector-' in the URL
    return nplUrl.replace('engine-', 'inspector-');
  };

  const handleFollowUp = async () => {
    if (!followUpPrompt.trim() || isGenerating) return;

    setIsGenerating(true);
    // Add user message to logs for follow-up
    setLogs(prev => [...prev, {
      type: 'system',
      message: `User: ${followUpPrompt}`,
      timestamp: new Date().toISOString()
    }]);
    const currentPrompt = followUpPrompt;
    setFollowUpPrompt('');

    try {
      const response = await fetch('http://localhost:3000/api/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt: currentPrompt,
          projectName: projectName
        }),
      });

      if (!response.body) throw new Error('No response body');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const event = JSON.parse(line.substring(6));

              if (event.type === 'progress') {
                const message = event.data;
                if (message.type === 'assistant') {
                  const content = message.message?.content;
                  if (content) {
                    for (const block of content) {
                      if (block.type === 'text') {
                        setLogs(prev => [...prev, {
                          type: 'claude',
                          message: block.text,
                          timestamp: new Date().toISOString()
                        }]);
                      } else if (block.type === 'tool_use') {
                        const toolName = block.name;
                        let toolMessage = '';
                        let details = '';

                        if (toolName === 'Write') {
                          const filePath = block.input?.file_path;
                          toolMessage = `Creating file: ${filePath?.split(/[\\/]/).pop() || 'file'}`;
                          details = filePath;
                        } else if (toolName === 'Edit') {
                          const filePath = block.input?.file_path;
                          toolMessage = `Editing file: ${filePath?.split(/[\\/]/).pop() || 'file'}`;
                          details = filePath;
                        } else if (toolName === 'Read') {
                          const filePath = block.input?.file_path;
                          toolMessage = `Reading: ${filePath?.split(/[\\/]/).pop() || 'file'}`;
                          details = filePath;
                        } else if (toolName === 'Bash') {
                          toolMessage = `Running command`;
                          details = block.input?.command || '';
                        } else {
                          toolMessage = `Using ${toolName}`;
                        }

                        setLogs(prev => [...prev, {
                          type: toolName === 'Write' ? 'file' : 'tool',
                          message: toolMessage,
                          timestamp: new Date().toISOString(),
                          details
                        }]);
                      }
                    }
                  }
                } else if (message.type === 'system') {
                  const msg = message.message || '';
                  if (msg) {
                    setLogs(prev => [...prev, {
                      type: 'system',
                      message: msg,
                      timestamp: new Date().toISOString()
                    }]);
                    if (msg.includes('Preview URL:')) {
                      const urlMatch = msg.match(/https?:\/\/[^\s]+/);
                      if (urlMatch) {
                        setPreviewUrl(urlMatch[0]);
                      }
                    }
                  }
                }
              } else if (event.type === 'result') {
                const data = event.data;
                if (data.success) {
                  setLogs(prev => [...prev, {
                    type: 'success',
                    message: 'Changes applied!',
                    timestamp: new Date().toISOString()
                  }]);
                  if (data.previewUrl) {
                    setPreviewUrl(data.previewUrl);
                  }
                  if (data.nplUrl) {
                    setNplUrl(data.nplUrl);
                  }
                  if (data.frontendUrl) {
                    setFrontendUrl(data.frontendUrl);
                  }
                  // Force iframe reload
                  setReloadCounter(prev => prev + 1);
                } else {
                  setLogs(prev => [...prev, {
                    type: 'error',
                    message: data.error || 'Something went wrong',
                    timestamp: new Date().toISOString()
                  }]);
                }
              } else if (event.type === 'error') {
                setLogs(prev => [...prev, {
                  type: 'error',
                  message: event.error,
                  timestamp: new Date().toISOString()
                }]);
              }
            } catch (e) {
              console.error('Error parsing SSE event:', e);
            }
          }
        }
      }
    } catch (error) {
      setLogs(prev => [...prev, {
        type: 'error',
        message: 'Error connecting to the backend. Is it running?',
        timestamp: new Date().toISOString()
      }]);
    } finally {
      setIsGenerating(false);
    }
  };

  // Auto-scroll logs
  useEffect(() => {
    if (logEndRef.current) {
      logEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs]);

  return (
    <main className="fixed inset-0 bg-gray-50 flex">
      {/* Left Panel - Chat/Trajectory */}
      <div className="w-[30%] border-r border-gray-200 flex flex-col bg-white">
        {/* Header */}
        <div className="p-6 border-b border-gray-100">
          <h2 className="text-xl font-semibold text-gray-900">Agent Activity</h2>
          <p className="text-sm text-gray-500 mt-1">{initialPrompt}</p>
        </div>

        {/* Logs */}
        <div className="flex-1 overflow-y-auto p-6 space-y-3">
          {logs.map((log, i) => (
            <div key={i} className={`flex gap-3 items-start animate-in fade-in slide-in-from-left-2 duration-300`}>
              {/* Icon */}
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
                log.type === 'claude' ? 'bg-blue-100 text-blue-600' :
                log.type === 'file' ? 'bg-green-100 text-green-600' :
                log.type === 'tool' ? 'bg-orange-100 text-orange-600' :
                log.type === 'system' ? 'bg-gray-100 text-gray-600' :
                log.type === 'success' ? 'bg-green-100 text-green-600' :
                'bg-red-100 text-red-600'
              }`}>
                {log.type === 'claude' ? '🤖' :
                 log.type === 'file' ? '📄' :
                 log.type === 'tool' ? '🔧' :
                 log.type === 'system' ? '⚙️' :
                 log.type === 'success' ? '✓' : '!'}
              </div>

              {/* Content */}
              <div className="flex-1 min-w-0">
                <p className={`text-sm font-medium ${
                  log.type === 'claude' ? 'text-blue-900' :
                  log.type === 'file' ? 'text-green-900' :
                  log.type === 'tool' ? 'text-orange-900' :
                  log.type === 'system' ? 'text-gray-900' :
                  log.type === 'success' ? 'text-green-900' :
                  'text-red-900'
                }`}>
                  {log.message}
                </p>
                {log.details && (
                  <p className="text-xs text-gray-500 mt-1 font-mono truncate">{log.details}</p>
                )}
              </div>
            </div>
          ))}
          <div ref={logEndRef} />
        </div>

        {/* Chat Input Footer */}
        <div className="p-4 border-t border-gray-100 bg-white">
          {(isGenerating || status === 'generating') ? (
            <div className="flex items-center gap-3 py-2">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              <span className="text-sm text-gray-600">Working on it...</span>
            </div>
          ) : previewUrl ? (
            <div className="flex gap-2">
              <textarea
                ref={followUpRef}
                value={followUpPrompt}
                onChange={(e) => setFollowUpPrompt(e.target.value)}
                placeholder="Update the design, add features, fix bugs..."
                rows={1}
                className="flex-1 px-4 py-3 border border-gray-200 rounded-2xl text-sm resize-none focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 transition-all"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleFollowUp();
                  }
                }}
              />
              <button
                onClick={handleFollowUp}
                disabled={!followUpPrompt.trim()}
                className="px-5 py-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-30 disabled:cursor-not-allowed text-white rounded-2xl transition-all flex items-center gap-2 text-sm font-medium"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="text-sm text-gray-400 text-center py-2">
              Waiting for initial generation to complete...
            </div>
          )}
        </div>
      </div>

      {/* Right Panel - Preview */}
      <div className="w-[70%] bg-white flex flex-col">
        <div className="border-b border-gray-100">
          <div className="p-6 pb-0">
            <h2 className="text-xl font-semibold text-gray-900">Live Preview</h2>
            {previewUrl && (
              <div className="mt-2">
                <a href={previewUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 hover:underline">
                  {previewUrl}
                </a>
              </div>
            )}
          </div>

          {/* Tabs */}
          <div className="flex gap-1 px-6 pt-4">
            <button
              onClick={() => setActiveTab('preview')}
              className={`px-4 py-2 text-sm font-medium rounded-t-lg transition-colors ${
                activeTab === 'preview'
                  ? 'bg-white text-blue-600 border-t border-x border-gray-200'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-gray-50'
              }`}
            >
              Live Preview
            </button>
            <button
              onClick={() => setActiveTab('swagger')}
              disabled={!getSwaggerUrl()}
              className={`px-4 py-2 text-sm font-medium rounded-t-lg transition-colors ${
                activeTab === 'swagger'
                  ? 'bg-white text-blue-600 border-t border-x border-gray-200'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed'
              }`}
            >
              Swagger
            </button>
            <button
              onClick={() => setActiveTab('inspector')}
              disabled={!getInspectorUrl()}
              className={`px-4 py-2 text-sm font-medium rounded-t-lg transition-colors ${
                activeTab === 'inspector'
                  ? 'bg-white text-blue-600 border-t border-x border-gray-200'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed'
              }`}
            >
              Inspector
            </button>
          </div>
        </div>

        <div className="flex-1 relative">
          {activeTab === 'preview' && previewUrl ? (
            <iframe
              key={`${previewUrl}-${reloadCounter}`}
              src={previewUrl}
              className="absolute inset-0 w-full h-full border-0"
              title="Preview"
            />
          ) : activeTab === 'swagger' && getSwaggerUrl() ? (
            <iframe
              src={getSwaggerUrl()!}
              className="absolute inset-0 w-full h-full border-0"
              title="Swagger UI"
            />
          ) : activeTab === 'inspector' && getInspectorUrl() ? (
            <iframe
              src={getInspectorUrl()!}
              className="absolute inset-0 w-full h-full border-0"
              title="Inspector"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-gray-400">
              <div className="text-center">
                <p className="text-lg">
                  {activeTab === 'preview' ? 'Waiting for preview...' :
                   activeTab === 'swagger' ? 'Swagger UI will be available after deployment' :
                   'Inspector will be available after deployment'}
                </p>
                <p className="text-sm mt-2">
                  {activeTab === 'preview' ? 'Your app will appear here once ready' :
                   'Deploy to Noumena Cloud to access this feature'}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

