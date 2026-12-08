import { useEffect, useState } from 'react'
import { useAuth } from '../auth-context'
import { listMyReports, listSchedulesBetween, listSchoolCalendar } from '../data'
import { WEEKDAYS } from '../constants'
import { scheduleFor } from '../roster'
import { usePersonnel } from '../personnel-context'
import { errorMessage, formatThaiDate, parseDateStr, sameName, toDateStr } from '../utils'
import { useToday } from '../use-today'
import TodayDuty from '../components/TodayDuty'
import DailyStatus from '../components/DailyStatus'
import DutyCalendar from '../components/DutyCalendar'

// ยังไม่ได้ตั้งภาคเรียน: เตือนเวรที่ยังไม่บันทึกย้อนหลังกี่วัน
const LOOKBACK_DAYS = 30
// ตั้งภาคเรียนแล้ว: เตือนตั้งแต่วันเปิดภาคเรียน แต่ไม่เกินกี่วันย้อนหลัง
const MAX_LOOKBACK_DAYS = 200

/** วันแรกที่ตรวจเวรที่ยังไม่บันทึก: วันเปิดภาคเรียนปัจจุบัน (หรือภาคล่าสุดถ้าปิดภาคอยู่) */
function checkStart(today, terms) {
  const fallback = addDays(today, -LOOKBACK_DAYS)
  const term = [...terms].reverse().find((t) => t.start <= today)
  if (!term) return fallback
  const limit = addDays(today, -MAX_LOOKBACK_DAYS)
  return term.start > limit ? term.start : limit
}

function addDays(date, n) {
  const d = parseDateStr(date)
  d.setDate(d.getDate() + n)
  return toDateStr(d)
}

export default function Dashboard() {
  const { user, profile, isAdmin } = useAuth()
  const { roster } = usePersonnel()
  const today = useToday()
  const [schedules, setSchedules] = useState({})
  const [myReports, setMyReports] = useState(null)
  const [error, setError] = useState('')
  // วันที่กำลังบันทึกเวร (วันนี้ หรือวันย้อนหลังที่ลืมบันทึก)
  const [recordDate, setRecordDate] = useState(today)
  // เปิดฟอร์มเองในวันที่ไม่มีเวรตามตาราง (เวรแทน/สลับเวร/ย้อนหลัง)
  const [manual, setManual] = useState(false)
  // เพิ่มค่าเพื่อโหลดรายงานของฉันใหม่หลังบันทึก
  const [reload, setReload] = useState(0)
  // วันแรกที่ตรวจเวรที่ยังไม่บันทึก
  const [checkFrom, setCheckFrom] = useState(null)
  // แจ้งเตือนเวรที่ยังไม่บันทึกครั้งเดียวต่อการเข้าระบบ (ปิดเบราว์เซอร์แล้วเปิดใหม่จะเตือนอีก)
  const noticeKey = `missedNotice:${user.uid}`
  const [noticeDismissed, setNoticeDismissed] = useState(() => sessionStorage.getItem(noticeKey) === '1')
  // เปิดหน้าค้างไว้ข้ามวัน: ถ้ากำลังดูวันเดิมอยู่ เลื่อนไปวันใหม่
  const [shownToday, setShownToday] = useState(today)
  if (shownToday !== today) {
    setShownToday(today)
    if (recordDate === shownToday) {
      setRecordDate(today)
      setManual(false)
    }
  }

  useEffect(() => {
    const load = async () => {
      try {
        const { terms } = await listSchoolCalendar()
        const from = checkStart(today, terms)
        const [sch, mine] = await Promise.all([
          listSchedulesBetween(from, addDays(today, 14)),
          listMyReports(user.uid, profile.username),
        ])
        setCheckFrom(from)
        setSchedules(sch)
        setMyReports(mine)
      } catch (err) {
        setError(errorMessage(err))
      }
    }
    load()
  }, [today, user.uid, profile.username, reload])

  const isMe = (t) => sameName(t.name, profile.displayName)
  const onDutyOn = (date) => scheduleFor(date, schedules, roster).teachers.some(isMe)
  const reportOn = (date) => {
    const list = (myReports ?? []).filter((r) => r.date === date)
    return list.find((r) => r.shift === 'allday') ?? list[0]
  }

  const todaySchedule = scheduleFor(today, schedules, roster)
  const onDutyToday = onDutyOn(today)
  const myWeekdays = Object.entries(roster.weekly)
    .filter(([, names]) => names.some((n) => sameName(n, profile.displayName)))
    .map(([day]) => WEEKDAYS[day])
  // วันเวรตั้งแต่เปิดภาคเรียนถึงเมื่อวานที่ยังไม่ได้บันทึก (ใหม่สุดก่อน) — วันหยุด/ปิดภาคไม่มีเวรอยู่แล้ว
  const missed = []
  if (myReports && checkFrom) {
    for (let d = addDays(today, -1); d >= checkFrom; d = addDays(d, -1)) {
      if (onDutyOn(d) && !reportOn(d)) missed.push(d)
    }
  }
  const hasDuty = onDutyToday || myWeekdays.length > 0 || missed.length > 0
  // ผู้ดูแลที่ไม่มีเวร ไม่ต้องแสดงส่วนของครูเวร
  const showTeacherView = !isAdmin || hasDuty

  const recordReport = reportOn(recordDate)
  const showForm = myReports && (onDutyOn(recordDate) || recordReport || manual)
  const isBackdated = recordDate !== today

  const dismissNotice = () => {
    sessionStorage.setItem(noticeKey, '1')
    setNoticeDismissed(true)
  }

  const openDate = (date) => {
    setRecordDate(date)
    setManual(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleSaved = () => setReload((n) => n + 1)

  return (
    <div className="stack">
      {showTeacherView && missed.length > 0 && !noticeDismissed && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="missed-title">
          <div className="modal card stack">
            <h2 id="missed-title">⚠️ คุณมีเวรที่ยังไม่บันทึก {missed.length} วัน</h2>
            <p className="muted small">บันทึกย้อนหลังได้ตามจริง นับเหมือนบันทึกตรงวัน</p>
            <ul className="missed-list">
              {missed.slice(0, 8).map((d) => (
                <li key={d}>
                  <span>{formatThaiDate(d)}</span>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      dismissNotice()
                      openDate(d)
                    }}
                  >
                    บันทึก
                  </button>
                </li>
              ))}
            </ul>
            {missed.length > 8 && <p className="muted small">และอีก {missed.length - 8} วัน ดูได้ในหน้าแรก</p>}
            <div className="actions">
              <button className="btn btn-light" onClick={dismissNotice}>ปิด</button>
            </div>
          </div>
        </div>
      )}
      {isAdmin && <DailyStatus />}
      {isAdmin && <DutyCalendar mode="admin" />}

      {showTeacherView && (
        <section className="card hero">
          <div>
            <h1>สวัสดี {profile.displayName}</h1>
            <p className="muted">{formatThaiDate(today)}</p>
            {myWeekdays.length > 0 && (
              <p>
                เวรประจำของคุณ: <strong>ทุกวัน{myWeekdays.join(', วัน')}</strong>
              </p>
            )}
            {onDutyToday && <p className="duty-banner">📣 วันนี้คุณเป็นครูเวรประจำวัน</p>}
          </div>
        </section>
      )}

      {error && <p className="error">{error}</p>}

      {showTeacherView && missed.length > 0 && (
        <section className="card stack missed">
          <h2>เวรที่ยังไม่ได้บันทึก ({missed.length})</h2>
          <p className="muted small">บันทึกย้อนหลังได้ตามจริง นับเหมือนบันทึกตรงวัน</p>
          <ul className="missed-list">
            {missed.map((d) => (
              <li key={d}>
                <span>{formatThaiDate(d)}</span>
                <button className="btn btn-primary btn-sm" onClick={() => openDate(d)} disabled={recordDate === d}>
                  บันทึกย้อนหลัง
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {showTeacherView && (
        <div className="record-date">
          <label className="field">
            <span>วันที่บันทึกเวร</span>
            <input
              type="date"
              value={recordDate}
              max={today}
              onChange={(e) => {
                if (!e.target.value) return
                setRecordDate(e.target.value)
                setManual(false)
              }}
            />
          </label>
          {isBackdated && (
            <button
              className="btn btn-light"
              onClick={() => {
                setRecordDate(today)
                setManual(false)
              }}
            >
              กลับไปวันนี้
            </button>
          )}
          {myReports && !showForm && (
            <button className="btn btn-light" onClick={() => setManual(true)}>
              {isBackdated ? 'บันทึกเวรของวันที่เลือก' : 'บันทึกเวรวันนี้ (เวรแทน/สลับเวร)'}
            </button>
          )}
        </div>
      )}

      {showForm && (
        <TodayDuty
          key={`${recordDate}-${recordReport?.id ?? 'new'}`}
          date={recordDate}
          backdated={isBackdated}
          report={recordReport}
          onSaved={handleSaved}
        />
      )}

      {!isAdmin && (
        <section className="card">
          <h2>ครูเวรวันนี้</h2>
          {todaySchedule.teachers.length ? (
            <ul className="plain-list">
              {todaySchedule.teachers.map((t) => (
                <li key={t.name}>
                  {t.name}
                  {t.head && <strong> (หัวหน้าครูเวร)</strong>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">วันนี้ไม่มีเวร</p>
          )}
          {todaySchedule.note && <p className="note">หมายเหตุ: {todaySchedule.note}</p>}
        </section>
      )}

      {!isAdmin && <DutyCalendar mode="mine" onPickDate={openDate} version={reload} />}
    </div>
  )
}
