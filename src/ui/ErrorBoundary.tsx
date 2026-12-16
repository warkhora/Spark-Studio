import { Component, type ErrorInfo, type ReactNode } from "react";
import { useMods } from "@/state/mods";
import { pauseForCrash } from "@/state/store";

/** A render crash must never take the session with it: the running agent is paused
    (resumable), state is flushed to localStorage, and the UI offers a reload. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Spark Studio UI error:", error, info.componentStack);
    pauseForCrash(`UI error: ${error.message}`);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="app-bg grid h-full place-items-center p-6">
        <div className="max-w-md rounded-2xl border border-line-strong bg-panel p-6 text-center">
          <div className="text-[15px] font-semibold">Something went wrong in the interface</div>
          <p className="mt-2 text-[13px] text-muted">
            Your sessions and files were saved, and any running task was paused — after reloading, open the session and click <span className="text-fg">Resume</span>.
          </p>
          <pre className="mt-4 max-h-32 overflow-auto rounded-lg border border-line bg-bg px-3 py-2 text-left font-mono text-[11.5px] text-faint whitespace-pre-wrap">
            {this.state.error.message}
          </pre>
          <div className="mt-5 flex justify-center gap-2">
            <button onClick={() => this.setState({ error: null })} className="h-8 rounded-lg border border-line-strong px-3.5 text-[13px] hover:bg-hover">
              Try again
            </button>
            {useMods.getState().mods.some((m) => m.enabled) && !useMods.getState().safeMode && (
              <button
                onClick={() => {
                  useMods.getState().setSafeMode(true);
                  window.setTimeout(() => location.reload(), 300);
                }}
                className="h-8 rounded-lg border border-line-strong px-3.5 text-[13px] hover:bg-hover"
              >
                Reload without mods
              </button>
            )}
            <button onClick={() => location.reload()} className="h-8 rounded-lg bg-fg px-3.5 text-[13px] font-medium text-bg hover:opacity-90">
              Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
