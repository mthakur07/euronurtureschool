import test from 'node:test'
import assert from 'node:assert/strict'
import {createApp,hash} from './server.mjs'

test('Owner, staff and admissions workflow',async t => {
 const ownerPassword = 'owner-test-password'
 const temporary = 'temporary-staff-password'
 const permanent = 'permanent-staff-password'
 const app = await createApp(true,await hash(ownerPassword))
 const server = app.listen(0,'127.0.0.1')
 t.after(async () => {
  await new Promise(resolve => server.close(resolve))
  await app.locals.dispose()
 })
 await new Promise(resolve => server.once('listening',resolve))
 const base = 'http://127.0.0.1:' + server.address().port

 async function call(path,status,{cookie,body,method = body ? 'POST' : 'GET'} = {}) {
  const response = await fetch(base+'/api/'+path,{method,headers:{
   'Content-Type':'application/json',...(cookie ? {cookie} : {})
  },body:JSON.stringify(body)})
  assert.equal(response.status,status,method+' '+path)
  return response
 }
 async function login(username,password) {
  return (await call('login',204,{body:{username,password}})).headers.get('set-cookie').split(';')[0]
 }

 for (const path of ['/','/staff.html','/staff.js','/admissions.html']) assert.equal((await fetch(base+path)).status,200)
 await call('enquiries',401)
 await call('enquiries',400,{body:{}})
 const publicData = {kind:'callback',parent:"O'Neil",phone:'9876543210',email:'test@example.org'}
 await call('enquiries',201,{body:publicData})
 await call('enquiries',201,{body:{...publicData,kind:'admission',child:'Example',grade:'Grade 1'}})
 await call('login',401,{body:{username:'owner',password:'wrong'}})
 const owner = await login('owner',ownerPassword)
 const staffData = {username:'frontdesk',name:'Front Desk',role:'receptionist',password:temporary}
 await call('staff',201,{cookie:owner,body:staffData})
 await call('staff',409,{cookie:owner,body:staffData})
 await call('staff',201,{cookie:owner,body:{...staffData,username:'officeadmin',role:'admin'}})

 const admin = await login('officeadmin',temporary)
 const changedAdmin = (await call('password',204,{cookie:admin,body:{current:temporary,password:permanent}})).headers.get('set-cookie').split(';')[0]
 await call('dashboard',403,{cookie:changedAdmin})
 await call('staff',403,{cookie:changedAdmin,body:{...staffData,username:'newadmin',role:'admin'}})
 await call('staff',201,{cookie:changedAdmin,body:{...staffData,username:'second-desk'}})

 const first = await login('frontdesk',temporary)
 assert.equal((await (await call('me',200,{cookie:first})).json()).must_change,1)
 await call('enquiries',403,{cookie:first})
 const staff = (await call('password',204,{cookie:first,body:{current:temporary,password:permanent}})).headers.get('set-cookie').split(';')[0]
 await call('me',401,{cookie:first})
 await call('staff',403,{cookie:staff})
 await call('dashboard',403,{cookie:staff})
 await call('enquiries/manual',401,{body:{...publicData,source:'Phone'}})
 const ids = []
 for (const source of ['Phone','WhatsApp','Walk-in']) {
  const response = await call('enquiries/manual',201,{cookie:staff,body:{...publicData,source,grade:'Grade 1'}})
  ids.push((await response.json()).id)
 }
 const update = {stage:'Contacted',last_note:'Parent asked for a visit.',followup_date:'2020-01-01',updated_at:null}
 await call('enquiries/'+ids[0],204,{cookie:staff,method:'PATCH',body:update})
 await call('enquiries/'+ids[0],409,{cookie:staff,method:'PATCH',body:update})
 await call('enquiries/'+ids[1],400,{cookie:staff,method:'PATCH',body:{...update,stage:'Visit Scheduled',followup_date:''}})
 await call('enquiries/'+ids[1],204,{cookie:staff,method:'PATCH',body:{...update,stage:'Visit Scheduled',followup_date:'2099-01-01'}})
 await call('enquiries/'+ids[2],204,{cookie:staff,method:'PATCH',body:{...update,stage:'Admitted'}})
 const dashboard = await (await call('dashboard',200,{cookie:owner})).json()
 assert.deepEqual(dashboard.totals,{total:5,new_count:2,overdue:1,due_today:0,upcoming_visits:1,admitted:1})
 assert.equal(dashboard.grades.find(row => row.grade==='Grade 1').total,4)
 const rows = await (await call('enquiries',200,{cookie:owner})).json()
 assert.equal(rows.find(row => row.id===ids[0]).last_note,update.last_note)
 assert.equal(rows.find(row => row.id===ids[1]).source,'WhatsApp')
 assert.equal(rows.find(row => row.id===ids[2]).followup_date,null)
 const accounts = await (await call('staff',200,{cookie:owner})).json()
 const person = accounts.find(row => row.username==='frontdesk')
 assert.equal('password_hash' in person,false)
 await call('staff/'+person.id,204,{cookie:owner,method:'PATCH',body:{name:person.name,role:person.role,active:false}})
 await call('enquiries',401,{cookie:staff})
 await call('login',401,{body:{username:'frontdesk',password:permanent}})
 await call('logout',204,{cookie:owner,body:{}})
 await call('dashboard',401,{cookie:owner})
})
