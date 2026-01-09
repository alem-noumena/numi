'use client';

import { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Send, Loader2 } from 'lucide-react';
import ProjectView, { LogEntry } from './components/ProjectView';

export default function Home() {
  const router = useRouter();
  const [prompt, setPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [showSplitView, setShowSplitView] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [nplUrl, setNplUrl] = useState<string | null>(null);
  const [frontendUrl, setFrontendUrl] = useState<string | null>(null);
  const [initialPromptText, setInitialPromptText] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleSubmit = async () => {
    if (!prompt.trim() || isGenerating) return;

    setIsGenerating(true);
    setShowSplitView(true);
    setPreviewUrl(null);
    setProjectName('');
    setNplUrl(null);
    setFrontendUrl(null);
    setInitialPromptText(prompt);
    setLogs([{ type: 'system', message: 'Initializing Claude agent...', timestamp: new Date().toISOString() }]);

    try {
      const response = await fetch('http://localhost:3000/api/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prompt }),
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

              // Handle project_started event - redirect immediately
              if (event.type === 'project_started') {
                router.push(`/project/${event.projectName}`);
                return; // Stop processing SSE on this page
              }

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
                    message: 'Project generation complete!',
                    timestamp: new Date().toISOString()
                  }]);
                  if (data.previewUrl) {
                    setPreviewUrl(data.previewUrl);
                  }
                  if (data.projectName) {
                    setProjectName(data.projectName);
                    // Navigate to project page after successful generation
                    // Use replace to prevent going back to the generating state
                    router.replace(`/project/${data.projectName}`);
                  }
                  if (data.nplUrl) {
                    setNplUrl(data.nplUrl);
                  }
                  if (data.frontendUrl) {
                    setFrontendUrl(data.frontendUrl);
                  }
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

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
    }
  }, [prompt]);

  // Render split view during generation
  if (showSplitView) {
    return (
      <ProjectView
        projectName={projectName || 'generating...'}
        initialPrompt={initialPromptText}
        initialLogs={logs}
        initialPreviewUrl={previewUrl}
        initialNplUrl={nplUrl}
        initialFrontendUrl={frontendUrl}
      />
    );
  }

  // Initial landing view
  return (
    <main className="fixed inset-0 grid place-items-center bg-[#fcfcfc] overflow-hidden">
      {/* Soft Animated Gradient Background */}
      <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
        <div className="absolute top-[-20%] left-[-10%] w-[70%] h-[70%] bg-blue-50/60 blur-[120px] rounded-full animate-pulse" />
        <div className="absolute bottom-[-20%] right-[-10%] w-[70%] h-[70%] bg-orange-50/60 blur-[120px] rounded-full animate-pulse [animation-delay:2s]" />
      </div>

      <div className="relative z-10 w-full max-w-3xl px-6 flex flex-col items-center gap-10">
        <div className="text-center animate-fade-in-up">
          <h1 className="text-4xl md:text-5xl font-semibold text-gray-900 tracking-tight mb-3">
            What can I help you build?
          </h1>
          <p className="text-gray-500 text-lg">
            Describe your project idea and watch it come to life.
          </p>
        </div>

        {/* The "Gorgeous" Input Box */}
        <div className="w-full bg-white rounded-[2.5rem] shadow-[0_32px_80px_-16px_rgba(0,0,0,0.1)] border border-gray-100 p-3 transition-all duration-500 hover:shadow-[0_48px_96px_-24px_rgba(0,0,0,0.15)] animate-fade-in-up [animation-delay:200ms]">
          <div className="bg-[#f9f9f9] rounded-[2rem] p-6 md:p-8 flex flex-col gap-6">
            <textarea
              ref={textareaRef}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Build a dashboard for a real estate app..."
              rows={1}
              className="w-full text-2xl md:text-3xl font-light tracking-tight text-gray-800 placeholder-gray-300 focus:outline-none bg-transparent resize-none overflow-hidden min-h-[160px] leading-relaxed"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
            />

            <div className="flex justify-between items-center px-1">
              <span className="text-[10px] uppercase tracking-[0.2em] text-gray-400 font-bold">
                {isGenerating ? 'Processing your request...' : 'Press Enter to generate'}
              </span>
              <button
                onClick={handleSubmit}
                disabled={!prompt.trim() || isGenerating}
                className="group relative flex items-center justify-center w-14 h-14 bg-gray-900 hover:bg-black disabled:opacity-20 disabled:cursor-not-allowed text-white rounded-[1.25rem] transition-all duration-500 shadow-xl active:scale-95 overflow-hidden"
              >
                {isGenerating ? (
                  <Loader2 className="w-7 h-7 animate-spin" />
                ) : (
                  <div className="flex items-center justify-center">
                    <Send className="w-6 h-6 transition-transform group-hover:-translate-y-1 group-hover:translate-x-1 duration-300" />
                  </div>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
