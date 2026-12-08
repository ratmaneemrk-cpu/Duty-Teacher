const pad = (n) => String(n).padStart(2, '0')

export function toDateStr(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function todayStr() {
  return toDateStr(new Date())
}

export function thisMonthStr() {
  return todayStr().slice(0, 7)
}

export function parseDateStr(str) {
  const [y, m, d] = str.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function formatThaiDate(str, withWeekday = true) {
  if (!str) return ''
  return parseDateStr(str).toLocaleDateString('th-TH', {
    weekday: withWeekday ? 'long' : undefined,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

export function formatThaiMonth(ym) {
  const [y, m] = ym.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('th-TH', { year: 'numeric', month: 'long' })
}

export function formatTimestamp(ts) {
  if (!ts?.toDate) return ''
  return ts.toDate().toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })
}

/** วันแรกและวันสุดท้ายของเดือน ในรูปแบบ YYYY-MM-DD */
export function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  return [`${ym}-01`, `${ym}-${pad(last)}`]
}

export function daysInMonth(ym) {
  const [start, end] = monthRange(ym)
  const days = []
  for (let d = parseDateStr(start); toDateStr(d) <= end; d.setDate(d.getDate() + 1)) {
    days.push(toDateStr(d))
  }
  return days
}

// ขนาด data URL สูงสุดของรูปหนึ่งรูป (เอกสาร Firestore จำกัด 1MB)
const MAX_IMAGE_CHARS = 350 * 1024

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error(`ไม่สามารถอ่านไฟล์รูปภาพ ${file.name} ได้ (รองรับ JPG, PNG)`))
    }
    img.src = url
  })
}

/**
 * ย่อรูปเป็น JPEG (data URL) เพื่อเก็บใน Firestore ได้ (จำกัด 1MB ต่อเอกสาร)
 * ด้านยาว 800px ประมาณ 100KB ต่อรูป เพราะครูแนบรูปทุกวัน และแผนฟรีเก็บได้ 1GB
 * ถ้ายังใหญ่เกิน ลดคุณภาพและขนาดลงเรื่อยๆ จนพอดี
 */
export async function compressImage(file, maxSize = 800, quality = 0.65) {
  const img = await loadImage(file)
  const canvas = document.createElement('canvas')
  let size = maxSize
  let q = quality
  for (;;) {
    const scale = Math.min(1, size / Math.max(img.width, img.height))
    canvas.width = Math.round(img.width * scale)
    canvas.height = Math.round(img.height * scale)
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
    const data = canvas.toDataURL('image/jpeg', q)
    if (data.length <= MAX_IMAGE_CHARS || size <= 400) return data
    if (q > 0.5) q -= 0.1
    else size = Math.round(size * 0.8)
  }
}

/** ดาวน์โหลดตารางเป็น CSV (ใส่ BOM ให้ Excel อ่านภาษาไทยได้) */
export function downloadCsv(filename, rows) {
  const escape = (v) => {
    let s = v == null ? '' : String(v)
    // ข้อความที่ขึ้นต้นด้วย = + - @ Excel จะถือเป็นสูตร ใส่ ' นำหน้าให้เป็นข้อความธรรมดา
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && s !== '-') s = `'${s}`
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = rows.map((r) => r.map(escape).join(',')).join('\r\n')
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

// คำนำหน้าชื่อที่ไม่ใช้ในการเทียบชื่อ (นางสาว ต้องมาก่อน นาง)
const TITLE = /^(ว่าที่\s*(ร\.?\s*ต\.?|ร้อยตรี)\s*(หญิง)?|นางสาว|น\.\s*ส\.|นาง|นาย|ครู|คุณ)\s*/

/**
 * เทียบชื่อครูโดยไม่สนคำนำหน้าและช่องว่าง (ครูเข้าใช้งานด้วยชื่อ จึงใช้ชื่อจับคู่กับตารางเวร)
 * เช่น "นายกมล ไสโยธา" ตรงกับ "กมล  ไสโยธา"
 */
export function normalizeName(s) {
  let n = (s ?? '').trim()
  for (let prev; prev !== n; ) {
    prev = n
    n = n.replace(TITLE, '')
  }
  return n.replace(/\s+/g, '')
}

export function sameName(a, b) {
  return Boolean(normalizeName(a)) && normalizeName(a) === normalizeName(b)
}

const reportKey = (r) => `${r.date}|${normalizeName(r.teacherName)}`
const checkedCount = (r) => Object.values(r.checklist ?? {}).filter(Boolean).length
const updatedMs = (r) => r.updatedAt?.toMillis?.() ?? 0

/**
 * รายงานซ้ำ: ครูคนเดียวส่งรายงานวันเดียวกันมากกว่า 1 ฉบับ
 * คืนค่า { unique, duplicateIds } — unique เก็บฉบับเดียวต่อครูต่อวัน (ติ๊กหน้าที่มากสุด แล้วแก้ไขล่าสุด)
 * duplicateIds คือ id ของทุกฉบับในกลุ่มที่ซ้ำ (ให้ผู้ดูแลตรวจและลบฉบับที่ไม่ต้องการ)
 */
export function findDuplicateReports(reports) {
  const groups = new Map()
  reports.forEach((r) => {
    const key = reportKey(r)
    groups.set(key, [...(groups.get(key) ?? []), r])
  })
  const unique = []
  const duplicateIds = new Set()
  groups.forEach((list) => {
    const best = list.reduce((a, b) =>
      checkedCount(b) > checkedCount(a) || (checkedCount(b) === checkedCount(a) && updatedMs(b) > updatedMs(a)) ? b : a,
    )
    unique.push(best)
    if (list.length > 1) list.forEach((r) => duplicateIds.add(r.id))
  })
  return { unique, duplicateIds }
}

export function errorMessage(err) {
  if (!err) return ''
  if (err.code === 'permission-denied') return 'ไม่มีสิทธิ์เข้าถึงข้อมูลนี้'
  if (err.code === 'unavailable') return 'เชื่อมต่อฐานข้อมูลไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ต'
  return err.message || String(err)
}

/** ชื่อเล่นสั้นๆ สำหรับปฏิทิน: ตัดคำนำหน้าและนามสกุล เช่น "นายกมล ไสโยธา" → "กมล" */
export function shortName(name) {
  let n = (name ?? '').trim()
  for (let prev; prev !== n; ) {
    prev = n
    n = n.replace(TITLE, '')
  }
  return n.replace(/^ผอ\.\s*/, '').split(/\s+/)[0] || name
}
