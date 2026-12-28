import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button, Result } from 'antd'

/** Lỗi khi dựng giao diện thì báo rõ kèm nút tải lại, không để trắng trang. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Lỗi giao diện', error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <Result
        status="error"
        title="Màn hình gặp lỗi"
        subTitle={`Có thể ứng dụng vừa cập nhật. Hãy tải lại bản mới; nếu vẫn lỗi, gửi quản trị nội dung: ${this.state.error.message}`}
        extra={<Button type="primary" onClick={() => (window as any).__hrmReset()}>Tải lại bản mới</Button>}
      />
    )
  }
}
