for(const form of document.forms){
 const quick=form.id==='quickEnquiryForm'
 const note=document.createElement('p')
 note.setAttribute('role','status')
 form.append(note)
 form.addEventListener('submit',async event=>{
  event.preventDefault()
  const data=Object.fromEntries(new FormData(form))
  const payload=quick?{kind:'callback',parent:data.name,phone:data.mobile,email:data.email}:{...data,kind:'admission',grade:data.class}
  const button=form.querySelector('button')
  button.disabled=true
  note.textContent='Sending…'
  try{
   const r=await fetch('/api/enquiries',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
   if(r.status===400){note.textContent='Check your name, email and phone number (10–15 digits).';return}
   if(r.status===429){note.textContent='Please wait 15 minutes or call +91 99492 09567.';return}
   if(!r.ok)throw Error()
   form.reset()
   note.textContent='Thank you. The school has received your enquiry.'
  }catch{note.textContent='We could not confirm receipt. Please call +91 99492 09567.'}
  finally{button.disabled=false}
 })
}
