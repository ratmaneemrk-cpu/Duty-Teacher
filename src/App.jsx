import { useEffect, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth-context'
import Layout from './components/Layout'
import Login from './pages/Login'
import Pending from './pages/Pending'
import Dashboard from './pages/Dashboard'
import ReportForm from './pages/ReportForm'
import ReportDetail from './pages/ReportDetail'
import MyReports from './pages/MyReports'
import AllReports from './pages/AllReports'
import Schedule from './pages/Schedule'
import Personnel from './pages/Personnel'
import Summary from './pages/Summary'
import ChangePassword from './pages/ChangePassword'
import SchoolCalendar from './pages/SchoolCalendar'
import { usesDefaultPassword } from './data'

function AdminOnly({ children }) {
  const { isAdmin } = useAuth()
  return isAdmin ? children : <Navigate to="/" replace />
}

export default function App() {
  const { user, profile, loading, error } = useAuth()
  // ชื่อผู้ใช้งานที่ยังใช้รหัสผ่านเริ่มต้น ต้องตั้งรหัสใหม่ก่อนใช้งาน
  const [defaultPasswordOf, setDefaultPasswordOf] = useState(null)
  const username = profile?.username

  useEffect(() => {
    if (!username) return
    let active = true
    usesDefaultPassword(username)
      .then((yes) => active && setDefaultPasswordOf(yes ? username : null))
      // ตรวจไม่ได้ (เช่น อินเทอร์เน็ตหลุด) ให้ใช้งานต่อได้
      .catch(() => {})
    return () => {
      active = false
    }
  }, [username])

  if (loading) return <div className="center-screen">กำลังโหลด...</div>
  if (!user) return <Login />
  if (error) return <div className="center-screen error">{error}</div>
  if (!profile || profile.role === 'pending') return <Pending />
  if (username && defaultPasswordOf === username) {
    return <ChangePassword forced onDone={() => setDefaultPasswordOf(null)} />
  }

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="reports/:id" element={<ReportDetail />} />
        <Route path="reports/:id/edit" element={<ReportForm />} />
        <Route path="my-reports" element={<MyReports />} />
        <Route path="schedule" element={<Schedule />} />
        <Route path="personnel" element={<Personnel />} />
        <Route path="change-password" element={<ChangePassword />} />
        <Route path="admin/reports" element={<AdminOnly><AllReports /></AdminOnly>} />
        <Route path="admin/summary" element={<AdminOnly><Summary /></AdminOnly>} />
        <Route path="admin/calendar" element={<AdminOnly><SchoolCalendar /></AdminOnly>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
