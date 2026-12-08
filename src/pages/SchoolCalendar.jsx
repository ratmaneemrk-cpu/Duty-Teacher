import { useEffect, useState } from 'react'
import { addCalendarEntry, deleteCalendarEntry, listSchoolCalendar, updateCalendarEntry } from '../data'
import { errorMessage, formatThaiDate, todayStr } from '../utils'
import { PUBLIC_HOLIDAYS } from '../public-holidays'

const EMPTY = { start: '', end: '', name: '' }

const SECTIONS = {
  term: {
    title: 'วันเปิด–ปิดภาคเรียน',
    help: 'ตั้งช่วงเปิดภาคเรียนแต่ละภาค วันที่อยู่นอกทุกภาคเรียน (ปิดภาคเรียน) จะไม่มีเวร ถ้ายังไม่ได้ตั้งภาคเรียนเลย ทุกวันจันทร์–ศุกร์มีเวรตามตาราง',
    startLabel: 'วันเปิดภาคเรียน',
    endLabel: 'วันปิดภาคเรียน',
    namePlaceholder: 'เช่น ภาคเรียนที่ 1/2569',
    empty: 'ยังไม่ได้ตั้งภาคเรียน',
    add: 'เพิ่มภาคเรียน',
    endRequired: true,
  },
  holiday: {
    title: 'วันหยุด',
    help: 'วันหยุดระหว่างภาคเรียน เช่น วันหยุดราชการ วันหยุดพิเศษ วันดังกล่าวไม่มีเวร ครูไม่ต้องบันทึก',
    startLabel: 'ตั้งแต่วันที่',
    endLabel: 'ถึงวันที่ (หยุดวันเดียวเว้นว่างได้)',
    namePlaceholder: 'เช่น วันพ่อแห่งชาติ',
    empty: 'ยังไม่มีวันหยุด',
    add: 'เพิ่มวันหยุด',
    endRequired: false,
  },
}

function rangeText(e) {
  return e.start === e.end ? formatThaiDate(e.start) : `${formatThaiDate(e.start, false)} – ${formatThaiDate(e.end, false)}`
}

function EntryForm({ type, initial, busy, onSave, onCancel }) {
  const cfg = SECTIONS[type]
  const [form, setForm] = useState(() => ({ ...EMPTY, ...initial }))
  const [error, setError] = useState('')
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const end = form.end || form.start
    if (!form.start || !form.name.trim()) return
    if (end < form.start) return setError('วันสุดท้ายต้องไม่ก่อนวันเริ่ม')
    const ok = await onSave({ start: form.start, end, name: form.name.trim().replace(/\s+/g, ' ') })
    if (ok && !initial) setForm(EMPTY)
  }

  return (
    <form className="stack" onSubmit={submit}>
      <div className="filters">
        <label className="field">
          <span>{cfg.startLabel}</span>
          <input type="date" value={form.start} onChange={set('start')} required />
        </label>
        <label className="field">
          <span>{cfg.endLabel}</span>
          <input type="date" value={form.end} min={form.start} onChange={set('end')} required={cfg.endRequired} />
        </label>
        <label className="field">
          <span>ชื่อ</span>
          <input type="text" value={form.name} onChange={set('name')} placeholder={cfg.namePlaceholder} maxLength={100} required />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        {onCancel && (
          <button type="button" className="btn btn-light btn-sm" onClick={onCancel} disabled={busy}>ยกเลิก</button>
        )}
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
          {initial ? 'บันทึก' : cfg.add}
        </button>
      </div>
    </form>
  )
}

/** เพิ่มวันหยุดราชการที่ยังไม่มีในปฏิทิน (ข้ามวันที่ผ่านไปแล้ว และวันที่มีอยู่แล้ว) */
function PublicHolidayImport({ entries, busy, run }) {
  const today = todayStr()
  const missing = PUBLIC_HOLIDAYS.filter(
    (h) => h.end >= today && !entries.some((e) => e.start <= h.start && h.start <= e.end),
  )
  if (missing.length === 0) return null

  const add = () => {
    const list = missing.map((h) => `• ${rangeText(h)} ${h.name}`).join('\n')
    const question = `เพิ่มวันหยุดราชการ ${missing.length} รายการ?\n\n${list}\n\nวันหยุดชดเชยบางวันยังรอมติ ครม. แก้ไขหรือลบภายหลังได้`
    if (!window.confirm(question)) return
    run(async () => {
      for (const h of missing) await addCalendarEntry({ type: 'holiday', ...h })
    })
  }

  return (
    <div className="note">
      มีวันหยุดราชการ {missing.length} วันที่ยังไม่ได้ใส่ในปฏิทิน{' '}
      <button className="btn btn-primary btn-sm" onClick={add} disabled={busy}>
        เพิ่มวันหยุดราชการ
      </button>
    </div>
  )
}

function CalendarSection({ type, entries, busy, run }) {
  const cfg = SECTIONS[type]
  const [editing, setEditing] = useState(null)

  const remove = (e) => {
    if (!window.confirm(`ลบ "${e.name}" (${rangeText(e)})?`)) return
    run(() => deleteCalendarEntry(e.id))
  }

  return (
    <section className="card stack">
      <h2>{cfg.title}</h2>
      <p className="muted small">{cfg.help}</p>
      {type === 'holiday' && <PublicHolidayImport entries={entries} busy={busy} run={run} />}
      {entries.length === 0 && <p className="muted">{cfg.empty}</p>}
      {entries.length > 0 && (
        <ul className="plain-list">
          {entries.map((e) =>
            editing === e.id ? (
              <li key={e.id} className="editor">
                <EntryForm
                  type={type}
                  initial={e}
                  busy={busy}
                  onSave={async (data) => {
                    const ok = await run(() => updateCalendarEntry(e.id, data))
                    if (ok) setEditing(null)
                    return ok
                  }}
                  onCancel={() => setEditing(null)}
                />
              </li>
            ) : (
              <li key={e.id}>
                <strong>{e.name}</strong> — {rangeText(e)}{' '}
                <button className="btn btn-light btn-sm" onClick={() => setEditing(e.id)} disabled={busy}>แก้ไข</button>{' '}
                <button className="btn btn-light btn-sm" onClick={() => remove(e)} disabled={busy}>ลบ</button>
              </li>
            ),
          )}
        </ul>
      )}
      <div className="editor">
        <EntryForm type={type} busy={busy} onSave={(data) => run(() => addCalendarEntry({ type, ...data }))} />
      </div>
    </section>
  )
}

/** ปฏิทินโรงเรียน (ผู้ดูแล): วันเปิด–ปิดภาคเรียน และวันหยุด ซึ่งเป็นวันที่ไม่มีเวร */
export default function SchoolCalendar() {
  const [calendar, setCalendar] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let active = true
    listSchoolCalendar()
      .then((c) => active && setCalendar(c))
      .catch((err) => active && setError(errorMessage(err)))
    return () => {
      active = false
    }
  }, [reload])

  const run = async (fn) => {
    setBusy(true)
    setError('')
    try {
      await fn()
      setReload((n) => n + 1)
      return true
    } catch (err) {
      setError(errorMessage(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <div className="card stack">
        <h1>ปฏิทินโรงเรียน</h1>
        <p className="muted">
          วันปิดภาคเรียนและวันหยุดไม่มีเวร ครูไม่ต้องบันทึก ถ้าวันไหนต้องมีเวรเป็นพิเศษ ให้ไปที่หน้า
          &quot;ตารางเวร&quot; แล้วกด &quot;จัดเวร&quot; ของวันนั้น
        </p>
        {error && <p className="error">{error}</p>}
        {!calendar && !error && <p>กำลังโหลด...</p>}
      </div>
      {calendar && (
        <>
          <CalendarSection type="term" entries={calendar.terms} busy={busy} run={run} />
          <CalendarSection type="holiday" entries={calendar.holidays} busy={busy} run={run} />
        </>
      )}
    </div>
  )
}
