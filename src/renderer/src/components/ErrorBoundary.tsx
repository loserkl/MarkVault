import React from 'react'
import { AlertTriangle, RotateCcw, ShieldCheck } from 'lucide-react'
import { Button } from '../ui'
import { dismissBootSplash } from '../utils/bootSplash'

interface State {
  hasError: boolean
  errorMessage: string
}

interface ErrorBoundaryProps {
  children: React.ReactNode
  onError?: (detail: string) => void
}

/**
 * 渲染进程顶层 React 错误边界保护组件。
 * 作者：Xuesong Tang
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, State> {
  constructor(props: ErrorBoundaryProps) {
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
    this.props.onError?.(error.message)
    dismissBootSplash()
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children
    }
    return (
      <div className="h-full w-full flex items-center justify-center bg-sidebar p-6">
        <div className="max-w-md w-full p-6 rounded-xl bg-elevated border border-separator-strong shadow-modal space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-warning-soft text-warning flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="text-headline text-primary">界面遇到异常，笔记数据安全</h2>
              <p className="text-footnote text-secondary mt-0.5">
                错误已隔离，本地笔记未受影响
              </p>
            </div>
          </div>

          <div className="p-3 rounded-md bg-sidebar text-footnote font-mono text-danger break-all select-text">
            {this.state.errorMessage}
          </div>

          <div className="flex items-center gap-2 text-footnote text-success">
            <ShieldCheck className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <span>笔记与本地备份均安全保存</span>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
            >
              尝试继续
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => window.location.reload()}
            >
              重新加载
            </Button>
          </div>
        </div>
      </div>
    )
  }
}
