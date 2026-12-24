import express from 'express'
import helmet from 'helmet'
import {rateLimit} from 'express-rate-limit'
import mysql from 'mysql2/promise'
import {randomBytes, timingSafeEqual, scrypt} from 'node:crypto'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'

const env = process.env
const token = () => randomBytes(32).toString('hex')
const derive = promisify(scrypt)
const roles = ['admin', 'receptionist']
const stages = ['New', 'Contacted', 'Visit Scheduled', 'Admitted', 'Closed']
const gradePattern = /^(Nursery|LKG|UKG|Grade [1-7])$/
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const usernamePattern = /^[a-z0-9._-]{3,40}$/
const field = (req, key) => typeof req.body?.[key] === 'string' ? req.body[key].trim() : ''
const validPassword = password => typeof password === 'string' && password.length >= 14 && password.length <= 128
const day = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Kolkata', year:'numeric', month:'2-digit', day:'2-digit'})
const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date) &&
 Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date

export async function hash(password) {
 const salt = token()
 return salt + ':' + (await derive(password, salt, 64)).toString('hex')
}

async function migrate(execute, preview, credential) {
 const encoding = preview ? '' : ' CHARACTER SET utf8mb4'
 await execute('CREATE TABLE IF NOT EXISTS school_enquiries (' +
  'id VARCHAR(64) PRIMARY KEY, created BIGINT NOT NULL, parent_name VARCHAR(100) NOT NULL,' +
  'phone VARCHAR(20) NOT NULL, email VARCHAR(254), child VARCHAR(100), grade VARCHAR(12),' +
  'message TEXT, contacted INTEGER NOT NULL DEFAULT 0)' + encoding)
 await execute('CREATE TABLE IF NOT EXISTS school_staff (' +
  'id VARCHAR(64) PRIMARY KEY, username VARCHAR(40) NOT NULL UNIQUE, name VARCHAR(100) NOT NULL,' +
  'role VARCHAR(20) NOT NULL, password_hash VARCHAR(193) NOT NULL, active INTEGER NOT NULL DEFAULT 1,' +
  'revision INTEGER NOT NULL DEFAULT 0, must_change INTEGER NOT NULL DEFAULT 0)' + encoding)
 const columns = await execute(preview ? 'PRAGMA table_info(school_enquiries)' : 'SHOW COLUMNS FROM school_enquiries')
 const existing = new Set(columns.map(column => column.Field ?? column.name))
 const additions = {
  source: "VARCHAR(20) NOT NULL DEFAULT 'Website'",
  followup_date: 'VARCHAR(10)',
  assigned_to: 'VARCHAR(64)',
  stage: 'VARCHAR(20)',
  last_note: 'TEXT',
  updated_at: 'BIGINT',
  updated_by: 'VARCHAR(100)'
 }
 for (const [name, definition] of Object.entries(additions)) {
  if (!existing.has(name)) await execute('ALTER TABLE school_enquiries ADD COLUMN ' + name + ' ' + definition)
 }
 await execute("UPDATE school_enquiries SET stage = CASE WHEN contacted = 1 THEN 'Contacted' ELSE 'New' END WHERE stage IS NULL")
 const owners = await execute('SELECT id FROM school_staff WHERE username=?', ['owner'])
 if (!owners.length) {
  if (!/^[a-f0-9]{64}:[a-f0-9]{128}$/.test(credential ?? '')) {
   throw Error('Configure STAFF_HASH to create the owner account. See README.md.')
  }
  await execute('INSERT INTO school_staff (id, username, name, role, password_hash) VALUES (?,?,?,?,?)',
   [token(), 'owner', 'School Owner', 'owner', credential])
 }
}

export async function createApp(preview, credential) {
 let execute
 let dispose
 if (preview) {
  const {DatabaseSync} = await import('node:sqlite')
  const db = new DatabaseSync(':memory:')
  execute = async (sql, args = []) => {
   const statement = db.prepare(sql)
   return /^(SELECT|PRAGMA)/i.test(sql) ? statement.all(...args) : statement.run(...args)
  }
  dispose = () => db.close()
 } else {
  const databaseUrl = env.MYSQL_URL || env.DATABASE_URL
  if (!databaseUrl?.startsWith('mysql://')) throw Error('Configure MYSQL_URL or DATABASE_URL')
  const pool = mysql.createPool(databaseUrl)
  execute = async (sql, args = []) => (await pool.execute(sql, args))[0]
  dispose = () => pool.end()
 }
 try {
  await migrate(execute, preview, credential)
 } catch (error) {
  await dispose()
  throw error
 }

 const app = express()
 app.locals.dispose = dispose
 const sessions = new Map()
 const secure = env.NODE_ENV === 'production'
 app.use(helmet({contentSecurityPolicy:{directives:{
  imgSrc:["'self'",'https://images.unsplash.com','data:'],
  frameSrc:['https://www.google.com','https://maps.google.com'],
  upgradeInsecureRequests:secure ? [] : null
 }}}))
 app.use(express.static(fileURLToPath(new URL('./public', import.meta.url))))
 app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (req.method !== 'GET' && (!req.is('application/json') || req.get('sec-fetch-site') === 'cross-site')) {
   return res.sendStatus(403)
  }
  next()
 }, express.json({limit:'12kb'}))

 const limit = (max, skipSuccessfulRequests = false) => rateLimit({windowMs:900000, limit:max, skipSuccessfulRequests})
 const options = {httpOnly:true, sameSite:'strict', secure, path:'/api'}
 const readSession = req => req.headers.cookie?.match(/(?:^|; *)staff=([a-f0-9]{64})/)?.[1]
 const accountById = async id => (await execute('SELECT * FROM school_staff WHERE id=?', [id]))[0]
 const startSession = (res, staff) => {
  const maxAge = 3600000
  for (const [id, session] of sessions) if (session.end <= Date.now()) sessions.delete(id)
  const sid = token()
  sessions.set(sid, {id:staff.id, revision:staff.revision, end:Date.now() + maxAge})
  res.cookie('staff', sid, {...options, maxAge})
 }

 async function insertEnquiry(req, res, manual) {
  const [parent,phone,email,child,grade,message,kind,source] =
   ['parent','phone','email','child','grade','message','kind','source'].map(key => field(req, key))
  const validPublic = kind === 'callback' ? email && !child && !grade : kind === 'admission' && child && grade
  if (!parent || parent.length > 100 || !/^\+?[0-9() -]{10,18}$/.test(phone) ||
   !/^\d{10,15}$/.test(phone.replace(/\D/g,'')) || email.length > 254 ||
   (email && !emailPattern.test(email)) || child.length > 100 || message.length > 2000 ||
   (grade && !gradePattern.test(grade)) ||
   (manual ? !['Phone','WhatsApp','Walk-in'].includes(source) : !validPublic)) return res.sendStatus(400)

  const id = token()
  await execute('INSERT INTO school_enquiries (id,created,parent_name,phone,email,child,grade,message,source,stage,assigned_to) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
   [id,Date.now(),parent,phone,email,child,grade,message,manual ? source : 'Website','New',manual ? req.staff.id : null])
  res.status(201).json({id})
 }

 app.post('/api/enquiries', limit(20), (req,res) => insertEnquiry(req,res,false))
 app.post('/api/login', limit(15,true), async (req,res) => {
  const username = field(req,'username').toLowerCase()
  const password = req.body?.password
  if (!usernamePattern.test(username) || typeof password !== 'string' || password.length > 128) return res.sendStatus(401)
  const [staff] = await execute('SELECT * FROM school_staff WHERE username=?',[username])
  const [salt,key] = (staff?.password_hash ?? ('0'.repeat(64) + ':' + '0'.repeat(128))).split(':')
  const matches = timingSafeEqual(await derive(password,salt,64),Buffer.from(key,'hex'))
  if (!matches || !staff?.active) return res.sendStatus(401)
  sessions.delete(readSession(req))
  startSession(res, staff)
  res.sendStatus(204)
 })

 app.use('/api', async (req,res,next) => {
  req.sid = readSession(req)
  const session = sessions.get(req.sid)
  if (!session || session.end <= Date.now()) {
   sessions.delete(req.sid)
   return res.sendStatus(401)
  }
  req.staff = await accountById(session.id)
  if (!req.staff?.active || req.staff.revision !== session.revision) {
   sessions.delete(req.sid)
   return res.sendStatus(401)
  }
  next()
 })
 app.post('/api/logout', (req,res) => {
  sessions.delete(req.sid)
  res.clearCookie('staff',options).sendStatus(204)
 })
 app.get('/api/me', (req,res) => {
  const {id,name,role,must_change} = req.staff
  res.json({id,name,role,must_change})
 })
 app.post('/api/password', limit(15,true), async (req,res) => {
  const {current, password} = req.body ?? {}
  if (typeof current !== 'string' || current.length > 128 || !validPassword(password) || current === password) return res.sendStatus(400)
  const [salt,key] = req.staff.password_hash.split(':')
  if (!timingSafeEqual(await derive(current,salt,64),Buffer.from(key,'hex'))) return res.sendStatus(400)
  const result = await execute('UPDATE school_staff SET password_hash=?, must_change=0, revision=revision+1 WHERE id=? AND revision=? AND active=1',
   [await hash(password),req.staff.id,req.staff.revision])
  if (!(result.affectedRows ?? result.changes)) return res.sendStatus(409)
  sessions.delete(req.sid)
  startSession(res,{...req.staff,revision:req.staff.revision+1})
  res.sendStatus(204)
 })
 app.use('/api', (req,res,next) => req.staff.must_change ? res.sendStatus(403) : next())

 const manager = (req,res,next) => req.staff.role === 'receptionist' ? res.sendStatus(403) : next()
 app.get('/api/assignees', async (req,res) => {
  res.json(await execute('SELECT id,name FROM school_staff WHERE active=1 ORDER BY name'))
 })
 app.get('/api/staff', manager, async (req,res) => {
  res.json(await execute('SELECT id,username,name,role,active FROM school_staff ORDER BY name'))
 })
 function canManage(actor, target) {
  return target && target.role !== 'owner' && (actor.role === 'owner' || target.role === 'receptionist')
 }
 app.post('/api/staff', manager, async (req,res) => {
  const username = field(req,'username').toLowerCase()
  const name = field(req,'name')
  const role = field(req,'role')
  const password = req.body?.password
  if (!usernamePattern.test(username) || username === 'owner' || !name || name.length > 100 ||
   !roles.includes(role) || !validPassword(password)) return res.sendStatus(400)
  if (!canManage(req.staff,{role})) return res.sendStatus(403)
  try {
   await execute('INSERT INTO school_staff (id,username,name,role,password_hash,must_change) VALUES (?,?,?,?,?,1)',
    [token(),username,name,role,await hash(password)])
  } catch (error) {
   if (error.code === 'ER_DUP_ENTRY' || error.errcode === 2067) return res.sendStatus(409)
   throw error
  }
  res.sendStatus(201)
 })
 app.patch('/api/staff/:id', manager, async (req,res) => {
  const target = await accountById(req.params.id)
  if (!target) return res.sendStatus(404)
  if (!canManage(req.staff,target) || target.id === req.staff.id) return res.sendStatus(403)
  const name = field(req,'name')
  const role = field(req,'role')
  const {active,password} = req.body ?? {}
  if (!name || name.length > 100 || !roles.includes(role) || typeof active !== 'boolean' ||
   (password !== undefined && !validPassword(password))) return res.sendStatus(400)
  if (!canManage(req.staff,{role})) return res.sendStatus(403)
  const result = await execute('UPDATE school_staff SET name=?,role=?,active=?,password_hash=?,must_change=?,revision=revision+1 WHERE id=? AND revision=?',
   [name,role,Number(active),password ? await hash(password) : target.password_hash,password ? 1 : target.must_change,target.id,target.revision])
  res.sendStatus((result.affectedRows ?? result.changes) ? 204 : 409)
 })

 app.post('/api/enquiries/manual', (req,res) => insertEnquiry(req,res,true))
 app.get('/api/enquiries', async (req,res) => {
  res.json(await execute('SELECT e.*, s.name AS assignee_name, s.active AS assignee_active FROM school_enquiries e LEFT JOIN school_staff s ON e.assigned_to=s.id ORDER BY e.created DESC'))
 })
 app.patch('/api/enquiries/:id', async (req,res) => {
  const [current] = await execute('SELECT * FROM school_enquiries WHERE id=?',[req.params.id])
  if (!current) return res.sendStatus(404)
  const stage = field(req,'stage')
  const date = field(req,'followup_date')
  const assigned = field(req,'assigned_to')
  const note = field(req,'last_note')
  if (!stages.includes(stage) || (date && !validDate(date)) ||
   (stage === 'Visit Scheduled' && !date) || note.length > 2000 ||
   (assigned && assigned !== current.assigned_to && !(await accountById(assigned))?.active)) return res.sendStatus(400)
  const revision = req.body?.updated_at
  const timestamp = Math.max(Date.now(),Number(current.updated_at ?? 0)+1)
  if ((current.updated_at == null ? null : Number(current.updated_at)) !== revision) return res.sendStatus(409)
  const result = await execute('UPDATE school_enquiries SET stage=?,followup_date=?,assigned_to=?,last_note=?,updated_at=?,updated_by=?,contacted=? WHERE id=? AND COALESCE(updated_at,0)=?',
   [stage,['Admitted','Closed'].includes(stage) ? null : date || null,assigned || null,note,timestamp,req.staff.name,Number(stage !== 'New'),current.id,revision ?? 0])
  res.sendStatus((result.affectedRows ?? result.changes) ? 204 : 409)
 })
 app.get('/api/dashboard', (req,res,next) => req.staff.role === 'owner' ? next() : res.sendStatus(403), async (req,res) => {
  const today = day.format(new Date())
  const [totals] = await execute("SELECT COUNT(*) AS total," +
   "COUNT(CASE WHEN stage='New' THEN 1 END) AS new_count," +
   "COUNT(CASE WHEN stage NOT IN ('Admitted','Closed') AND followup_date<? THEN 1 END) AS overdue," +
   "COUNT(CASE WHEN stage NOT IN ('Admitted','Closed') AND followup_date=? THEN 1 END) AS due_today," +
   "COUNT(CASE WHEN stage='Visit Scheduled' AND followup_date>=? THEN 1 END) AS upcoming_visits," +
   "COUNT(CASE WHEN stage='Admitted' THEN 1 END) AS admitted FROM school_enquiries",[today,today,today])
  const grades = await execute("SELECT COALESCE(NULLIF(grade,''),'Unspecified') AS grade,COUNT(*) AS total," +
   "COUNT(CASE WHEN stage='Admitted' THEN 1 END) AS admitted FROM school_enquiries GROUP BY COALESCE(NULLIF(grade,''),'Unspecified') ORDER BY grade")
  res.json({totals,grades})
 })
 app.use((err,req,res,next) => {
  console.error(err.code || err.type || 'Request failed')
  res.sendStatus(err.status || 503)
 })
 return app
}

export async function start(preview = false) {
 if (preview && env.NODE_ENV === 'production') throw Error('Preview is local only')
 let credential = env.STAFF_HASH
 if (preview) {
  const password = token().slice(0,20)
  credential = await hash(password)
  console.log('Preview owner username: owner')
  console.log('Temporary preview password',password)
  console.log('Use fictional data only. Data disappears on restart.')
 }
 let app
 try {
  app = await createApp(preview,credential)
 } catch (error) {
  if (preview) throw error
  console.error('Database unavailable. Serving public pages only.', error.code || error.message)
  app = express()
  app.use(helmet({contentSecurityPolicy:{directives:{
   imgSrc:["'self'",'https://images.unsplash.com','data:'],
   frameSrc:['https://www.google.com','https://maps.google.com'],
   upgradeInsecureRequests:env.NODE_ENV === 'production' ? [] : null
  }}}))
  app.use('/api', (req,res) => res.set('Cache-Control','no-store').status(503).send('Online services temporarily unavailable'))
  app.get('/staff.html', (req,res) => res.status(503).send('Staff sign-in is temporarily unavailable.'))
  app.use(express.static(fileURLToPath(new URL('./public', import.meta.url))))
 }
 const port = Number(env.PORT || 3000)
 const host = preview ? '127.0.0.1' : env.HOST || (env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1')
 return app.listen(port,host,() => console.log('Listening on ' + host + ':' + port))
}

if (import.meta.main) {
 await start(process.argv.includes('--preview'))
}
