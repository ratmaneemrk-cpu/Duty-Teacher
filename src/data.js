import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { db } from './firebase'
import { parseDateStr, sameName, toDateStr } from './utils'

const reportsCol = () => collection(db, 'reports')
const photosCol = (reportId) => collection(db, 'reports', reportId, 'photos')

export async function getReport(id) {
  const snap = await getDoc(doc(db, 'reports', id))
  return snap.exists() ? { id: snap.id, ...snap.data() } : null
}

export async function getReportPhotos(reportId) {
  const snap = await getDocs(query(photosCol(reportId), orderBy('order')))
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
}

/**
 * บันทึกรายงาน (สร้างใหม่หรือแก้ไข) พร้อมรูปภาพ
 * photos: [{ id?, data }] — รูปที่มี id คือรูปเดิม, ไม่มี id คือรูปใหม่
 * คืนค่า { id, photos } — photos คือรูปทั้งหมดพร้อม id ในฐานข้อมูล (ใช้บันทึกซ้ำได้โดยไม่สร้างรูปซ้ำ)
 */
export async function saveReport({ id, fields, photos, existingPhotoIds = [] }) {
  const payload = { ...fields, photoCount: photos.length, updatedAt: serverTimestamp() }
  let reportId = id
  if (reportId) {
    await updateDoc(doc(db, 'reports', reportId), payload)
  } else {
    const ref = await addDoc(reportsCol(), {
      ...payload,
      status: 'submitted',
      createdAt: serverTimestamp(),
    })
    reportId = ref.id
  }

  // รูปภาพต้องเขียนหลังจากเอกสารรายงานมีอยู่แล้ว เพราะ security rules ตรวจเจ้าของจากรายงาน
  const keep = new Set(photos.filter((p) => p.id).map((p) => p.id))
  const batch = writeBatch(db)
  existingPhotoIds.filter((pid) => !keep.has(pid)).forEach((pid) => {
    batch.delete(doc(db, 'reports', reportId, 'photos', pid))
  })
  const saved = photos.map((p, order) => {
    // รูปเดิมไม่ต้องส่งข้อมูลรูปซ้ำ อัปเดตแค่ลำดับ
    if (p.id) {
      batch.update(doc(db, 'reports', reportId, 'photos', p.id), { order })
      return p
    }
    const ref = doc(photosCol(reportId))
    batch.set(ref, { data: p.data, order })
    return { id: ref.id, data: p.data }
  })
  await batch.commit()
  return { id: reportId, photos: saved }
}

export async function deleteReport(id) {
  const photos = await getDocs(photosCol(id))
  const batch = writeBatch(db)
  photos.docs.forEach((d) => batch.delete(d.ref))
  await batch.commit()
  await deleteDoc(doc(db, 'reports', id))
}

export async function acknowledgeReport(id, comment, adminName) {
  await updateDoc(doc(db, 'reports', id), {
    status: 'acknowledged',
    adminComment: comment,
    acknowledgedBy: adminName,
    acknowledgedAt: serverTimestamp(),
  })
}

/** รายงานเป็นของผู้ใช้นี้หรือไม่ (เข้าระบบแต่ละครั้งได้ uid ใหม่ จึงเทียบชื่อผู้ใช้งานด้วย) */
export function isMyReport(report, user, profile) {
  if (!report || !user) return false
  if (report.uid === user.uid) return true
  return Boolean(profile?.username) && report.teacherUsername === profile.username
}

/**
 * รายงานของฉัน: ทั้งที่บันทึกด้วยบัญชีนี้ (uid) และที่บันทึกด้วยชื่อผู้ใช้งานเดียวกันจากการเข้าระบบครั้งก่อน/เครื่องอื่น
 */
export async function listMyReports(uid, username) {
  const queries = [query(reportsCol(), where('uid', '==', uid), orderBy('date', 'desc'))]
  if (username) {
    queries.push(query(reportsCol(), where('teacherUsername', '==', username), orderBy('date', 'desc')))
  }
  const snaps = await Promise.all(queries.map((q) => getDocs(q)))
  const byId = new Map()
  snaps.forEach((snap) => snap.docs.forEach((d) => byId.set(d.id, { id: d.id, ...d.data() })))
  return [...byId.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
}

export async function listReportsBetween(start, end) {
  const snap = await getDocs(
    query(reportsCol(), where('date', '>=', start), where('date', '<=', end), orderBy('date', 'desc')),
  )
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
}

/**
 * ตารางเวรเฉพาะวันในช่วงวันที่ { 'YYYY-MM-DD': { teachers, note } }
 * - นอกช่วงเปิดภาคเรียน (ถ้าตั้งภาคเรียนไว้) และวันหยุด นับเป็นวันที่ไม่มีเวร
 * - วันที่ผู้ดูแลจัดเวรเฉพาะวันไว้เอง ใช้ตามที่จัดเสมอ
 */
export async function listSchedulesBetween(start, end) {
  const [snap, { terms, holidays }] = await Promise.all([
    getDocs(query(collection(db, 'schedules'), where('date', '>=', start), where('date', '<=', end))),
    listSchoolCalendar(),
  ])
  const within = (e, date) => e.start <= date && date <= e.end
  const result = {}
  for (let d = parseDateStr(start); toDateStr(d) <= end; d.setDate(d.getDate() + 1)) {
    const date = toDateStr(d)
    const holiday = holidays.find((h) => within(h, date))
    if (holiday) result[date] = { date, teachers: [], note: holiday.name, holiday: true }
    else if (terms.length && !terms.some((t) => within(t, date))) {
      result[date] = { date, teachers: [], note: 'ปิดภาคเรียน', holiday: true }
    }
  }
  snap.docs.forEach((d) => {
    result[d.id] = d.data()
  })
  return result
}

/**
 * ปฏิทินโรงเรียน (collection schoolCalendar): { id, type, start, end, name }
 * type 'term' = ช่วงเปิดภาคเรียน, 'holiday' = วันหยุด — เรียงตามวันเริ่ม
 */
export async function listSchoolCalendar() {
  const snap = await getDocs(collection(db, 'schoolCalendar'))
  const all = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.start < b.start ? -1 : 1))
  return { terms: all.filter((e) => e.type === 'term'), holidays: all.filter((e) => e.type === 'holiday') }
}

export async function addCalendarEntry({ type, start, end, name }) {
  await addDoc(collection(db, 'schoolCalendar'), { type, start, end, name, createdAt: serverTimestamp() })
}

export async function updateCalendarEntry(id, { start, end, name }) {
  await updateDoc(doc(db, 'schoolCalendar', id), { start, end, name, updatedAt: serverTimestamp() })
}

export async function deleteCalendarEntry(id) {
  await deleteDoc(doc(db, 'schoolCalendar', id))
}

/** รายงานก่อนวันที่ (YYYY-MM-DD) ที่ยังมีรูปภาพ */
export async function listReportsWithPhotosBefore(date) {
  const snap = await getDocs(query(reportsCol(), where('date', '<', date)))
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => r.photoCount > 0)
}

/** ลบรูปภาพของรายงาน (ตัวรายงานยังอยู่) */
export async function deleteOldPhotos(reportIds) {
  for (const id of reportIds) {
    const photos = await getDocs(photosCol(id))
    const batch = writeBatch(db)
    photos.docs.forEach((d) => batch.delete(d.ref))
    batch.update(doc(db, 'reports', id), { photoCount: 0, photosRemoved: true })
    await batch.commit()
  }
}

/*
 * รหัสผ่านเข้าระบบ: เอกสาร passwords/{ชื่อผู้ใช้งาน}__{รหัสผ่าน} = { username, admin }
 * อ่าน/เขียนได้เฉพาะผู้ดูแล security rules ตรวจว่ามีเอกสารนี้ตอนสร้างบัญชีเข้าใช้งาน
 */
const passwordsCol = () => collection(db, 'passwords')

export function passwordDocId(username, password) {
  return `${username}__${password}`
}

/** ตรวจรหัสผ่านใหม่ คืนข้อความผิดพลาด หรือ '' ถ้าใช้ได้ */
export function passwordProblem(password) {
  if (password.length < 4) return 'รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร'
  if (password.length > 50) return 'รหัสผ่านยาวเกิน 50 ตัวอักษร'
  if (/[/\s]/.test(password)) return 'รหัสผ่านห้ามมีช่องว่างหรือเครื่องหมาย /'
  return ''
}

/** ตั้งรหัสผ่านใหม่ของชื่อผู้ใช้งาน (ลบรหัสเดิมทั้งหมด) */
export async function setPassword(username, password, admin) {
  const old = await getDocs(query(passwordsCol(), where('username', '==', username)))
  const batch = writeBatch(db)
  old.docs.forEach((d) => batch.delete(d.ref))
  batch.set(doc(db, 'passwords', passwordDocId(username, password)), {
    username,
    admin: Boolean(admin),
    updatedAt: serverTimestamp(),
  })
  await batch.commit()
}

/** ยังใช้รหัสผ่านเริ่มต้น (เหมือนชื่อผู้ใช้งาน) อยู่หรือไม่ */
export async function usesDefaultPassword(username) {
  if (!username) return false
  const snap = await getDoc(doc(db, 'passwords', passwordDocId(username, username)))
  return snap.exists()
}

/** ผู้ใช้เปลี่ยนรหัสผ่านของตัวเอง: สร้างรหัสใหม่ก่อน แล้วลบรหัสเดิม */
export async function changeMyPassword(username, password, admin) {
  const old = await getDocs(query(passwordsCol(), where('username', '==', username)))
  const id = passwordDocId(username, password)
  if (old.docs.some((d) => d.id === id)) throw new Error('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม')
  await setDoc(doc(db, 'passwords', id), { username, admin: Boolean(admin), updatedAt: serverTimestamp() })
  const batch = writeBatch(db)
  old.docs.forEach((d) => batch.delete(d.ref))
  await batch.commit()
}

/** ลบบัญชีที่เคยเข้าระบบด้วยชื่อผู้ใช้งานนี้ (เครื่องที่ยังเข้าระบบอยู่จะใช้งานต่อไม่ได้) */
export async function deleteAccounts(username) {
  const accounts = await getDocs(query(collection(db, 'users'), where('username', '==', username)))
  const batch = writeBatch(db)
  accounts.docs.forEach((d) => batch.delete(d.ref))
  await batch.commit()
}

/** ลบรหัสผ่านทั้งหมดของชื่อผู้ใช้งาน */
export async function deletePasswords(username) {
  const old = await getDocs(query(passwordsCol(), where('username', '==', username)))
  const batch = writeBatch(db)
  old.docs.forEach((d) => batch.delete(d.ref))
  await batch.commit()
}

/**
 * ให้/ยกเลิกสิทธิ์ผู้ดูแลของบุคลากร: แก้ทั้งรายชื่อบุคลากร รหัสผ่าน และบัญชีที่เข้าใช้งานอยู่
 */
export async function setPersonAdmin(person, admin) {
  const [secrets, accounts] = await Promise.all([
    getDocs(query(passwordsCol(), where('username', '==', person.username))),
    getDocs(query(collection(db, 'users'), where('username', '==', person.username))),
  ])
  const batch = writeBatch(db)
  secrets.docs.forEach((d) => batch.update(d.ref, { admin }))
  if (secrets.empty) {
    batch.set(doc(db, 'passwords', passwordDocId(person.username, person.username)), {
      username: person.username,
      admin,
      updatedAt: serverTimestamp(),
    })
  }
  accounts.docs.forEach((d) => batch.update(d.ref, { role: admin ? 'admin' : 'teacher' }))
  batch.update(doc(db, 'personnel', person.id), { admin, updatedAt: serverTimestamp() })
  await batch.commit()
}

/** ทำงานกับเอกสารทีละไม่เกิน 400 รายการต่อ batch (Firestore จำกัด 500) */
async function commitInChunks(updates) {
  for (let i = 0; i < updates.length; i += 400) {
    const batch = writeBatch(db)
    updates.slice(i, i + 400).forEach(([ref, data]) => batch.update(ref, data))
    await batch.commit()
  }
}

/**
 * เปลี่ยนชื่อ/ชื่อผู้ใช้งานของบุคลากรในข้อมูลเดิมทั้งหมด เพื่อให้ยังจับคู่กันได้
 * - รายงานเวรเดิม (teacherName / teacherUsername)
 * - บัญชีที่เคยเข้าระบบ (displayName / username)
 * - การจัดเวรเฉพาะวัน (ชื่อครูใน schedules)
 */
export async function renamePerson(before, after) {
  const nameChanged = before.name !== after.name
  const usernameChanged = Boolean(before.username) && before.username !== after.username
  if (!nameChanged && !usernameChanged) return

  const [byUsername, byName, accounts, schedules] = await Promise.all([
    before.username ? getDocs(query(reportsCol(), where('teacherUsername', '==', before.username))) : null,
    getDocs(query(reportsCol(), where('teacherName', '==', before.name))),
    before.username ? getDocs(query(collection(db, 'users'), where('username', '==', before.username))) : null,
    nameChanged ? getDocs(collection(db, 'schedules')) : null,
  ])

  const updates = new Map()
  const reportFields = { teacherName: after.name, teacherUsername: after.username }
  byUsername?.docs.forEach((d) => updates.set(d.ref.path, [d.ref, reportFields]))
  // รายงานเก่าที่ไม่มีชื่อผู้ใช้งาน หรือชื่อผู้ใช้งานตรงกัน
  byName.docs
    .filter((d) => !d.data().teacherUsername || d.data().teacherUsername === before.username)
    .forEach((d) => updates.set(d.ref.path, [d.ref, reportFields]))
  accounts?.docs.forEach((d) =>
    updates.set(d.ref.path, [d.ref, { displayName: after.name, username: after.username }]),
  )
  schedules?.docs.forEach((d) => {
    const teachers = d.data().teachers ?? []
    if (!teachers.some((t) => sameName(t.name, before.name))) return
    updates.set(d.ref.path, [
      d.ref,
      { teachers: teachers.map((t) => (sameName(t.name, before.name) ? { ...t, name: after.name } : t)) },
    ])
  })
  await commitInChunks([...updates.values()])
}
