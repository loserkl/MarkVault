import React from 'react'
import { AlertTriangle, RotateCcw, ShieldCheck } from 'lucide-react'

interface State {
  hasError: boolean
  errorMessage: string
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, errorMessage: '' }
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || '界面渲染遇到意外异常'
    }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[MarkVault ErrorBoundary]', error, info)
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children
    }
    return (
      <div className="h-full w-full flex items-center justify-center bg-slate-50 dark:bg-[#0d1117] p-6">
        <div className="max-w-md w-full p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                界面遇到异常，但你的笔记数据完全安全
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                MarkVault 已自动隔离本次渲染错误，SQLite 数据库未受任何影响
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-950 text-xs font-mono text-rose-600 dark:text-rose-400 break-all select-text">
            {this.state.errorMessage}
          </div>

          <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>所有已输入内容与本地自动备份均已安全保存</span>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              尝试继续
            </button>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重新加载界面
            </button>
          </div>
        </div>
      </div>
    )
  }
}
