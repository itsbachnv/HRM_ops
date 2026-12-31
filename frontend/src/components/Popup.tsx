import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLockScroll } from 'antd-mobile/es/utils/use-lock-scroll'
import { Drawer, type DrawerProps } from 'antd'
import { Keep, useClosing } from '../app/motion'
import { useBackClose } from '../app/history'

type Props = { visible?: boolean; onMaskClick?: () => void; className?: string; bodyClassName?: string; bodyStyle?: CSSProperties; children: ReactNode }

/**
 * Khung trượt từ dưới lên. Thay Popup của antd-mobile vì bản đó không chạy hiệu ứng khi được gắn ở trạng thái đang mở.
 * Mở theo điều kiện thì bọc `<Keep>` để có hiệu ứng đóng.
 */
export function Popup({ visible = true, ...p }: Props) {
  return <Keep>{visible && <Layer {...p} />}</Keep>
}

function Layer({ onMaskClick, className = '', bodyClassName = '', bodyStyle, children }: Omit<Props, 'visible'>) {
  const out = useClosing()
  const body = useRef<HTMLDivElement>(null)
  // Đang đóng thì Enter hay phím Tab cũng không còn tác dụng, tránh lưu hai lần
  useEffect(() => { if (body.current) body.current.inert = out }, [out])
  useBackClose(!out && !!onMaskClick, () => onMaskClick?.())
  useLockScroll(body, out ? false : 'strict')
  return createPortal(
    // Sự kiện React đi xuyên portal: chặn lại để bấm trong khung không thành bấm vào dòng đang chứa nó
    <div className={`m-pop ${className}${out ? ' leaving' : ''}`} aria-hidden={out || undefined} onClick={(e) => e.stopPropagation()}>
      <div className="m-pop-mask" aria-hidden onClick={onMaskClick} />
      <div className={`m-pop-body ${bodyClassName}`} style={bodyStyle} ref={body}>{children}</div>
    </div>, document.body)
}

/** Form trượt từ phải (máy tính), mở theo điều kiện trong `<Keep>`. */
export function SideDrawer(p: Omit<DrawerProps, 'open'>) {
  const out = useClosing()
  useBackClose(!out, () => p.onClose?.({} as any))
  return <Drawer {...p} open={!out} rootClassName={out ? 'leaving' : undefined} />
}
