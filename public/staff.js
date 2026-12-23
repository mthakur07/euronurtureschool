const $ = selector => document.querySelector(selector)
const feedback = $('#feedback')
const nav = $('#portal-nav')
const stages = ['New','Contacted','Visit Scheduled','Admitted','Closed']
const grades = ['Nursery','LKG','UKG',...Array.from({length:7},(_,i) => 'Grade ' + (i+1))]
const roleNames = {owner:'Owner',admin:'Admin',receptionist:'Receptionist'}
const indiaTime = new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata', dateStyle:'medium', timeStyle:'short'})
let user
let enquiries = []
let assignees = []
let viewSequence = 0

function notify(message = '', error = false) {
 feedback.textContent = message
 feedback.toggleAttribute('data-error',error)
}
function lock() {
 viewSequence++
 user = undefined
 enquiries = []
 assignees = []
 $('#workspace').hidden = true
 $('#account').hidden = true
 $('#login').hidden = false
 for (const selector of ['#enquiry-list','#staff-list','#grades','#metrics']) $(selector).replaceChildren()
 for (const form of document.forms) form.reset()
}
async function api(path, method = 'GET', body, signingIn = false) {
 const response = await fetch('/api/' + path,{
  method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
 })
 if (response.status === 401) {
  lock()
  throw Error(signingIn ? 'Username or password is incorrect.' : 'Please sign in.')
 }
 if (!response.ok) {
  const messages = {
   400:'Check the details and try again. Use a phone number with 10–15 digits, and enter a visit date when scheduling a visit.',
   403:'Your account does not have access to this action.',
   404:'This record is no longer available. Refresh the page.',
   409:'This username is in use or the record changed. Refresh and try again.',
   429:'Too many attempts. Try again in 15 minutes.'
  }
  throw Error(messages[response.status] ?? 'The server could not complete your request. Please retry.')
 }
 return response.headers.get('Content-Type')?.includes('application/json') ? response.json() : undefined
}

function options(select, values) {
 select.replaceChildren(...values.map(value => {
  const [id,label] = Array.isArray(value) ? value : [value,value]
  return new Option(label,id)
 }))
}
function staffRoles() {
 return (user.role === 'owner' ? ['receptionist','admin'] : ['receptionist']).map(role => [role,roleNames[role]])
}
function fillForm(form, values) {
 for (const [key,value] of Object.entries(values)) form.elements.namedItem(key).value = value ?? ''
}
function bindForm(form, save) {
 form.onsubmit = async event => {
  event.preventDefault()
  const button = event.submitter ?? form.querySelector('button')
  button.disabled = true
  notify()
  try {
   await save(Object.fromEntries(new FormData(form)))
  } catch (error) {
   notify(error.message,true)
  } finally {
   button.disabled = false
  }
 }
}

function makeEnquiry(row) {
 const card = $('#enquiry-template').content.firstElementChild.cloneNode(true)
 card.querySelector('h3').textContent = row.parent_name
 card.querySelector('.badge').textContent = row.stage
 card.querySelector('.enquiry-meta').textContent = [
  row.source,row.phone,row.email,row.child,row.grade,indiaTime.format(Number(row.created))
 ].filter(Boolean).join(' · ')
 card.querySelector('.enquiry-message').textContent = row.message || ''
 if (row.updated_at) {
  card.querySelector('.updated').textContent = 'Updated by ' + row.updated_by + ' · ' + indiaTime.format(Number(row.updated_at))
 }
 const form = card.querySelector('form')
 const stage = form.elements.stage
 const date = form.elements.followup_date
 const assigneeOptions = assignees.map(person => [person.id,person.name])
 if (row.assigned_to && !assignees.some(person => person.id === row.assigned_to)) {
  assigneeOptions.push([row.assigned_to,(row.assignee_name ?? 'Former staff') + ' (inactive)'])
 }
 options(stage,stages)
 options(form.elements.assigned_to,[['','Unassigned'],...assigneeOptions])
 fillForm(form,rowFields(row))
 function dateState() {
  const closed = ['Admitted','Closed'].includes(stage.value)
  date.disabled = closed
  date.required = stage.value === 'Visit Scheduled'
  date.parentElement.hidden = closed
  date.parentElement.firstChild.textContent = stage.value === 'Visit Scheduled' ? 'Visit date ' : 'Follow-up date '
 }
 stage.onchange = dateState
 dateState()
 bindForm(form,async data => {
  await api('enquiries/' + row.id,'PATCH',{...data,updated_at:row.updated_at == null ? null : Number(row.updated_at)})
  notify('Follow-up saved.')
  if (activePanel() === 'admissions') await show('admissions')
 })
 return card
}
function rowFields(row) {
 const {stage,followup_date,assigned_to,last_note} = row
 return {stage,followup_date,assigned_to,last_note}
}
function renderEnquiries() {
 const query = $('#search').value.trim().toLowerCase()
 const stage = $('#stage-filter').value
 const rows = enquiries.filter(row => (!stage || row.stage === stage) &&
  [row.parent_name,row.phone,row.grade].join(' ').toLowerCase().includes(query))
 $('#enquiry-count').textContent = rows.length ? rows.length + (rows.length === 1 ? ' enquiry' : ' enquiries') : 'No enquiries found.'
 $('#enquiry-list').replaceChildren(...rows.map(makeEnquiry))
}
function renderStaff(rows) {
 const cards = rows.map(person => {
  const card = $('#staff-template').content.firstElementChild.cloneNode(true)
  card.querySelector('h3').textContent = person.name + ' · ' + person.username
  card.querySelector('.badge').textContent = roleNames[person.role] + ' · ' + (person.active ? 'Active' : 'Deactivated')
  const form = card.querySelector('form')
  if (person.role === 'owner' || (user.role === 'admin' && person.role === 'admin')) {
   form.remove()
   return card
  }
  options(form.elements.role,staffRoles())
  fillForm(form,{name:person.name,role:person.role,active:person.active})
  bindForm(form,async data => {
   const {password,...account} = data
   const patch = {...account,active:account.active === '1'}
   if (password) patch.password = password
   await api('staff/' + person.id,'PATCH',patch)
   notify('Staff account updated.')
   if (activePanel() === 'team') await show('team')
  })
  return card
 })
 $('#staff-list').replaceChildren(...cards)
}
function renderDashboard({totals,grades}) {
 const labels = {
  total:'Total enquiries',new_count:'New enquiries',overdue:'Overdue follow-ups',
  due_today:'Due today',upcoming_visits:'Upcoming visits',admitted:'Admitted'
 }
 $('#metrics').replaceChildren(...Object.entries(labels).map(([key,label]) => {
  const card = document.createElement('article')
  card.className = 'panel'
  const value = document.createElement('strong')
  value.className = 'metric'
  value.textContent = totals[key]
  card.append(value,label)
  return card
 }))
 $('#grades').replaceChildren(...grades.map(grade => {
  const row = document.createElement('tr')
  for (const value of [grade.grade,grade.total,grade.admitted]) row.insertCell().textContent = value
  return row
 }))
 if (!grades.length) {
  const cell = $('#grades').insertRow().insertCell()
  cell.colSpan = 3
  cell.textContent = 'Class totals will appear once enquiries are recorded.'
 }
}
function activePanel() {
 return nav.querySelector('[aria-current="page"]')?.dataset.panel
}
async function show(panel) {
 const sequence = ++viewSequence
 const current = () => sequence === viewSequence
 for (const button of nav.querySelectorAll('button')) {
  const selected = button.dataset.panel === panel
  if (selected) button.setAttribute('aria-current','page')
  else button.removeAttribute('aria-current')
  $('#' + button.dataset.panel).hidden = !selected
 }
 if (panel === 'admissions') {
  const [rows,staff] = await Promise.all([api('enquiries'),api('assignees')])
  if (current()) {
   enquiries = rows
   assignees = staff
   renderEnquiries()
  }
 }
 if (panel === 'team') {
  const staff = await api('staff')
  if (current()) renderStaff(staff)
 }
 if (panel === 'overview') {
  const metrics = await api('dashboard')
  if (current()) renderDashboard(metrics)
 }
}
async function openWorkspace() {
 user = await api('me')
 $('#staff-name').textContent = user.name + ' · ' + roleNames[user.role]
 $('#account').hidden = false
 $('#login').hidden = true
 $('#workspace').hidden = false
 nav.hidden = Boolean(user.must_change)
 nav.querySelector('[data-panel=team]').hidden = user.role === 'receptionist'
 nav.querySelector('[data-panel=overview]').hidden = user.role !== 'owner'
 options($('#add-staff').elements.role,staffRoles())
 if (user.must_change) notify('Set your own password before continuing.')
 await show(user.must_change ? 'password' : user.role === 'owner' ? 'overview' : 'admissions')
}
async function act(action) {
 notify()
 try { await action() }
 catch (error) { notify(error.message,true) }
}

options($('[data-grades]'),[['','Class not specified'],...grades])
options($('#stage-filter'),[['','All statuses'],...stages])
$('#search').oninput = renderEnquiries
$('#stage-filter').onchange = renderEnquiries
$('#refresh').onclick = () => act(() => show('admissions'))
nav.onclick = event => {
 if (event.target.dataset.panel) act(() => show(event.target.dataset.panel))
}
bindForm($('#login'),async (data) => {
 try { await api('login','POST',data,true) }
 finally { $('#login').elements.password.value = '' }
 await openWorkspace()
})
bindForm($('#change-password'),async data => {
 try { await api('password','POST',data) }
 catch (error) {
  if (error.message.startsWith('Check the details')) throw Error('Check your current password and choose a different password of at least 14 characters.')
  throw error
 }
 $('#change-password').reset()
 notify('Password changed.')
 await openWorkspace()
})
bindForm($('#manual'),async data => {
 await api('enquiries/manual','POST',data)
 $('#manual').reset()
 $('#new-enquiry').open = false
 $('#stage-filter').value = ''
 $('#search').value = ''
 notify('Enquiry saved.')
 await show('admissions')
})
bindForm($('#add-staff'),async data => {
 await api('staff','POST',data)
 $('#add-staff').reset()
 $('#new-staff').open = false
 notify('Account created. Share the username and temporary password privately.')
 await show('team')
})
$('#logout').onclick = () => act(async () => {
 await api('logout','POST',{})
 lock()
})
window.addEventListener('pagehide',lock)
window.addEventListener('pageshow',event => {
 if (event.persisted) openWorkspace().catch(() => lock())
})
openWorkspace().catch(error => {
 if (error.message !== 'Please sign in.') notify(error.message,true)
})
