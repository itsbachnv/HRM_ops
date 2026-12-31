import { Modal as Base, type ModalProps } from 'antd'
import { useBackClose } from '../app/history'

/** Hộp thoại của antd, thêm: bấm quay lại thì đóng hộp thoại chứ không rời màn. Hộp bắt buộc đọc (`keyboard={false}`) thì đứng yên. */
export function Modal(p: ModalProps) {
  useBackClose(!!p.open, () => { if (p.keyboard !== false) p.onCancel?.({} as any) })
  return <Base {...p} />
}
