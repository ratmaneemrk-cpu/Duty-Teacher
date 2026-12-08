import { useEffect, useState } from 'react'
import { todayStr } from './utils'

/** วันที่วันนี้ (YYYY-MM-DD) ที่อัปเดตเองเมื่อข้ามเที่ยงคืน หรือเมื่อกลับมาเปิดหน้าเว็บที่เปิดค้างไว้ */
export function useToday() {
  const [today, setToday] = useState(todayStr)
  useEffect(() => {
    const check = () => setToday(todayStr())
    const timer = setInterval(check, 60 * 1000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [])
  return today
}
