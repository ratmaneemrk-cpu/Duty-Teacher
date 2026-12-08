import { useState } from 'react'
import { useAuth } from '../auth-context'
import { changeMyPassword, passwordProblem } from '../data'
import { errorMessage } from '../utils'

/**
 * เปลี่ยนรหัสผ่านของตัวเอง
 * forced: ยังใช้รหัสผ่านเริ่มต้น (เหมือนชื่อผู้ใช้งาน) ต้องตั้งรหัสใหม่ก่อนใช้งาน
 */
export default function ChangePassword({ forced = false, onDone }) {
  const { profile, isAdmin, logout } = useAuth()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setMessage('')
    const problem = passwordProblem(password)
    if (problem) return setError(problem)
    if (password.toLowerCase() === (profile.username ?? '').toLowerCase()) {
      return setError('รหัสผ่านต้องไม่เหมือนชื่อผู้ใช้งาน')
    }
    if (password !== confirm) return setError('รหัสผ่านทั้งสองช่องไม่ตรงกัน')
    setBusy(true)
    try {
      await changeMyPassword(profile.username, password, isAdmin)
      setPassword('')
      setConfirm('')
      setMessage('เปลี่ยนรหัสผ่านเรียบร้อยแล้ว ครั้งต่อไปเข้าระบบด้วยรหัสผ่านใหม่')
      onDone?.()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const form = (
    <form className="card narrow stack" onSubmit={submit}>
      <h1>{forced ? 'ตั้งรหัสผ่านใหม่' : 'เปลี่ยนรหัสผ่าน'}</h1>
      {forced && (
        <p>
          สวัสดี <strong>{profile.displayName}</strong> คุณยังใช้รหัสผ่านเริ่มต้นอยู่ ซึ่งคนอื่นเดาได้ง่าย
          กรุณาตั้งรหัสผ่านใหม่ก่อนใช้งาน
        </p>
      )}
      <p className="muted small">ชื่อผู้ใช้งาน: {profile.username}</p>
      <label className="field">
        <span>รหัสผ่านใหม่ (อย่างน้อย 4 ตัวอักษร)</span>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          required
        />
      </label>
      <label className="field">
        <span>ยืนยันรหัสผ่านใหม่</span>
        <input
          type="password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          required
        />
      </label>
      {error && <p className="error">{error}</p>}
      {message && <p className="highlight">{message}</p>}
      <div className="actions">
        {forced && (
          <button type="button" className="btn btn-light" onClick={logout} disabled={busy}>
            ออกจากระบบ
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy || !password || !confirm}>
          {busy ? 'กำลังบันทึก...' : 'บันทึกรหัสผ่านใหม่'}
        </button>
      </div>
    </form>
  )

  return forced ? <div className="center-screen">{form}</div> : form
}
