import { useEffect, useState } from 'react'
import { collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../auth-context'
import { listSchedulesBetween } from '../data'
import { rosterTeachers, scheduleFor } from '../roster'
import { usePersonnel } from '../personnel-context'
import { errorMessage, daysInMonth, formatThaiDate, formatThaiMonth, monthRange, parseDateStr, sameName, thisMonthStr, todayStr } from '../utils'

function ScheduleEditor({ date, current, staff, onSaved, onCancel }) {
  const { roster } = usePersonnel()
  // เลือกครูด้วยชื่อ เพราะครูเข้าใช้งานด้วยชื่อ และอาจยังไม่เคยเข้าระบบ
  const [selected, setSelected] = useState(() => new Set((current?.teachers ?? []).map((t) => t.name)))
  const [names, setNames] = useState(() => {
    const list = (current?.teachers ?? []).map((t) => t.name)
    ;[...roster.names, ...staff.map((u) => u.displayName)].forEach((name) => {
      if (!list.some((n) => sameName(n, name))) list.push(name)
    })
    return list
  })
  // หัวหน้าครูเวรของวันนี้: ตามที่จัดไว้ หรือหัวหน้าตามตารางประจำสัปดาห์
  const [head, setHead] = useState(
    () => (current?.teachers ?? []).find((t) => t.head)?.name ?? rosterTeachers(date, roster).find((t) => t.head)?.name ?? '',
  )
  const [newName, setNewName] = useState('')
  const [note, setNote] = useState(current?.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const toggle = (name) =>
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })

  const addName = () => {
    const name = newName.trim().replace(/\s+/g, ' ')
    if (!name) return
    const existing = names.find((n) => sameName(n, name))
    if (!existing) setNames((list) => [...list, name])
    setSelected((s) => new Set(s).add(existing ?? name))
    setNewName('')
  }

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const chosen = names.filter((n) => selected.has(n))
      // หัวหน้าที่เลือกไม่ได้อยู่เวรวันนี้ ใช้คนแรกที่เลือกเป็นหัวหน้าแทน
      const headName = chosen.find((n) => sameName(n, head)) ?? chosen[0]
      const data = {
        date,
        teachers: chosen
          .map((name) => ({
            uid: staff.find((u) => sameName(u.displayName, name))?.id ?? '',
            name,
            head: name === headName,
          }))
          // หัวหน้าครูเวรขึ้นก่อน
          .sort((a, b) => Number(b.head) - Number(a.head)),
        note: note.trim(),
        updatedAt: serverTimestamp(),
      }
      await setDoc(doc(db, 'schedules', date), data)
      onSaved(date, data)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  // ลบการจัดเวรเฉพาะวัน กลับไปใช้ตารางประจำสัปดาห์
  const revert = async () => {
    setBusy(true)
    setError('')
    try {
      await deleteDoc(doc(db, 'schedules', date))
      onSaved(date, null)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <div className="editor stack">
      <div className="checklist">
        {names.map((name) => (
          <label key={name} className="check">
            <input type="checkbox" checked={selected.has(name)} onChange={() => toggle(name)} />
            <span>{name}</span>
          </label>
        ))}
      </div>
      {selected.size > 0 && (
        <label className="field">
          <span>หัวหน้าครูเวรของวันนี้</span>
          <select
            value={names.find((n) => selected.has(n) && sameName(n, head)) ?? ''}
            onChange={(e) => setHead(e.target.value)}
          >
            <option value="">(คนแรกที่เลือก)</option>
            {names
              .filter((n) => selected.has(n))
              .map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
          </select>
        </label>
      )}
      <div className="actions">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              addName()
            }
          }}
          placeholder="พิมพ์ชื่อครูที่ไม่มีในรายการ"
        />
        <button type="button" className="btn btn-light btn-sm" onClick={addName}>เพิ่มชื่อ</button>
      </div>
      <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="หมายเหตุ (ถ้ามี) เช่น วันหยุด / สลับเวร" />
      <p className="muted small">การบันทึกจะใช้แทนตารางประจำสัปดาห์เฉพาะวันนี้ ถ้าไม่เลือกครูเลย ถือว่าวันนี้ไม่มีเวร</p>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        {current?.override && !current?.holiday && (
          <button className="btn btn-light btn-sm" onClick={revert} disabled={busy}>ใช้ตามตารางประจำสัปดาห์</button>
        )}
        <button className="btn btn-light btn-sm" onClick={onCancel} disabled={busy}>ยกเลิก</button>
        <button className="btn btn-primary btn-sm" onClick={save} disabled={busy}>บันทึก</button>
      </div>
    </div>
  )
}

export default function Schedule() {
  const { profile, isAdmin } = useAuth()
  const { roster } = usePersonnel()
  const [month, setMonth] = useState(thisMonthStr)
  const [schedules, setSchedules] = useState({})
  const [staff, setStaff] = useState([])
  const [editing, setEditing] = useState(null)
  const [onlyMine, setOnlyMine] = useState(false)
  const [error, setError] = useState('')
  // เพิ่มค่าเพื่อโหลดตารางของเดือนใหม่ (หลังจัดเวร/แก้วันหยุด)
  const [reload, setReload] = useState(0)
  const today = todayStr()

  useEffect(() => {
    if (!month) return
    let active = true
    const [start, end] = monthRange(month)
    listSchedulesBetween(start, end)
      .then((s) => active && setSchedules(s))
      .catch((err) => active && setError(errorMessage(err)))
    return () => {
      active = false
    }
  }, [month, reload])

  useEffect(() => {
    if (!isAdmin) return
    getDocs(collection(db, 'users'))
      .then((snap) =>
        setStaff(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            // บัญชี admin กลาง (ผู้ดูแลระบบ) ไม่ใช่ครู ไม่ต้องแสดงในรายชื่อจัดเวร
            .filter((u) => (u.role === 'teacher' || u.role === 'admin') && u.username !== 'admin')
            // ครูคนเดียวอาจเข้าใช้งานจากหลายเครื่อง แสดงชื่อซ้ำครั้งเดียว
            .filter((u, i, all) => all.findIndex((o) => sameName(o.displayName, u.displayName)) === i)
            .sort((a, b) => a.displayName.localeCompare(b.displayName, 'th')),
        ),
      )
      .catch((err) => setError(errorMessage(err)))
  }, [isAdmin])

  const handleSaved = () => {
    setEditing(null)
    setReload((n) => n + 1)
  }

  const isMe = (t) => sameName(t.name, profile.displayName)
  const days = month ? daysInMonth(month) : []
  const shownDays = onlyMine ? days.filter((d) => scheduleFor(d, schedules, roster).teachers.some(isMe)) : days

  return (
    <div className="card stack">
      <h1>ตารางเวรประจำวัน</h1>
      <div className="filters">
        <label className="field">
          <span>เดือน</span>
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
          <span>แสดงเฉพาะเวรของฉัน</span>
        </label>
      </div>
      {month && <h2>{formatThaiMonth(month)}</h2>}
      {error && <p className="error">{error}</p>}

      <ul className="schedule">
        {shownDays.map((date) => {
          const s = scheduleFor(date, schedules, roster)
          const dow = parseDateStr(date).getDay()
          const weekend = dow === 0 || dow === 6
          const mine = s.teachers.some(isMe)
          const cls = ['day', weekend && 'weekend', date === today && 'today', mine && 'mine']
            .filter(Boolean)
            .join(' ')
          return (
            <li key={date} className={cls}>
              <div className="day-head">
                <span className="day-date">
                  {formatThaiDate(date)}
                  {s.holiday && <span className="muted small"> (ไม่มีเวร)</span>}
                  {s.override && !s.holiday && <span className="muted small"> (จัดเวรเฉพาะวัน)</span>}
                </span>
                {isAdmin && editing !== date && (
                  <button className="btn btn-light btn-sm" onClick={() => setEditing(date)}>จัดเวร</button>
                )}
              </div>
              {editing === date ? (
                <ScheduleEditor
                  date={date}
                  current={s}
                  staff={staff}
                  onSaved={handleSaved}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <div className="day-body">
                  {s.teachers.length ? (
                    s.teachers.map((t, i) => (
                      <span key={t.name}>
                        {i > 0 && ', '}
                        {t.name}
                        {t.head && <strong> (หัวหน้าครูเวร)</strong>}
                      </span>
                    ))
                  ) : (
                    <span className="muted">-</span>
                  )}
                  {s.note && <div className="note">{s.note}</div>}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {onlyMine && shownDays.length === 0 && <p className="muted">ไม่มีเวรในเดือนนี้</p>}
    </div>
  )
}
